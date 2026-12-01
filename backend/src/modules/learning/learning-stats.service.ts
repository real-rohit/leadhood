import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { withOrg } from './learning-db.util.js';

/** Fewer AI replies than this in a version's window: the page says "not enough data yet". */
export const STATS_MIN_AI_REPLIES = 30;

export interface VersionStats {
  versionId: string;
  versionNo: number;
  status: string;
  /** Start / end of the window counted (live from → retired at, or now). */
  from: string | null;
  to: string | null;
  /** How the events were matched: stamped with the version id, or by the time it was live. */
  matchedBy: 'version_id' | 'time_window' | 'none';
  aiReplies: number;
  takeovers: number;
  handoffs: number;
  guardHits: number;
  visits: number;
  sales: number;
  enoughData: boolean;
}

/**
 * "How it is doing" (chat brain v3 P10): ledger counts per agent version. Read-only, no learning logic.
 *
 * A ledger event counts for a version when it carries that `agent_version_id`; events without one (the
 * old reply path, events written before brain v3 stamped versions) count for the version that was live
 * at that time. Rollout percent is ignored in the time window (a version at 30 % shares its window with
 * its fallback), so these are rough per-version numbers, labelled as such on the page.
 *
 * Visits = an outcome moving a lead into a stage whose name contains "visit"; sales = outcome `won`.
 * Repeated questions and the split by customer type are not in the ledger yet (null on the page).
 */
@Injectable()
export class LearningStatsService {
  constructor(private readonly database: DatabaseService) {}

  async versionStats(organizationId: string): Promise<{
    minAiReplies: number;
    versions: VersionStats[];
    repeatedQuestions: null;
    byCustomerType: null;
  }> {
    const rows = await withOrg<any[]>(
      this.database.db,
      organizationId,
      async (tx) => {
        const res = await tx.execute(sql`
        with v as (
          select id, version_no, status, went_live_at as s,
                 coalesce(retired_at, now()) as e
          from agent_versions
          where organization_id = ${organizationId}
        ),
        ev as (
          select ce.event_type, ce.payload, ce.agent_version_id, ce.created_at
          from conversation_events ce
          where ce.organization_id = ${organizationId}
            and ce.event_type in ('outbound_message','takeover','handoff','guard_hit','outcome')
            and ce.created_at >= (select coalesce(min(s), now()) from v)
        ),
        m as (
          select v.id as version_id,
                 case when ev.agent_version_id is not null then 'version_id' else 'time_window' end as matched_by,
                 ev.event_type, ev.payload
          from ev
          join v on (ev.agent_version_id = v.id)
                 or (ev.agent_version_id is null and v.s is not null
                     and ev.created_at >= v.s and ev.created_at < v.e)
        )
        select v.id, v.version_no, v.status, v.s, v.e,
          coalesce(max(m.matched_by), 'none') as matched_by,
          count(*) filter (where m.event_type = 'outbound_message'
                             and m.payload->>'senderUserId' = 'system_agent')::int as ai_replies,
          count(*) filter (where m.event_type = 'takeover')::int as takeovers,
          count(*) filter (where m.event_type = 'handoff')::int as handoffs,
          count(*) filter (where m.event_type = 'guard_hit')::int as guard_hits,
          count(*) filter (where m.event_type = 'outcome' and m.payload->>'kind' = 'won')::int as sales,
          count(*) filter (where m.event_type = 'outcome' and m.payload->>'kind' = 'stage_changed'
            and exists (select 1 from lead_stages ls
                        where ls.organization_id = ${organizationId}
                          and ls.id::text = m.payload->>'toStageId'
                          and ls.name ilike '%visit%'))::int as visits
        from v
        left join m on m.version_id = v.id
        group by v.id, v.version_no, v.status, v.s, v.e
        order by v.version_no desc
        limit 50
      `);
        return res.rows ?? res;
      },
    );
    const iso = (d: unknown) => (d ? new Date(d as any).toISOString() : null);
    return {
      minAiReplies: STATS_MIN_AI_REPLIES,
      repeatedQuestions: null,
      byCustomerType: null,
      versions: rows.map((r) => ({
        versionId: r.id,
        versionNo: Number(r.version_no),
        status: r.status,
        from: iso(r.s),
        to: r.s ? iso(r.e) : null,
        matchedBy: r.matched_by,
        aiReplies: Number(r.ai_replies) || 0,
        takeovers: Number(r.takeovers) || 0,
        handoffs: Number(r.handoffs) || 0,
        guardHits: Number(r.guard_hits) || 0,
        visits: Number(r.visits) || 0,
        sales: Number(r.sales) || 0,
        enoughData: (Number(r.ai_replies) || 0) >= STATS_MIN_AI_REPLIES,
      })),
    };
  }
}
