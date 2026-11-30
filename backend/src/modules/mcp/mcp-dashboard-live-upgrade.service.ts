import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { and, asc, eq, inArray, isNull, lt } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import {
  customDashboards,
  customDashboardVersions,
} from '../../core/database/schema/index.js';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import { textCallCostUsd } from '../ai/utils/ai-call-cost.util.js';
import { applyDashboardTheme } from '../custom-dashboards/dashboard-theme.util.js';
import {
  UPGRADE_MAX_HTML_BYTES,
  UPGRADE_NOTE,
  classifyDashboard,
  diffSummary,
  estimateUpgradeTokens,
  extractHtml,
  isUpgraded,
  scanDashboard,
  upgradeSystemPrompt,
  upgradeUserPrompt,
  validateUpgrade,
  withMarker,
  type DashboardKind,
  type UpgradeDiff,
} from '../custom-dashboards/dashboard-live-upgrade.util.js';
import { CUSTOM_DASHBOARD_RUNTIME_GUIDE } from './mcp-dashboards.tools.js';
import { MCP_TOOLS } from './mcp-tools.catalog.js';

export const DASHBOARD_UPGRADE_OPERATION = 'dashboard_live_upgrade';
const LOCK_KEY = 'jobs:dashboard-live-upgrade:lock';
const MAX_VERSIONS = 50;
const MAX_CONCURRENCY = 5;
const MAX_LIMIT = 500;

export interface LiveUpgradeOptions {
  /** One org only (recommended for the first runs). */
  organizationId?: string;
  dashboardIds?: string[];
  /** How many dashboards to look at (default 20, max 500). */
  limit?: number;
  /** AI calls at once (default 2, max 5). */
  concurrency?: number;
  /** Also rewrite pages already marked as SDK v2. */
  force?: boolean;
}

export type LiveUpgradeStatus = 'would_upgrade' | 'upgraded' | 'skipped' | 'failed';

export interface LiveUpgradeItem {
  dashboardId: string;
  organizationId: string;
  name: string;
  kind: DashboardKind;
  status: LiveUpgradeStatus;
  reason?: string;
  problems?: string[];
  tools: string[];
  polls: boolean;
  estimatedUsd?: number;
  costUsd?: number;
  diff?: UpgradeDiff;
  versionBefore?: number;
  versionAfter?: number;
}

export interface LiveUpgradeReport {
  mode: 'dry_run' | 'run';
  jobId?: string;
  state: 'done' | 'running';
  startedAt: string;
  finishedAt?: string;
  counts: Record<LiveUpgradeStatus, number>;
  estimatedUsd: number;
  estimatedCredits?: number;
  costUsd: number;
  items: LiveUpgradeItem[];
}

const TOOL_BY_NAME = new Map(MCP_TOOLS.map((t) => [t.name, t]));
const knownTool = (n: string) => TOOL_BY_NAME.has(n);
const readOnly = (n: string) => {
  const def = TOOL_BY_NAME.get(n);
  return def ? def.annotations?.readOnlyHint === true : undefined;
};

type Row = {
  id: string;
  organizationId: string;
  name: string;
  description: string | null;
  html: string;
  version: number;
};

/**
 * Super Admin job: rewrites existing custom dashboards to the bridge SDK v2 with the same runtime
 * guide the dashboard-building AI gets (CUSTOM_DASHBOARD_RUNTIME_GUIDE). Live data everywhere;
 * lists the viewer works on get edit in place / quick add / inline status; reports stay read-only.
 * Safety: the current HTML is a saved version first (restore_custom_dashboard_version rolls back),
 * the rewrite must pass validateUpgrade, failures are skipped and logged, upgraded pages carry
 * <meta name="ventaiq-sdk" content="2"> and are skipped on the next run.
 */
@Injectable()
export class McpDashboardLiveUpgradeService {
  private readonly logger = new Logger(McpDashboardLiveUpgradeService.name);
  private readonly jobs = new Map<string, LiveUpgradeReport>();

  constructor(
    private readonly database: DatabaseService,
    private readonly aiCore: AiCoreService,
    private readonly redis: RedisService,
  ) {}

  /** Counts, kinds and the AI cost estimate. No AI call, nothing written. */
  async dryRun(opts: LiveUpgradeOptions): Promise<LiveUpgradeReport> {
    const report = this.newReport('dry_run');
    const rows = await this.pick(opts);
    const pricing = new Map<string, { provider: string; model: string }>();
    for (const row of rows) {
      const item = this.plan(row, opts);
      if (item.status === 'would_upgrade') {
        const p = pricing.get(row.organizationId) ?? (await this.pricing(row.organizationId));
        pricing.set(row.organizationId, p);
        const system = upgradeSystemPrompt(CUSTOM_DASHBOARD_RUNTIME_GUIDE, item.kind);
        const usage = estimateUpgradeTokens(system.length, row.html);
        item.estimatedUsd = round(textCallCostUsd(p.provider, p.model, usage));
        report.estimatedUsd += item.estimatedUsd;
      }
      this.add(report, item);
    }
    report.estimatedUsd = round(report.estimatedUsd);
    report.estimatedCredits = await this.aiCore.estimateCredits(report.estimatedUsd).catch(() => undefined);
    report.finishedAt = new Date().toISOString();
    return report;
  }

  /** Starts the rewrite in the background; poll status(jobId). One job at a time. */
  async start(opts: LiveUpgradeOptions, byUserId: string | null): Promise<{ jobId: string; dashboards: number }> {
    if (!(await this.redis.setIfNotExists(LOCK_KEY, '1', 2 * 60 * 60))) {
      throw new BadRequestException('A dashboard upgrade is already running. Wait for it to finish.');
    }
    let rows: Row[];
    try {
      rows = await this.pick(opts);
    } catch (e) {
      await this.redis.del(LOCK_KEY);
      throw e;
    }
    const jobId = randomUUID();
    const report = this.newReport('run');
    report.jobId = jobId;
    report.state = 'running';
    this.jobs.set(jobId, report);
    void this.runAll(report, rows, opts, byUserId).finally(() => {
      report.state = 'done';
      report.finishedAt = new Date().toISOString();
      report.costUsd = round(report.costUsd);
      void this.redis.del(LOCK_KEY);
      this.logger.log(
        `Dashboard live upgrade ${jobId}: ${report.counts.upgraded} upgraded, ${report.counts.skipped} skipped, ${report.counts.failed} failed, $${report.costUsd}`,
      );
    });
    return { jobId, dashboards: rows.length };
  }

  status(jobId: string): LiveUpgradeReport {
    const r = this.jobs.get(jobId);
    if (!r) throw new NotFoundException('No such upgrade job on this server (it may have restarted).');
    return r;
  }

  /** Runs the queue with at most `concurrency` AI calls at once. Public for tests. */
  async runAll(report: LiveUpgradeReport, rows: Row[], opts: LiveUpgradeOptions, byUserId: string | null) {
    const width = clamp(opts.concurrency ?? 2, 1, MAX_CONCURRENCY);
    let next = 0;
    const worker = async () => {
      while (next < rows.length) {
        const row = rows[next++];
        const item = await this.upgradeOne(row, opts, byUserId).catch((e: Error) => ({
          ...this.plan(row, opts),
          status: 'failed' as const,
          reason: e.message.slice(0, 300),
        }));
        if (item.status === 'failed') this.logger.warn(`Dashboard ${row.id} not upgraded: ${item.reason} ${item.problems?.join('; ') ?? ''}`);
        this.add(report, item);
      }
    };
    await Promise.all(Array.from({ length: Math.min(width, rows.length) }, worker));
  }

  /** One dashboard: plan → keep the current HTML as a version → AI → check → save. */
  async upgradeOne(row: Row, opts: LiveUpgradeOptions, byUserId: string | null): Promise<LiveUpgradeItem> {
    const item = this.plan(row, opts);
    if (item.status !== 'would_upgrade') return item;
    const db = this.database.db;

    // The current page is restorable before anything changes (normally it already is: every save
    // stores its version; trimmed or very old rows may lack it).
    const [have] = await db
      .select({ id: customDashboardVersions.id })
      .from(customDashboardVersions)
      .where(and(eq(customDashboardVersions.dashboardId, row.id), eq(customDashboardVersions.version, row.version)))
      .limit(1);
    if (!have) {
      await db.insert(customDashboardVersions).values({
        dashboardId: row.id,
        version: row.version,
        html: row.html,
        note: 'Before the live upgrade',
        createdByUserId: null,
      });
    }

    const scan = scanDashboard(row.html, readOnly);
    const system = upgradeSystemPrompt(CUSTOM_DASHBOARD_RUNTIME_GUIDE, item.kind);
    const user = upgradeUserPrompt({ name: row.name, description: row.description, html: row.html, kind: item.kind, scan });
    const res = await this.aiCore.generateText(
      row.organizationId,
      DASHBOARD_UPGRADE_OPERATION,
      user,
      system,
      false,
      'high',
      undefined,
      false,
      byUserId ?? undefined,
    );
    const p = await this.pricing(row.organizationId);
    item.costUsd = round(res.usage ? textCallCostUsd(p.provider, p.model, res.usage as never) : 0);

    const extracted = extractHtml(res.text);
    if (!extracted) return { ...item, status: 'failed', reason: 'the AI answer had no HTML page' };
    // The page keeps its own title (the AI sometimes rewords it): put the original back.
    const TITLE = /<title[^>]*>[\s\S]*?<\/title>/i;
    const oldTitle = TITLE.exec(row.html)?.[0];
    const titled = oldTitle && TITLE.test(extracted) ? extracted.replace(TITLE, () => oldTitle) : extracted;
    const newHtml = applyDashboardTheme(withMarker(titled));
    const check = validateUpgrade({
      oldHtml: row.html,
      newHtml,
      kind: item.kind,
      knownTool,
      readOnly,
      maxBytes: UPGRADE_MAX_HTML_BYTES * 2,
    });
    if (!check.ok) return { ...item, status: 'failed', reason: 'the rewrite did not pass the checks', problems: check.problems };

    const nextVersion = row.version + 1;
    const saved = await db.transaction(async (tx) => {
      // Only if nobody edited it meanwhile (same version as read).
      const updated = await tx
        .update(customDashboards)
        .set({ html: newHtml, version: nextVersion, updatedAt: new Date() })
        .where(and(eq(customDashboards.id, row.id), eq(customDashboards.version, row.version), isNull(customDashboards.deletedAt)))
        .returning({ id: customDashboards.id });
      if (!updated.length) return false;
      await tx.insert(customDashboardVersions).values({
        dashboardId: row.id,
        version: nextVersion,
        html: newHtml,
        note: UPGRADE_NOTE,
        createdByUserId: byUserId,
      });
      await tx
        .delete(customDashboardVersions)
        .where(and(eq(customDashboardVersions.dashboardId, row.id), lt(customDashboardVersions.version, nextVersion - MAX_VERSIONS + 1)));
      return true;
    });
    if (!saved) return { ...item, status: 'skipped', reason: 'edited while upgrading; run again' };
    return {
      ...item,
      status: 'upgraded',
      diff: diffSummary(row.html, newHtml, readOnly),
      versionBefore: row.version,
      versionAfter: nextVersion,
    };
  }

  /** What would happen to one dashboard, without the AI. */
  plan(row: Row, opts: LiveUpgradeOptions): LiveUpgradeItem {
    const scan = scanDashboard(row.html, readOnly);
    const base: LiveUpgradeItem = {
      dashboardId: row.id,
      organizationId: row.organizationId,
      name: row.name,
      kind: classifyDashboard(scan),
      status: 'would_upgrade',
      tools: scan.tools,
      polls: scan.polls,
    };
    if (!opts.force && isUpgraded(row.html)) return { ...base, status: 'skipped', reason: 'already on SDK v2' };
    if (scan.bytes > UPGRADE_MAX_HTML_BYTES) return { ...base, status: 'skipped', reason: `too large for one AI answer (${scan.bytes} bytes)` };
    if (!scan.tools.length) return { ...base, status: 'skipped', reason: 'shows no Leadhood data' };
    // A group page (tabs that open other dashboards inside it) carries its own small bridge for
    // those pages: an AI rewrite dropped that bridge on prod (2026-11-17), so groups stay as they are.
    if (scan.tools.includes('get_custom_dashboard')) return { ...base, status: 'skipped', reason: 'opens other dashboards inside it (a group page)' };
    return base;
  }

  private async pick(opts: LiveUpgradeOptions): Promise<Row[]> {
    const limit = clamp(opts.limit ?? 20, 1, MAX_LIMIT);
    const where = [isNull(customDashboards.deletedAt)];
    if (opts.organizationId) where.push(eq(customDashboards.organizationId, opts.organizationId));
    if (opts.dashboardIds?.length) where.push(inArray(customDashboards.id, opts.dashboardIds.slice(0, MAX_LIMIT)));
    return this.database.db
      .select({
        id: customDashboards.id,
        organizationId: customDashboards.organizationId,
        name: customDashboards.name,
        description: customDashboards.description,
        html: customDashboards.html,
        version: customDashboards.version,
      })
      .from(customDashboards)
      .where(and(...where))
      .orderBy(asc(customDashboards.organizationId), asc(customDashboards.createdAt))
      .limit(limit);
  }

  private async pricing(organizationId: string) {
    const s = (await this.aiCore.getSettings(organizationId)) as { provider?: string; model?: string };
    return { provider: s.provider || 'openai', model: s.model || 'gpt-4o' };
  }

  private newReport(mode: 'dry_run' | 'run'): LiveUpgradeReport {
    return {
      mode,
      state: 'done',
      startedAt: new Date().toISOString(),
      counts: { would_upgrade: 0, upgraded: 0, skipped: 0, failed: 0 },
      estimatedUsd: 0,
      costUsd: 0,
      items: [],
    };
  }

  private add(report: LiveUpgradeReport, item: LiveUpgradeItem) {
    report.items.push(item);
    report.counts[item.status]++;
    if (item.costUsd) report.costUsd += item.costUsd;
  }
}

function clamp(n: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, Math.floor(Number.isFinite(n) ? n : lo)));
}

function round(n: number) {
  return Math.round(n * 10_000) / 10_000;
}
