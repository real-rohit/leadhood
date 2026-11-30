import { Injectable, Logger, Inject, forwardRef } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { eq, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { describeDbError } from '../../core/database/pg-timeout.util.js';
import { organizations } from '../../core/database/schema/organizations.js';
import { businessProfiles } from '../../core/database/schema/business_rules.js';
import { organizationNameSql } from '../../shared/utils/business-profile.util.js';
import { EscalationTaskService } from '../tasks/escalation-task.service.js';
import { resolveFollowupPolicy } from './utils/resolve-followup-policy.util.js';
import { BUYING_SIGNAL_SCORE_SQL } from './followup-bucket.service.js';
import { notAutoReplySql } from '../ai/utils/auto-reply.util.js';
import { lowSignalReason, NO_TASK_LOW_SIGNAL } from '../tasks/utils/stale-reminder-priority.util.js';

/**
 * Last customer message that leaves nothing to chase when the chat goes quiet (owner rule
 * 2026-11-02): greeting, festival wish, greeting card, emoji, sticker, reaction.
 */
const NO_TASK_AFTER = NO_TASK_LOW_SIGNAL;
import {
  SILENT_TASKS_STARTED_AT_KEY,
  SILENT_TASK_SOURCE,
  isWithinBusinessHours,
  resolveSilentTasksStart,
  silentTaskPriority,
  type SilentTaskKind,
} from './utils/silent-lead.util.js';

/**
 * §10bn: has the lead's owner ever worked it — a message they sent, a call they made, or a note /
 * call / stage change they logged? Leads the pool only parked on someone read false.
 */
const OWNER_WORKED_SQL = sql`(
  COALESCE(c.assigned_user_id, l.assigned_user_id) IS NOT NULL AND (
    EXISTS (
      SELECT 1 FROM messages om
      WHERE om.conversation_id = l.conversation_id AND om.sender_type = 'user'
        AND om.metadata->>'sentBy' = COALESCE(c.assigned_user_id, l.assigned_user_id)::text
    )
    OR EXISTS (
      SELECT 1 FROM agent_phone_call_events oe
      WHERE oe.lead_id = l.id AND oe.user_id = COALESCE(c.assigned_user_id, l.assigned_user_id)
    )
    OR EXISTS (
      SELECT 1 FROM lead_activities oa
      WHERE oa.lead_id = l.id AND oa.performed_by_id = COALESCE(c.assigned_user_id, l.assigned_user_id)
        AND oa.type IN ('note', 'note_added', 'call', 'stage_change')
    )
  )
)`;

/** The customer's own bot (greeting / away message) is not a customer reply. */
const NOT_AUTO_REPLY = notAutoReplySql('m');

/**
 * A message we sent this customer directly — an agent or AI message, not a broadcast (DoubleTick
 * template mirrors are `system`; Evolution broadcasts carry `broadcastId`).
 */
const OUR_DIRECT_MESSAGE = sql`(m.sender_type IN ('user', 'ai') AND NOT (m.metadata ? 'broadcastId'))`;

/**
 * Sent by the system on its own — a template, a scheduled AI follow-up, an IndiaMART welcome
 * (`sentBy = 'system'`). Not a conversation: it never starts a silent clock (owner rule 2026-10-30).
 */
const automaticMessageSql = (a: string) => sql.raw(`(
  ${a}.metadata->>'sentBy' = 'system' OR ${a}.metadata ? 'templateName' OR ${a}.metadata ? 'isFollowup'
)`);

/** The AI agent's own chat reply (not a template or scheduled follow-up). */
const AI_REPLY = sql`(${OUR_DIRECT_MESSAGE} AND NOT ${automaticMessageSql('m')}
  AND (m.sender_type = 'ai' OR m.metadata->>'sentBy' = 'system_agent'))`;

/**
 * A person on our side worked the chat after `since`: a message an agent sent (CRM, phone or the
 * DoubleTick app), a call, or a note / call log. Then the agent is on it — no silent task
 * (owner rule 2026-10-30: tasks were opening right after the agent had messaged, called or noted).
 */
const humanWorkedSinceSql = (since: ReturnType<typeof sql>) => sql`(
  EXISTS (
    SELECT 1 FROM messages hm
    WHERE hm.conversation_id = l.conversation_id AND hm.sender_type = 'user'
      AND NOT hm.is_internal AND hm.deleted_at IS NULL AND hm.created_at > ${since}
      AND NOT (hm.metadata ? 'broadcastId') AND NOT ${automaticMessageSql('hm')}
      AND COALESCE(hm.metadata->>'sentBy', '') <> 'system_agent'
  )
  OR EXISTS (
    SELECT 1 FROM agent_phone_call_events he
    WHERE he.lead_id = l.id AND he.created_at > ${since}
  )
  OR EXISTS (
    SELECT 1 FROM lead_activities ha
    WHERE ha.lead_id = l.id AND ha.performed_by_id IS NOT NULL AND ha.created_at > ${since}
      AND ha.type IN ('note', 'note_added', 'call')
  )
)`;

/** Most tasks one scan opens per org — a safety valve, not a target (~70 leads go quiet per day). */
const MAX_TASKS_PER_RUN = 50;

/**
 * Silent lead → agent task (§10bf), independent of AI follow-ups. Runs every 10 minutes:
 * 1. closes silent-lead tasks whose customer has replied;
 * 2. in business hours, opens a task for
 *    - `went_silent`: the customer replied at least once and has not answered the AI's reply for
 *      `silentTaskAfterMinutes` (default 60) — skipped once an agent messaged, called or noted
 *      after the customer's last message;
 *    - `never_replied`: a new lead that has never written anything for `neverRepliedTaskAfterHours`
 *      (default 24) after our last real touch (message, call or note).
 *    Automatic sends (templates, scheduled follow-ups, welcomes) never start either clock.
 * Only silences that began after the feature started (org settings `silentLeadTasksStartedAt`,
 * stamped on the first run) count — the thousands of leads already silent before deploy never get
 * a task. One task per silence; skipped when the lead already has any open task.
 */
@Injectable()
export class SilentLeadScannerService {
  private readonly logger = new Logger(SilentLeadScannerService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly configService: ConfigService,
    @Inject(forwardRef(() => EscalationTaskService))
    private readonly escalationTasks: EscalationTaskService,
  ) {}

  async scanSilentLeads(): Promise<void> {
    if (this.configService.get<string>('SILENT_LEAD_TASKS_ENABLED') === 'false') return;
    const orgs = await this.db.db
      .select({ id: organizations.id, name: organizationNameSql, settings: organizations.settings })
      .from(organizations)
      .leftJoin(businessProfiles, eq(businessProfiles.organizationId, organizations.id));
    for (const org of orgs) {
      try {
        await this.scanOrg(org.id, (org.settings as Record<string, unknown>) || {});
      } catch (err: any) {
        this.logger.error(`Silent-lead scan failed for org ${org.name} (${org.id}): ${describeDbError(err)}`);
      }
    }
  }

  async scanOrg(
    orgId: string,
    settings: Record<string, unknown>,
    now: Date = new Date(),
  ): Promise<{ closed: number; opened: number }> {
    const policy = resolveFollowupPolicy(settings);
    const closed = await this.escalationTasks.closeSilentTasksOnCustomerReply(orgId);
    if (!policy.silentTaskEnabled) return { closed, opened: 0 };

    const startedAt = resolveSilentTasksStart(settings);
    if (!startedAt) {
      // First run: from now on only. Everything already silent stays out.
      await this.db.db
        .update(organizations)
        .set({
          settings: sql`COALESCE(${organizations.settings}, '{}'::jsonb) || ${JSON.stringify({
            [SILENT_TASKS_STARTED_AT_KEY]: now.toISOString(),
          })}::jsonb`,
        })
        .where(eq(organizations.id, orgId));
      this.logger.log(`Silent-lead tasks start for org ${orgId} at ${now.toISOString()}`);
      return { closed, opened: 0 };
    }
    if (!isWithinBusinessHours(settings, now)) return { closed, opened: 0 };

    // §10bn: first hand queued unworked leads to agents who have room, then flag long waits.
    try {
      await this.escalationTasks.dispatchSilentQueue(orgId, now);
      await this.escalationTasks.alertLongSilentQueue(orgId, now);
    } catch (err: any) {
      this.logger.error(`Silent-lead queue dispatch failed for org ${orgId}: ${describeDbError(err)}`);
    }

    const candidates = [
      ...(await this.findWentSilent(orgId, startedAt, policy.silentTaskAfterMinutes, now)),
      ...(await this.findNeverReplied(orgId, startedAt, policy.neverRepliedTaskAfterHours, now)),
    ].slice(0, MAX_TASKS_PER_RUN);

    let opened = 0;
    for (const c of candidates) {
      try {
        const created = await this.escalationTasks.onLeadSilent({
          organizationId: orgId,
          leadId: c.leadId,
          conversationId: c.conversationId,
          assignedUserId: c.assignedUserId,
          leadName: c.leadName || 'Lead',
          kind: c.kind,
          source: SILENT_TASK_SOURCE[c.kind],
          priority: silentTaskPriority(c.kind, c.score),
          silentSince: new Date(c.silentSince),
          silentMinutes: Math.max(
            1,
            Math.round((now.getTime() - new Date(c.silentSince).getTime()) / 60_000),
          ),
          buyingSignalScore: c.score,
          ownerWorked: c.ownerWorked === true,
        });
        if (created) opened++;
      } catch (err: any) {
        this.logger.error(`Silent-lead task failed for lead ${c.leadId}: ${describeDbError(err)}`);
      }
    }
    if (opened || closed) {
      this.logger.log(`Org ${orgId}: silent-lead tasks opened ${opened}, closed on reply ${closed}`);
    }
    return { closed, opened };
  }

  /** Open, AI-active leads: customer wrote after `startedAt`, our first reply after it is older than N min, no reply since. */
  private async findWentSilent(
    orgId: string,
    startedAt: Date,
    afterMinutes: number,
    now: Date,
  ): Promise<Candidate[]> {
    const rows = await this.db.db.execute(sql`
      SELECT l.id AS "leadId", l.conversation_id AS "conversationId", l.name AS "leadName",
             COALESCE(c.assigned_user_id, l.assigned_user_id) AS "assignedUserId",
             ${OWNER_WORKED_SQL} AS "ownerWorked",
             ${BUYING_SIGNAL_SCORE_SQL} AS "score",
             fo.created_at AS "silentSince",
             lc.content AS "lastCustomerText", lc.metadata AS "lastCustomerMeta"
      FROM leads l
      JOIN conversations c ON c.id = l.conversation_id
      LEFT JOIN lead_stages s ON s.id = l.stage_id
      JOIN LATERAL (
        SELECT created_at, content, metadata FROM messages m
        WHERE m.conversation_id = l.conversation_id AND m.sender_type = 'customer'
          AND NOT m.is_internal AND m.deleted_at IS NULL AND ${NOT_AUTO_REPLY}
        ORDER BY created_at DESC LIMIT 1
      ) lc ON true
      JOIN LATERAL (
        SELECT created_at FROM messages m
        WHERE m.conversation_id = l.conversation_id AND ${AI_REPLY}
          AND NOT m.is_internal AND m.deleted_at IS NULL AND m.created_at > lc.created_at
        ORDER BY created_at ASC LIMIT 1
      ) fo ON true
      WHERE l.organization_id = ${orgId}
        AND l.deleted_at IS NULL
        AND c.ai_status = 'active' AND c.escalated_at IS NULL AND c.blocked_at IS NULL
        AND COALESCE(s.kind::text, 'open') NOT IN ('won', 'lost', 'future')
        AND LOWER(COALESCE(s.name, '')) NOT LIKE '%future%'
        AND LOWER(COALESCE(s.name, '')) NOT LIKE '%nurture%'
        AND lc.created_at >= ${startedAt.toISOString()}::timestamptz
        AND fo.created_at < ${now.toISOString()}::timestamptz - (${afterMinutes} || ' minutes')::interval
        AND NOT ${humanWorkedSinceSql(sql`lc.created_at`)}
        AND NOT EXISTS (
          SELECT 1 FROM tasks t
          WHERE t.lead_id = l.id AND t.source = ${SILENT_TASK_SOURCE.went_silent}
            AND t.created_at > lc.created_at
        )
      ORDER BY "score" DESC NULLS LAST, fo.created_at DESC
      LIMIT ${MAX_TASKS_PER_RUN * 3}
    `);
    // A chat that went quiet after "Hi" / "Good morning" / 🙏 has nothing to chase: no task.
    return (rows as any[])
      .filter(
        (r) =>
          !NO_TASK_AFTER.has(
            lowSignalReason({ content: r.lastCustomerText, metadata: r.lastCustomerMeta }) || '',
          ),
      )
      .slice(0, MAX_TASKS_PER_RUN)
      .map(({ lastCustomerText: _t, lastCustomerMeta: _m, ...r }) => ({ ...r, kind: 'went_silent' as const }));
  }

  /** New leads (created after `startedAt`) with no customer message at all for N hours. */
  private async findNeverReplied(
    orgId: string,
    startedAt: Date,
    afterHours: number,
    now: Date,
  ): Promise<Candidate[]> {
    const rows = await this.db.db.execute(sql`
      SELECT l.id AS "leadId", l.conversation_id AS "conversationId", l.name AS "leadName",
             COALESCE(c.assigned_user_id, l.assigned_user_id) AS "assignedUserId",
             ${OWNER_WORKED_SQL} AS "ownerWorked",
             ${BUYING_SIGNAL_SCORE_SQL} AS "score",
             lt.at AS "silentSince"
      FROM leads l
      JOIN conversations c ON c.id = l.conversation_id
      LEFT JOIN lead_stages s ON s.id = l.stage_id
      -- the clock runs from our last real touch (agent / AI message, call, note), never from lead
      -- creation (an old lead got a task minutes after the agent's first message) or from an
      -- automatic template.
      -- our_at IS NOT NULL also means "we did reach out" (imported contacts nobody has messaged,
      -- or only sent a broadcast, are not "unanswered"; automatic templates alone don't count).
      -- Kept here, per lead, instead of a separate EXISTS: Postgres turned that EXISTS into a
      -- semi-join over every message of every org (55s, past the 30s timeout on 2026-11-11).
      -- OFFSET 0 keeps the subquery from being flattened back into the outer query.
      JOIN LATERAL (
        SELECT t.our_at, GREATEST(t.our_at, t.call_at, t.note_at) AS at
        FROM (
          SELECT
            (SELECT max(m.created_at) FROM messages m
              WHERE m.conversation_id = l.conversation_id AND ${OUR_DIRECT_MESSAGE}
                AND NOT ${automaticMessageSql('m')} AND NOT m.is_internal AND m.deleted_at IS NULL) AS our_at,
            (SELECT max(e.created_at) FROM agent_phone_call_events e WHERE e.lead_id = l.id) AS call_at,
            (SELECT max(a.created_at) FROM lead_activities a
              WHERE a.lead_id = l.id AND a.performed_by_id IS NOT NULL
                AND a.type IN ('note', 'note_added', 'call')) AS note_at
          OFFSET 0
        ) t
      ) lt ON lt.our_at IS NOT NULL
      WHERE l.organization_id = ${orgId}
        AND l.deleted_at IS NULL
        AND c.ai_status = 'active' AND c.escalated_at IS NULL AND c.blocked_at IS NULL
        AND COALESCE(s.kind::text, 'open') NOT IN ('won', 'lost', 'future')
        AND LOWER(COALESCE(s.name, '')) NOT LIKE '%future%'
        AND LOWER(COALESCE(s.name, '')) NOT LIKE '%nurture%'
        AND l.created_at >= ${startedAt.toISOString()}::timestamptz
        AND lt.at < ${now.toISOString()}::timestamptz - (${afterHours} || ' hours')::interval
        -- nothing came back at all — not even their bot's auto-reply (a business number with a bot
        -- is not a lead to cold-call)
        AND NOT EXISTS (
          SELECT 1 FROM messages m
          WHERE m.conversation_id = l.conversation_id AND m.sender_type = 'customer'
            AND NOT m.is_internal AND m.deleted_at IS NULL
        )
        AND NOT EXISTS (
          SELECT 1 FROM tasks t WHERE t.lead_id = l.id AND t.source = ${SILENT_TASK_SOURCE.never_replied}
        )
      ORDER BY l.created_at DESC
      LIMIT ${MAX_TASKS_PER_RUN}
    `);
    return (rows as any[]).map((r) => ({ ...r, kind: 'never_replied' as const }));
  }
}

interface Candidate {
  leadId: string;
  conversationId: string;
  leadName: string | null;
  assignedUserId: string | null;
  ownerWorked: boolean | null;
  score: number | null;
  silentSince: string | Date;
  kind: SilentTaskKind;
}
