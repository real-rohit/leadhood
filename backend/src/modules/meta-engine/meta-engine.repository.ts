import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { rowsOf, withOrg } from '../sales/sales-db.util.js';

export interface EngineRunInsert {
  organizationId: string;
  day: string;
  trigger: string;
  dryRun: boolean;
  mode: string;
  actorUserId: string | null;
}

export interface EngineRunFinish {
  status: 'done' | 'failed';
  picture: Record<string, unknown>;
  decisions: unknown[];
  notes: unknown[];
  applied: number;
  proposed: number;
  skipped: number;
  error: string | null;
}

export interface EngineRunView {
  id: string;
  day: string;
  trigger: string;
  dryRun: boolean;
  mode: string;
  status: string;
  picture: Record<string, any>;
  decisions: Record<string, any>[];
  notes: Record<string, any>[];
  applied: number;
  proposed: number;
  skipped: number;
  error: string | null;
  startedAt: string;
  finishedAt: string | null;
}

/** Text param cast on the server: postgres-js never re-encodes it as a JSON string. */
const jsonb = (v: unknown) => sql`${JSON.stringify(v ?? null)}::text::jsonb`;
const parse = (v: unknown) => (typeof v === 'string' ? JSON.parse(v) : v);

const toRun = (r: any): EngineRunView => ({
  id: String(r.id),
  day: typeof r.day === 'string' ? r.day.slice(0, 10) : new Date(r.day).toISOString().slice(0, 10),
  trigger: r.trigger,
  dryRun: r.dry_run === true,
  mode: r.mode,
  status: r.status,
  picture: parse(r.picture) ?? {},
  decisions: Array.isArray(parse(r.decisions)) ? parse(r.decisions) : [],
  notes: Array.isArray(parse(r.notes)) ? parse(r.notes) : [],
  applied: Number(r.applied ?? 0),
  proposed: Number(r.proposed ?? 0),
  skipped: Number(r.skipped ?? 0),
  error: r.error ?? null,
  startedAt: new Date(r.started_at).toISOString(),
  finishedAt: r.finished_at ? new Date(r.finished_at).toISOString() : null,
});

/**
 * Meta engine store (package M4). `meta_engine_runs` and `sales` have row-level security: every
 * query runs inside withOrg and also filters by organization_id.
 */
@Injectable()
export class MetaEngineRepository {
  constructor(private readonly database: DatabaseService) {}

  private run<T>(organizationId: string, fn: (tx: any) => Promise<T>) {
    return withOrg(this.database.db as any, organizationId, fn);
  }

  async insertRun(v: EngineRunInsert): Promise<string> {
    return this.run(v.organizationId, async (tx) => {
      const r = rowsOf<{ id: string }>(
        await tx.execute(sql`insert into meta_engine_runs (organization_id, day, trigger, dry_run, mode, actor_user_id)
          values (${v.organizationId}, ${v.day}, ${v.trigger}, ${v.dryRun}, ${v.mode}, ${v.actorUserId}) returning id`),
      );
      return String(r[0].id);
    });
  }

  async finishRun(organizationId: string, id: string, f: EngineRunFinish): Promise<void> {
    await this.run(organizationId, async (tx) => {
      await tx.execute(sql`update meta_engine_runs set status = ${f.status}, picture = ${jsonb(f.picture)},
          decisions = ${jsonb(f.decisions)}, notes = ${jsonb(f.notes)},
          applied = ${f.applied}, proposed = ${f.proposed}, skipped = ${f.skipped}, error = ${f.error}, finished_at = now()
        where organization_id = ${organizationId} and id = ${id}`);
    });
  }

  async getRun(organizationId: string, id: string): Promise<EngineRunView | null> {
    return this.run(organizationId, async (tx) => {
      const r = rowsOf(await tx.execute(sql`select * from meta_engine_runs where organization_id = ${organizationId} and id = ${id}`));
      return r[0] ? toRun(r[0]) : null;
    });
  }

  /** Latest runs first; `realOnly` leaves out dry runs. */
  async listRuns(organizationId: string, limit = 20, realOnly = false): Promise<EngineRunView[]> {
    return this.run(organizationId, async (tx) =>
      rowsOf(
        await tx.execute(sql`select * from meta_engine_runs where organization_id = ${organizationId}
          ${realOnly ? sql`and dry_run = false` : sql``}
          order by started_at desc limit ${Math.min(100, Math.max(1, limit))}`),
      ).map(toRun),
    );
  }

  /** Budget changes per object since `since` that were not undone (the once-a-day cap). */
  async budgetChangesSince(organizationId: string, since: Date): Promise<Record<string, number>> {
    const rows = rowsOf<{ object_id: string; n: number }>(
      await this.database.db.execute(sql`select object_id, count(*)::int as n from meta_ad_changes
        where organization_id = ${organizationId} and action = 'set_budget' and undone_at is null and created_at >= ${since.toISOString()}::timestamptz
        group by object_id`),
    );
    return Object.fromEntries(rows.map((r) => [String(r.object_id), Number(r.n)]));
  }

  /** Sales of the sales ledger (S1) dated in [from, to) on leads that came from a Meta ad. */
  async adLeadSales(organizationId: string, fromDay: string, toDayExclusive: string, currency: string) {
    return this.run(organizationId, async (tx) => {
      const r = rowsOf<any>(
        await tx.execute(sql`select
            count(*)::int as sales,
            coalesce(sum(s.value) filter (where s.currency = ${currency}), 0)::float8 as value,
            count(*) filter (where s.value is null)::int as missing_value,
            count(*) filter (where s.value is not null and s.currency <> ${currency})::int as other_currency
          from sales s
          where s.organization_id = ${organizationId} and s.status <> 'cancelled'
            and s.sale_date >= ${fromDay}::date and s.sale_date < ${toDayExclusive}::date
            and s.lead_id in (select a.lead_id from meta_ad_attributions a where a.organization_id = ${organizationId} and a.lead_id is not null)`),
      );
      const x = r[0] ?? {};
      return { sales: Number(x.sales ?? 0), value: Number(x.value ?? 0), missingValue: Number(x.missing_value ?? 0), otherCurrency: Number(x.other_currency ?? 0) };
    });
  }

  /** Orgs whose engine runs (mode propose or apply). */
  async engineOrgIds(): Promise<string[]> {
    const rows = rowsOf<{ id: string }>(
      await this.database.db.execute(sql`select organization_id::text as id from meta_ads_connections
        where coalesce(metadata->'metaEngine'->>'mode', 'off') in ('propose', 'apply')`),
    );
    return rows.map((r) => r.id);
  }
}
