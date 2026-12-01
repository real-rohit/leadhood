import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  Optional,
} from '@nestjs/common';
import { and, gte, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import {
  aiUsageLogs,
  platformSettings,
} from '../../core/database/schema/index.js';
import { AiCreditsService } from '../ai/services/ai-credits.service.js';
import { CustomWidgetsBackfillService } from '../custom-widgets/custom-widgets-backfill.service.js';
import {
  DASHBOARD_UPGRADE_OPERATION,
  McpDashboardLiveUpgradeService,
} from './mcp-dashboard-live-upgrade.service.js';

/** Bump to run the release job again (both steps are idempotent: done work is skipped). */
const JOB = 'desktop-release-2026-11-17b';
const DONE_KEY = `migrations:${JOB}:done`;
const LOCK_KEY = `migrations:${JOB}:lock`;
/** The owner pays for this, not the tenants: AI spend above this total is not started. */
const MAX_USD = 40;
/** Wait after boot so a rolling deploy has settled before AI work starts. */
const START_DELAY_MS = 3 * 60 * 1000;
const WIDGET_OP = 'widget_studio';

/**
 * One-time job after the Desktop release (owner's ask, 2026-11-17), run once by one instance:
 *  1. existing custom dashboards become live (SDK v2) with in-place editing where it fits
 *     (McpDashboardLiveUpgradeService: old page kept as a version, checks before save);
 *  2. widgets are made from every org's existing dashboards (CustomWidgetsBackfillService);
 *  3. the AI credits these used are given back to each org (Leadhood pays for its own upgrade).
 * Dry run first; above MAX_USD only the first part that fits is done (bump JOB to resume).
 * The report is saved in platform_settings under key `job:<JOB>`.
 */
@Injectable()
export class DesktopReleaseJobService implements OnApplicationBootstrap {
  private readonly logger = new Logger(DesktopReleaseJobService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    private readonly upgrade: McpDashboardLiveUpgradeService,
    @Optional() private readonly backfill?: CustomWidgetsBackfillService,
    @Optional() private readonly credits?: AiCreditsService,
  ) {}

  onApplicationBootstrap(): void {
    if (
      process.env.NODE_ENV !== 'production' ||
      process.env.DISABLE_DESKTOP_RELEASE_JOB === 'true'
    )
      return;
    setTimeout(() => void this.run(), START_DELAY_MS).unref?.();
  }

  private async save(report: Record<string, unknown>) {
    const value = { job: JOB, ...report, savedAt: new Date().toISOString() };
    await this.database.db
      .insert(platformSettings)
      .values({ key: `job:${JOB}`.slice(0, 64), value })
      .onConflictDoUpdate({
        target: platformSettings.key,
        set: { value, updatedAt: new Date() },
      });
  }

  async run(): Promise<void> {
    try {
      if (await this.redis.get(DONE_KEY)) return;
      if (!(await this.redis.setIfNotExists(LOCK_KEY, '1', 3 * 60 * 60)))
        return;
    } catch (e) {
      this.logger.error(`Release job could not start: ${e}`);
      return;
    }
    const t0 = new Date();
    const report: Record<string, unknown> = {
      startedAt: t0.toISOString(),
      state: 'running',
    };
    try {
      // 1) Live dashboards.
      const dry = await this.upgrade.dryRun({ limit: 500 });
      const wouldUpgrade = dry.items.filter(
        (i) => i.status === 'would_upgrade',
      );
      let budget = MAX_USD;
      let picked = wouldUpgrade;
      if (dry.estimatedUsd > budget) {
        const per = dry.estimatedUsd / Math.max(1, wouldUpgrade.length);
        picked = wouldUpgrade.slice(
          0,
          Math.floor((budget * 0.6) / Math.max(per, 0.0001)),
        );
      }
      report.liveDryRun = {
        counts: dry.counts,
        estimatedUsd: dry.estimatedUsd,
        picked: picked.length,
      };
      await this.save(report);
      this.logger.log(
        `Release job: ${picked.length}/${wouldUpgrade.length} dashboards to make live (est $${dry.estimatedUsd})`,
      );
      if (picked.length) {
        const { jobId } = await this.upgrade.start(
          {
            dashboardIds: picked.map((i) => i.dashboardId),
            limit: 500,
            concurrency: 2,
          },
          null,
        );
        for (;;) {
          await new Promise((r) => setTimeout(r, 10_000));
          const s = this.upgrade.status(jobId);
          if (s.state === 'done') {
            report.live = {
              counts: s.counts,
              costUsd: s.costUsd,
              failed: s.items
                .filter((i) => i.status === 'failed')
                .map((i) => ({
                  id: i.dashboardId,
                  name: i.name,
                  reason: i.reason,
                  problems: i.problems,
                })),
            };
            budget -= s.costUsd;
            break;
          }
        }
        await this.save(report);
      }

      // 2) Widgets from dashboards (after the upgrade, so widgets are made from the live pages).
      if (this.backfill) {
        const bDry = await this.backfill.run({ dryRun: true });
        report.widgetsDryRun = bDry.totals;
        if (bDry.totals.estimatedUsd <= Math.max(0, budget)) {
          const done = await this.backfill.run({
            dryRun: false,
            log: (l) => this.logger.log(`[widgets] ${l}`),
          });
          report.widgets = {
            totals: done.totals,
            errors: done.orgs.flatMap((o) =>
              o.dashboards
                .filter((d) => d.error)
                .map((d) => ({
                  org: o.organizationId,
                  id: d.id,
                  name: d.name,
                  error: d.error,
                })),
            ),
          };
        } else {
          report.widgets = {
            skipped: `estimate $${bDry.totals.estimatedUsd} over the remaining budget $${budget.toFixed(2)}`,
          };
        }
        await this.save(report);
      }

      // 3) Give back the credits this job used, per org (BYOK orgs paid nothing).
      report.refunds = await this.refund(t0);
      report.state = 'done';
      report.finishedAt = new Date().toISOString();
      await this.save(report);
      await this.redis.set(DONE_KEY, new Date().toISOString());
      this.logger.log(
        `Release job done: ${JSON.stringify({ live: report.live, widgets: report.widgets, refunds: report.refunds }).slice(0, 2000)}`,
      );
    } catch (e) {
      report.state = 'failed';
      report.error = String((e as Error)?.message || e).slice(0, 500);
      this.logger.error(`Release job failed: ${report.error}`);
      await this.save(report).catch(() => undefined);
    } finally {
      await this.redis.del(LOCK_KEY).catch(() => 0);
    }
  }

  private async refund(since: Date) {
    if (!this.credits) return { skipped: 'credits service not available' };
    const rows = await this.database.db
      .select({
        organizationId: aiUsageLogs.organizationId,
        credits: sql<string>`coalesce(sum(${aiUsageLogs.credits}), 0)`,
        usd: sql<string>`coalesce(sum(nullif(${aiUsageLogs.costEstimate}, '')::numeric), 0)`,
      })
      .from(aiUsageLogs)
      .where(
        and(
          gte(aiUsageLogs.createdAt, since),
          inArray(aiUsageLogs.operationType, [
            DASHBOARD_UPGRADE_OPERATION,
            WIDGET_OP,
          ]),
          or(isNull(aiUsageLogs.billedBy), ne(aiUsageLogs.billedBy, 'byok')),
        ),
      )
      .groupBy(aiUsageLogs.organizationId);
    const out: Array<{ org: string; credits: number; usd: number }> = [];
    for (const r of rows) {
      const credits = Math.round(Number(r.credits) * 10000) / 10000;
      if (!(credits > 0)) continue;
      await this.credits.adjust(
        r.organizationId,
        credits,
        'Leadhood Desktop release: live dashboards and widgets made for you (AI cost given back)',
        null,
      );
      out.push({
        org: r.organizationId,
        credits,
        usd: Math.round(Number(r.usd) * 10000) / 10000,
      });
    }
    return out;
  }
}

export const DESKTOP_RELEASE_JOB = JOB;
