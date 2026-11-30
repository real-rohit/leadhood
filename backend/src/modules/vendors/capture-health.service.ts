import { Injectable } from '@nestjs/common';
import { and, desc, eq, gte, inArray, ne } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { captureRuns } from '../../core/database/schema/capture_runs.js';
import { users } from '../../core/database/schema/users.js';
import {
  CAPTURE_LATEST_VERSION,
  CAPTURE_MIN_VERSION,
  compareVersions,
  memberVersions,
  siteHealth,
} from './capture-health.util.js';

export interface CaptureRunInput {
  site: string;
  kind: string;
  extensionVersion?: string;
  read?: number;
  saved?: number;
  skipped?: number;
  failed?: number;
  readerBroken?: boolean;
  url?: string;
  error?: string;
}

const int = (v: unknown) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(100_000, Math.max(0, n)) : 0;
};
const text = (v: unknown, max: number) =>
  typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '';

/** What the Leadhood Capture extension reports, and the health lights built from it. */
@Injectable()
export class CaptureHealthService {
  constructor(private readonly dbService: DatabaseService) {}

  private get db() {
    return this.dbService.db;
  }

  /** The extension reports one session (or one reader failure). */
  async report(organizationId: string, userId: string | null, input: CaptureRunInput) {
    const site = text(input.site, 40).toLowerCase();
    const kind = ['vendor', 'lead', 'buylead', 'list'].includes(String(input.kind)) ? String(input.kind) : 'vendor';
    if (!site) return { ok: false };
    await this.db.insert(captureRuns).values({
      organizationId,
      userId,
      site,
      kind,
      extensionVersion: text(input.extensionVersion, 20) || null,
      read: int(input.read),
      saved: int(input.saved),
      skipped: int(input.skipped),
      failed: int(input.failed),
      readerBroken: input.readerBroken === true,
      url: text(input.url, 500) || null,
      error: text(input.error, 1000) || null,
    });
    return {
      ok: true,
      ...this.versionGate(input.extensionVersion),
    };
  }

  /** Whether an extension version may capture, and the version to update to. */
  versionGate(version?: string | null) {
    return {
      latestVersion: CAPTURE_LATEST_VERSION,
      minVersion: CAPTURE_MIN_VERSION,
      updateNeeded: compareVersions(version, CAPTURE_LATEST_VERSION) < 0,
      blocked: compareVersions(version, CAPTURE_MIN_VERSION) < 0,
    };
  }

  /** Lights per site, versions per member, and what changed recently. */
  async health(organizationId: string, days = 30) {
    const since = new Date(Date.now() - days * 86_400_000);
    const rows = await this.db
      .select()
      .from(captureRuns)
      // Agent panel chat messages are counted in capture_runs too; they are not capture sessions.
      .where(and(eq(captureRuns.organizationId, organizationId), gte(captureRuns.createdAt, since), ne(captureRuns.kind, 'agent_chat')))
      .orderBy(desc(captureRuns.createdAt))
      .limit(2000);
    const members = memberVersions(rows);
    const names = new Map<string, string>();
    if (members.length) {
      const u = await this.db
        .select({ id: users.id, name: users.name })
        .from(users)
        .where(inArray(users.id, members.map((m) => m.userId)));
      for (const x of u) names.set(x.id, x.name);
    }
    return {
      days,
      latestVersion: CAPTURE_LATEST_VERSION,
      minVersion: CAPTURE_MIN_VERSION,
      sites: siteHealth(rows),
      members: members.map((m) => ({ ...m, name: names.get(m.userId) ?? 'Team member' })),
    };
  }

  /** The newest runs with who ran them. */
  async runs(organizationId: string, limit = 50) {
    const rows = await this.db
      .select({
        id: captureRuns.id,
        site: captureRuns.site,
        kind: captureRuns.kind,
        version: captureRuns.extensionVersion,
        read: captureRuns.read,
        saved: captureRuns.saved,
        skipped: captureRuns.skipped,
        failed: captureRuns.failed,
        readerBroken: captureRuns.readerBroken,
        url: captureRuns.url,
        error: captureRuns.error,
        createdAt: captureRuns.createdAt,
        userName: users.name,
      })
      .from(captureRuns)
      .leftJoin(users, eq(users.id, captureRuns.userId))
      .where(and(eq(captureRuns.organizationId, organizationId), ne(captureRuns.kind, 'agent_chat')))
      .orderBy(desc(captureRuns.createdAt))
      .limit(Math.min(200, Math.max(1, limit)));
    return { items: rows };
  }
}
