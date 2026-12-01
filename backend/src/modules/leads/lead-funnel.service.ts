import { Injectable } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { isVisitFormSql } from '../operations/forms/form-lead-link.util.js';

/** When a lead reached each funnel step (§10bt). Null = not reached. */
export type LeadFunnel = {
  leadId: string;
  qualifiedAt: string | null;
  firstVisitAt: string | null;
  visitCount: number;
  wonAt: string | null;
  saleValue: number | null;
};

/**
 * Funnel milestones worked out from what the CRM already records — no extra state to keep in sync:
 * - stage history (`lead_activities` stage_change: `toStageId` / `stageId`, or the stage name in the
 *   description for older rows) into a stage flagged `counts_as_qualified`, or Won;
 * - visits: slips of the org's visit form (`settings.adRoiVisitFormId`, picked on the Ad ROI page)
 *   linked to the lead by phone. Old "Mark visit done" / visit-stage visits were backfilled into
 *   that form as slips (migration 0164);
 * - the won purchase snapshot (`customer_purchases.closed_at` / `value`);
 * - the current stage, when a lead sits in such a stage without history (bulk import / direct SQL):
 *   dated at the lead's creation, the earliest it could have happened.
 *
 * Qualified also counts a visit or a win (you can't visit or buy without being qualified).
 */
@Injectable()
export class LeadFunnelService {
  constructor(private readonly db: DatabaseService) {}

  async getLeadFunnel(
    organizationId: string,
    leadId: string,
  ): Promise<LeadFunnel | null> {
    const rows = await this.query(organizationId, sql`l.id = ${leadId}`);
    return rows[0] || null;
  }

  /** Milestones for every lead of the org matching `leadFilter` (SQL over alias `l` = leads). */
  async query(organizationId: string, leadFilter?: SQL): Promise<LeadFunnel[]> {
    const result = await this.db.db.execute(sql`
      ${funnelCte(organizationId)}
      select f.lead_id, f.qualified_at, f.first_visit_at, f.visit_count, f.won_at, f.sale_value
      from funnel f join leads l on l.id = f.lead_id
      where ${leadFilter ?? sql`true`}`);
    return (result as unknown as Array<Record<string, unknown>>).map((r) => ({
      leadId: String(r.lead_id),
      qualifiedAt: toIso(r.qualified_at),
      firstVisitAt: toIso(r.first_visit_at),
      visitCount: Number(r.visit_count || 0),
      wonAt: toIso(r.won_at),
      saleValue:
        r.sale_value === null || r.sale_value === undefined
          ? null
          : Number(r.sale_value),
    }));
  }
}

function toIso(v: unknown): string | null {
  if (!v) return null;
  const d =
    v instanceof Date
      ? v
      : new Date(typeof v === 'string' || typeof v === 'number' ? v : NaN);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/**
 * `with ... funnel(lead_id, qualified_at, first_visit_at, visit_count, won_at, sale_value)` for one
 * org. Exported so reports (Meta Ads cost per qualified / visit / sale) can join it.
 */
export function funnelCte(organizationId: string): SQL {
  return sql`
    with st as (
      select id, lower(trim(name)) as lname, kind, counts_as_qualified
      from lead_stages where organization_id = ${organizationId}
    ),
    moves as (
      select a.lead_id, a.created_at,
        coalesce(
          (select s.id from st s where s.id::text = coalesce(a.metadata->>'toStageId', a.metadata->>'stageId')),
          (select s.id from st s where s.lname = lower(trim(trailing '.' from trim(substring(a.description
            from '^(?:Stage updated to|Moved to|Lead stage automatically changed to) (.+)$')))))
        ) as stage_id
      from lead_activities a
      where a.organization_id = ${organizationId} and a.type = 'stage_change'
    ),
    stage_hits as (
      select m.lead_id,
        min(m.created_at) filter (where s.counts_as_qualified) as qualified_move,
        min(m.created_at) filter (where s.kind = 'won') as won_move
      from moves m join st s on s.id = m.stage_id
      group by m.lead_id
    ),
    visits as (
      -- Slips of the org's visit form (Ad ROI picker) linked to the lead by phone.
      select s.lead_id, count(*)::int as n, min(s.created_at) as first_at
      from ops_form_submissions s
      join ops_forms f on f.id = s.form_id
      where s.organization_id = ${organizationId}
        and s.lead_id is not null and s.deleted_at is null and f.deleted_at is null
        and ${isVisitFormSql}
      group by s.lead_id
    ),
    purchases as (
      select distinct on (lead_id) lead_id, closed_at, value
      from customer_purchases where organization_id = ${organizationId} and lead_id is not null
      order by lead_id, closed_at desc
    ),
    base as (
      select l.id as lead_id, l.created_at, l.value as lead_value,
        cur.counts_as_qualified as cur_q, (cur.kind = 'won') as cur_won,
        h.qualified_move, h.won_move,
        v.n as visit_n, v.first_at as visit_first,
        p.closed_at as purchase_at, p.value as purchase_value
      from leads l
      left join st cur on cur.id = l.stage_id
      left join stage_hits h on h.lead_id = l.id
      left join visits v on v.lead_id = l.id
      left join purchases p on p.lead_id = l.id
      where l.organization_id = ${organizationId} and l.deleted_at is null
    ),
    funnel as (
      select b.lead_id,
        least(b.won_move, b.purchase_at, case when b.cur_won then b.created_at end) as won_at,
        b.visit_first as first_visit_at,
        coalesce(b.visit_n, 0) as visit_count,
        least(
          b.qualified_move, case when b.cur_q then b.created_at end,
          b.visit_first,
          b.won_move, b.purchase_at, case when b.cur_won then b.created_at end
        ) as qualified_at,
        case
          when b.purchase_value > 0 then b.purchase_value
          when (b.won_move is not null or b.purchase_at is not null or b.cur_won) and b.lead_value > 0 then b.lead_value
        end as sale_value
      from base b
    )`;
}
