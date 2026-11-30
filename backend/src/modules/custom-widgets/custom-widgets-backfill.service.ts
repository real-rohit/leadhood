import { Injectable, Logger } from '@nestjs/common';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { customDashboards, organizationMemberships } from '../../core/database/schema/index.js';
import { CustomWidgetsService } from './custom-widgets.service.js';

/** Rough cost of one dashboard split (one model call, ~25k tokens in, ~8k out), for the dry run. */
const EST_USD_PER_DASHBOARD = 0.06;

export type BackfillOptions = {
  /** Default true: list what would be made, call no AI, write nothing. */
  dryRun?: boolean;
  orgId?: string;
  limitOrgs?: number;
  /** At most this many dashboards per org in one run (resume by running again). */
  limitDashboards?: number;
  log?: (line: string) => void;
};

export type BackfillReport = {
  dryRun: boolean;
  orgs: Array<{
    organizationId: string;
    asUserId: string | null;
    dashboards: Array<{ id: string; name: string; made?: number; skipped?: number; error?: string }>;
    stoppedAt?: string;
  }>;
  totals: { orgs: number; dashboards: number; widgetsMade: number; errors: number; estimatedUsd: number };
};

/**
 * One-time prod backfill (after the Widget Studio release): for every org, a sensible set of
 * widgets from each existing custom dashboard, made by the same generator as "Make widgets from
 * this dashboard". Idempotent: a dashboard that already has widgets made from it is skipped, and
 * inside one dashboard a piece already made (same key) is skipped. Widgets are published for the
 * dashboard's own audience (same roles / people), and placed nowhere: members add them from the
 * gallery. Runs as the org's owner. An AI spend cap stops that org; the next run resumes.
 */
@Injectable()
export class CustomWidgetsBackfillService {
  private readonly log = new Logger(CustomWidgetsBackfillService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly widgets: CustomWidgetsService,
  ) {}

  private async orgsWithDashboards(orgId?: string) {
    const rows = await this.database.db
      .selectDistinct({ organizationId: customDashboards.organizationId })
      .from(customDashboards)
      .where(
        and(
          isNull(customDashboards.deletedAt),
          orgId ? eq(customDashboards.organizationId, orgId) : sql`true`,
        ),
      )
      .orderBy(asc(customDashboards.organizationId));
    return rows.map((r) => r.organizationId);
  }

  private async ownerOf(organizationId: string): Promise<string | null> {
    const [row] = await this.database.db
      .select({ userId: organizationMemberships.userId })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, organizationId),
          eq(organizationMemberships.role, 'owner'),
        ),
      )
      .orderBy(asc(organizationMemberships.createdAt))
      .limit(1);
    return row?.userId ?? null;
  }

  async run(opts: BackfillOptions = {}): Promise<BackfillReport> {
    const dryRun = opts.dryRun !== false;
    const say = (line: string) => (opts.log ? opts.log(line) : this.log.log(line));
    const report: BackfillReport = {
      dryRun,
      orgs: [],
      totals: { orgs: 0, dashboards: 0, widgetsMade: 0, errors: 0, estimatedUsd: 0 },
    };
    let orgIds = await this.orgsWithDashboards(opts.orgId);
    if (opts.limitOrgs && opts.limitOrgs > 0) orgIds = orgIds.slice(0, opts.limitOrgs);

    for (const organizationId of orgIds) {
      const todo = await this.widgets.dashboardsWithoutWidgets(organizationId);
      const asUserId = await this.ownerOf(organizationId);
      const entry: BackfillReport['orgs'][number] = { organizationId, asUserId, dashboards: [] };
      report.orgs.push(entry);
      if (!todo.length) continue;
      report.totals.orgs++;
      const batch = opts.limitDashboards ? todo.slice(0, opts.limitDashboards) : todo;
      say(`org ${organizationId}: ${batch.length} dashboard(s) to split${asUserId ? '' : ' — no owner, skipped'}`);
      if (!asUserId) {
        entry.stoppedAt = 'no owner';
        continue;
      }
      const viewer = { organizationId, userId: asUserId, role: 'owner' };
      for (const d of batch) {
        report.totals.dashboards++;
        if (dryRun) {
          entry.dashboards.push({ id: d.id, name: d.name });
          report.totals.estimatedUsd += EST_USD_PER_DASHBOARD;
          continue;
        }
        try {
          const res = await this.widgets.fromDashboard(viewer, d.id, { publish: true });
          const made = res.widgets.length;
          report.totals.widgetsMade += made;
          entry.dashboards.push({ id: d.id, name: d.name, made, skipped: res.skipped });
          say(`  ${d.name}: ${made} widget(s)${res.skipped ? `, ${res.skipped} already there` : ''}`);
        } catch (e: any) {
          const message = String(e?.message || e).slice(0, 300);
          report.totals.errors++;
          entry.dashboards.push({ id: d.id, name: d.name, error: message });
          say(`  ${d.name}: failed — ${message}`);
          // Out of AI budget for this org: stop here, the next run resumes.
          if (/spend cap|credits|budget/i.test(message)) {
            entry.stoppedAt = d.id;
            break;
          }
        }
      }
    }
    report.totals.estimatedUsd = Math.round(report.totals.estimatedUsd * 100) / 100;
    return report;
  }
}
