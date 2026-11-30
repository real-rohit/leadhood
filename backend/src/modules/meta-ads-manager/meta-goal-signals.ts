import { sql } from 'drizzle-orm';
import { funnelCte } from '../leads/lead-funnel.service.js';
import { readCapiSettings } from '../meta-ads/meta-capi.util.js';
import { rowsOf, withOrg } from '../sales/sales-db.util.js';
import {
  GOAL_STAGES,
  STAGE_EVENT_NAME,
  type GoalSignals,
  type GoalStage,
  type StageStat,
} from './meta-goals.util.js';

type Db = {
  execute: (q: any) => Promise<unknown>;
  transaction: <T>(fn: (tx: any) => Promise<T>) => Promise<T>;
};

/** Column of the per-lead row that holds when the lead reached each stage. */
const STAGE_COL: Record<GoalStage, string> = {
  qualified: 'q_at',
  visit: 'v_at',
  purchase: 'p_at',
};

/**
 * Package M1: what the conversion-leads readiness check reads for one org, all in one query.
 * - Form leads from ads = `meta_ad_attributions` rows of source lead_ads with a real leadgen id
 *   (the same rows M0 sends Lead / Qualified / Visit / Purchase for), repeats left out.
 * - Stage times = the lead funnel (`funnelCte`, the one M0 reads); Purchase also counts a sales-ledger
 *   sale (S1). A stage counts only when it came after the form fill (Meta drops earlier events).
 * - Events sent = M0's `meta_capi_events` on the lead-form channel.
 * Every table is filtered by organization; the query runs inside withOrg (sales has row-level security).
 */
export async function readGoalSignals(
  db: Db,
  organizationId: string,
  connectionMetadata: Record<string, any> | null | undefined,
): Promise<GoalSignals> {
  const capi = readCapiSettings(connectionMetadata ?? {});
  const stageSelects = GOAL_STAGES.map((s) => {
    const c = sql.raw(STAGE_COL[s]);
    return sql`
      count(*) filter (where created_time <= now() - interval '28 days' and ${c} is not null
        and ${c} <= created_time + interval '28 days') as ${sql.raw(`reached_${s}`)},
      percentile_cont(0.5) within group (order by extract(epoch from (${c} - created_time)) / 86400.0)
        filter (where ${c} is not null and created_time > now() - interval '90 days') as ${sql.raw(`median_${s}`)},
      count(*) filter (where ${c} is not null and ${c} > now() - interval '28 days') as ${sql.raw(`events_${s}`)},
      count(*) filter (where created_time <= now() - interval '28 days' and ${c} is not null
        and ${c} < created_time + interval '1 hour') as ${sql.raw(`instant_${s}`)}`;
  });
  const query = sql`
    ${funnelCte(organizationId)},
    form as (
      select distinct on (a.lead_id) a.lead_id, a.created_time
      from meta_ad_attributions a
      where a.organization_id = ${organizationId} and a.lead_id is not null and a.source = 'lead_ads'
        and a.meta_lead_id ~ '^[0-9]{15,17}$' and a.created_time is not null
        and a.created_time > now() - interval '118 days'
        and coalesce(a.quality_flags->>'duplicate', '') <> 'true'
      order by a.lead_id, a.created_time asc
    ),
    x as (
      select form.lead_id, form.created_time,
        -- 5 minutes of slack: the lead row and the attribution row are written moments apart.
        case when f.qualified_at >= form.created_time - interval '5 minutes' then greatest(f.qualified_at, form.created_time) end as q_at,
        case when f.first_visit_at >= form.created_time - interval '5 minutes' then greatest(f.first_visit_at, form.created_time) end as v_at,
        (select min(t) from (values
            (case when f.won_at >= form.created_time - interval '5 minutes' then greatest(f.won_at, form.created_time) end),
            ((select min(sl.created_at) from sales sl
              where sl.organization_id = ${organizationId} and sl.lead_id = form.lead_id
                and sl.cancelled_at is null and sl.created_at >= form.created_time))
          ) v(t)) as p_at
      from form join funnel f on f.lead_id = form.lead_id
    )
    select
      count(*) filter (where created_time > now() - interval '28 days') as leads28,
      count(*) filter (where created_time <= now() - interval '28 days') as cohort,
      ${sql.join(stageSelects, sql`,`)}
    from x`;
  const sent = sql`
    select event_name, count(*) filter (where status = 'sent' and sent_at > now() - interval '28 days') as n28,
      count(*) filter (where status = 'sent' and sent_at > now() - interval '7 days') as n7
    from meta_capi_events
    where organization_id = ${organizationId} and channel = 'lead_ads'
    group by event_name`;
  const lastError = sql`
    select error from meta_capi_events
    where organization_id = ${organizationId} and channel = 'lead_ads' and status in ('failed', 'blocked')
      and updated_at > now() - interval '7 days'
    order by updated_at desc limit 1`;
  const [mainRes, sentRes, errRes] = await withOrg(
    db as any,
    organizationId,
    async (tx) => [
      await tx.execute(query),
      await tx.execute(sent),
      await tx.execute(lastError),
    ],
  );
  const m = rowsOf<Record<string, unknown>>(mainRes)[0] ?? {};
  const sentRows = rowsOf<{ event_name: string; n28: unknown; n7: unknown }>(
    sentRes,
  );
  const sent28 = new Map(
    sentRows.map((r) => [String(r.event_name), Number(r.n28 || 0)]),
  );
  const num = (v: unknown) => Number(v || 0);
  const cohort = num(m.cohort);
  const stages: StageStat[] = GOAL_STAGES.map((s) => {
    const reached = num(m[`reached_${s}`]);
    const median = m[`median_${s}`];
    return {
      stage: s,
      cohortLeads: cohort,
      reachedIn28Days: reached,
      share: cohort > 0 ? reached / cohort : null,
      medianDays: median == null ? null : Math.round(Number(median) * 10) / 10,
      eventsLast28Days: num(m[`events_${s}`]),
      reachedWithinHour: num(m[`instant_${s}`]),
      sentLast28Days: sent28.get(STAGE_EVENT_NAME[s]) ?? 0,
    };
  });
  const err = rowsOf<{ error: string | null }>(errRes)[0]?.error ?? null;
  return {
    capiEnabled: capi.enabled,
    datasetId: capi.enabled ? capi.datasetId || null : null,
    formLeadsLast28Days: num(m.leads28),
    leadAdsSentLast7Days: sentRows.reduce((a, r) => a + num(r.n7), 0),
    lastLeadAdsError: err ? String(err).slice(0, 200) : null,
    stages,
  };
}
