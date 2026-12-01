import { Injectable, Logger } from '@nestjs/common';
import { and, desc, eq, gte, lt, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { platformAccessLog } from '../../core/database/schema/platform_templates.js';
import { organizations } from '../../core/database/schema/organizations.js';
import { users } from '../../core/database/schema/users.js';
import { businessProfiles } from '../../core/database/schema/business_rules.js';
import { organizationNameSql } from '../../shared/utils/business-profile.util.js';

export type AccessChannel = 'web' | 'mcp' | 'template';

export type AccessEntry = {
  organizationId: string;
  actorUserId?: string | null;
  channel: AccessChannel;
  action: string;
  summary?: string | null;
  success?: boolean;
  metadata?: Record<string, unknown>;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * What Leadhood (a Super Admin) did inside an organization. Written for web changes made while
 * "open as this org", MCP calls through Super Admin reach and template pushes; read by the org's
 * owner / admins (Settings → Leadhood access) and by the Super Admin (Platform Control → Audit log).
 */
@Injectable()
export class PlatformAccessLogService {
  private readonly logger = new Logger(PlatformAccessLogService.name);

  constructor(private readonly db: DatabaseService) {}

  /** Never throws: the log must not break the change it records. */
  async record(entry: AccessEntry): Promise<void> {
    if (!entry.organizationId || !UUID.test(entry.organizationId)) return;
    try {
      await this.db.db.insert(platformAccessLog).values({
        organizationId: entry.organizationId,
        actorUserId: entry.actorUserId && UUID.test(entry.actorUserId) ? entry.actorUserId : null,
        channel: entry.channel,
        action: entry.action.slice(0, 200),
        summary: entry.summary ?? null,
        success: entry.success === false ? 0 : 1,
        metadata: entry.metadata ?? {},
      });
    } catch (err: any) {
      this.logger.warn(`platform access log failed: ${err?.message}`);
    }
  }

  async list(opts: {
    organizationId?: string;
    channel?: string;
    before?: string;
    days?: number;
    limit?: number;
  }) {
    const limit = Math.min(Math.max(Number(opts.limit) || 50, 1), 200);
    const days = Math.min(Math.max(Number(opts.days) || 90, 1), 365);
    const since = new Date(Date.now() - days * 86_400_000);
    const where = [gte(platformAccessLog.createdAt, since)];
    if (opts.organizationId) where.push(eq(platformAccessLog.organizationId, opts.organizationId));
    if (opts.channel && ['web', 'mcp', 'template'].includes(opts.channel))
      where.push(eq(platformAccessLog.channel, opts.channel));
    if (opts.before) {
      const b = new Date(opts.before);
      if (!Number.isNaN(b.getTime())) where.push(lt(platformAccessLog.createdAt, b));
    }
    const rows = await this.db.db
      .select({
        id: platformAccessLog.id,
        organizationId: platformAccessLog.organizationId,
        organizationName: organizationNameSql,
        channel: platformAccessLog.channel,
        action: platformAccessLog.action,
        summary: platformAccessLog.summary,
        success: platformAccessLog.success,
        metadata: platformAccessLog.metadata,
        createdAt: platformAccessLog.createdAt,
        actorName: users.name,
      })
      .from(platformAccessLog)
      .leftJoin(organizations, eq(organizations.id, platformAccessLog.organizationId))
      .leftJoin(businessProfiles, eq(businessProfiles.organizationId, organizations.id))
      .leftJoin(users, eq(users.id, platformAccessLog.actorUserId))
      .where(and(...where))
      .orderBy(desc(platformAccessLog.createdAt))
      .limit(limit + 1);
    const more = rows.length > limit;
    const items = rows.slice(0, limit).map((r) => ({
      ...r,
      success: r.success === 1,
      // The tenant sees "Leadhood team" plus the person's name: who at the platform did it.
      actorName: r.actorName || null,
    }));
    return {
      items,
      nextBefore: more ? items[items.length - 1]?.createdAt : null,
    };
  }

  /** Counts per org for the last N days (Platform Control tenants list). */
  async countsByOrg(days = 30): Promise<Map<string, number>> {
    const since = new Date(Date.now() - days * 86_400_000);
    const rows = await this.db.db
      .select({
        organizationId: platformAccessLog.organizationId,
        n: sql<number>`count(*)::int`,
      })
      .from(platformAccessLog)
      .where(gte(platformAccessLog.createdAt, since))
      .groupBy(platformAccessLog.organizationId);
    return new Map(rows.map((r) => [r.organizationId, Number(r.n)]));
  }
}
