import { Injectable } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { swrCache } from '../../core/redis/swr-cache.util.js';
import {
  assignedUserSqlAnd,
  resolveTeamDataScope,
  type TeamDataScope,
} from '../../core/auth/rbac/scope.util.js';
import { loadOrgTimezone } from '../../shared/utils/org-timezone.util.js';
import { effectiveLeadSourceSql } from '../leads/utils/lead-source.util.js';

const LEAD_SOURCE_SQL = effectiveLeadSourceSql(sql`l.source`);

/**
 * Who a message is from, for alias `m`. AI and automated follow-ups are stored as
 * sender_type 'user' with sentBy 'system_agent' / 'system' (or isFollowup), so they
 * count as AI here, not as the team.
 */
const SENDER_KIND = sql`(CASE
  WHEN m.sender_type = 'ai' THEN 'ai'
  WHEN m.sender_type = 'user' AND (
    COALESCE(m.metadata->>'sentBy', '') IN ('system', 'system_agent')
    OR COALESCE(m.metadata->>'isFollowup', '') = 'true'
  ) THEN 'ai'
  ELSE m.sender_type::text
END)`;

/**
 * The command center refreshes on every socket event; SWR absorbs bursts. Month and year
 * scan far more rows and move slowly, so they are recomputed less often.
 */
const SWR_BY_PERIOD = {
  // maxAge is how long a stale snapshot may still be shown while a refresh runs, so a slow
  // or failed refresh keeps the last numbers on screen instead of a cold, blocking load.
  // A cold compute takes 15-30s on prod, so keep the last snapshot for a day: opening the
  // dashboard after a quiet spell shows it at once and the socket refresh brings new numbers.
  day: { freshSeconds: 8, maxAgeSeconds: 86_400 },
  month: { freshSeconds: 60, maxAgeSeconds: 86_400 },
  year: { freshSeconds: 300, maxAgeSeconds: 86_400 },
} as const;
/** Snapshot reads in flight at once per compute. */
const QUERY_CONCURRENCY = 4;
const REDIS_KEY_PREFIX = 'analytics:cc:v3:';

type Row = Record<string, any>;

/** The calendar window the dashboard reports on (org timezone). */
export type CommandCenterPeriod = 'day' | 'month' | 'year';
export const COMMAND_CENTER_PERIODS: readonly CommandCenterPeriod[] = [
  'day',
  'month',
  'year',
];

/** Flow chart bucket per period: hours of today, days of this month, months of this year. */
const FLOW_FIELD: Record<CommandCenterPeriod, string> = {
  day: 'hour',
  month: 'day',
  year: 'month',
};

const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

function scopeKey(scope: TeamDataScope): string {
  if (scope.unrestricted) return 'org';
  return `${scope.includeUnassigned ? 1 : 0}:${[...scope.assignedUserIds].sort().join(',')}`;
}

/**
 * One snapshot of everything happening in the CRM right now — the Command Center
 * dashboard's single read. Every block respects the caller's team scope.
 */
@Injectable()
export class CommandCenterService {
  constructor(
    private readonly databaseService: DatabaseService,
    private readonly redis: RedisService,
  ) {}

  /**
   * Runs the snapshot's reads a few at a time. All of them at once took 17 pool connections
   * per compute and starved the rest of the API on the 2-core database.
   */
  private async limited<T extends readonly (() => Promise<Row[]>)[]>(
    tasks: T,
  ): Promise<{ -readonly [K in keyof T]: Row[] }> {
    const out: Row[][] = new Array(tasks.length);
    let next = 0;
    const worker = async () => {
      while (next < tasks.length) {
        const i = next++;
        out[i] = await tasks[i]();
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(QUERY_CONCURRENCY, tasks.length) }, worker),
    );
    return out as { -readonly [K in keyof T]: Row[] };
  }

  private async rows(query: SQL): Promise<Row[]> {
    const res: any = await this.databaseService.db.execute(query);
    return (Array.isArray(res) ? res : res?.rows || []) as Row[];
  }

  async getSnapshot(
    organizationId: string,
    userId: string,
    role: string,
    period: CommandCenterPeriod = 'day',
  ) {
    const isAgentRole = role === 'agent';
    const scope: TeamDataScope = isAgentRole
      ? {
          unrestricted: false,
          assignedUserIds: [userId],
          includeUnassigned: false,
        }
      : await resolveTeamDataScope(this.databaseService.db, organizationId, {
          userId,
          role,
        });
    const key = `${REDIS_KEY_PREFIX}${organizationId}:${period}:${isAgentRole ? 'a' : 's'}:${scopeKey(scope)}`;
    return swrCache(this.redis, key, SWR_BY_PERIOD[period], () =>
      this.compute(organizationId, scope, !isAgentRole, period),
    );
  }

  private async compute(
    organizationId: string,
    scope: TeamDataScope,
    includeOrgWide: boolean,
    period: CommandCenterPeriod,
  ) {
    const tz = await loadOrgTimezone(this.databaseService.db, organizationId);
    const org = organizationId;
    const convScope = assignedUserSqlAnd(sql`c.assigned_user_id`, scope);
    const leadScope = assignedUserSqlAnd(sql`l.assigned_user_id`, scope);
    const taskScope = assignedUserSqlAnd(sql`t.assigned_to_id`, scope);
    const fuScope = assignedUserSqlAnd(sql`f.assigned_to_id`, scope);
    const dayStart = sql`(date_trunc('day', now() AT TIME ZONE ${tz}) AT TIME ZONE ${tz})`;
    // `period` is one of COMMAND_CENTER_PERIODS, so these raw fragments are fixed strings.
    const unit = sql.raw(`'${period}'`);
    const oneUnit = sql.raw(`interval '1 ${period}'`);
    const flowField = sql.raw(FLOW_FIELD[period]);
    const pStart = sql`(date_trunc(${unit}, now() AT TIME ZONE ${tz}) AT TIME ZONE ${tz})`;
    // Comparison: the previous period up to the same point (yesterday / last month / last year so far).
    const yStart = sql`(${pStart} - ${oneUnit})`;
    const yNow = sql`(now() - ${oneUnit})`;
    const memberIds = scope.unrestricted
      ? null
      : scope.assignedUserIds.length
        ? sql.join(
            scope.assignedUserIds.map((id) => sql`${id}::uuid`),
            sql`, `,
          )
        : sql`NULL::uuid`;

    const [
      pulse,
      hourly,
      heatmap,
      pipeline,
      inbox,
      tasks,
      followups,
      agents,
      lines,
      activity,
      enquiries,
      sources,
      demand,
      broadcasts,
      aiEngine,
      escalationReasons,
      recentEvents,
    ] = await this.limited([
      // Today vs. the same clock time yesterday.
      () =>
        this.rows(sql`
        WITH m AS (
          SELECT ${SENDER_KIND} AS sender_type, m.created_at, m.conversation_id
          FROM messages m
          JOIN conversations c ON c.id = m.conversation_id AND c.deleted_at IS NULL
          WHERE m.organization_id = ${org}
            AND m.deleted_at IS NULL
            AND COALESCE(m.is_internal, false) = false
            AND m.created_at >= ${yStart}
            ${convScope}
        )
        SELECT
          extract(${flowField} FROM now() AT TIME ZONE ${tz})::int AS cur,
          extract(day FROM date_trunc('month', now() AT TIME ZONE ${tz}) + interval '1 month - 1 day')::int AS dim,
          count(*) FILTER (WHERE created_at >= ${pStart} AND sender_type = 'customer')::int AS inbound,
          count(*) FILTER (WHERE created_at >= ${pStart} AND sender_type = 'user')::int AS human_out,
          count(*) FILTER (WHERE created_at >= ${pStart} AND sender_type = 'ai')::int AS ai_out,
          count(DISTINCT conversation_id) FILTER (WHERE created_at >= ${pStart})::int AS active_chats,
          count(*) FILTER (WHERE created_at < ${yNow} AND sender_type = 'customer')::int AS y_inbound,
          count(*) FILTER (WHERE created_at < ${yNow} AND sender_type = 'user')::int AS y_human_out,
          count(*) FILTER (WHERE created_at < ${yNow} AND sender_type = 'ai')::int AS y_ai_out,
          count(DISTINCT conversation_id) FILTER (WHERE created_at < ${yNow})::int AS y_active_chats,
          (SELECT count(*)::int FROM leads l
             WHERE l.organization_id = ${org} AND l.deleted_at IS NULL
               AND l.created_at >= ${pStart} ${leadScope}) AS new_leads,
          (SELECT count(*)::int FROM leads l
             WHERE l.organization_id = ${org} AND l.deleted_at IS NULL
               AND l.created_at >= ${yStart} AND l.created_at < ${yNow} ${leadScope}) AS y_new_leads,
          (SELECT count(*)::int FROM agent_phone_call_events e
             WHERE e.organization_id = ${org} AND COALESCE(e.called_at, e.started_at) >= ${pStart}
               ${memberIds ? sql`AND e.user_id IN (${memberIds})` : sql``}) AS calls,
          (SELECT COALESCE(sum(e.duration_seconds), 0)::int FROM agent_phone_call_events e
             WHERE e.organization_id = ${org} AND COALESCE(e.called_at, e.started_at) >= ${pStart}
               ${memberIds ? sql`AND e.user_id IN (${memberIds})` : sql``}) AS call_seconds,
          (SELECT count(*)::int FROM agent_phone_call_events e
             WHERE e.organization_id = ${org} AND COALESCE(e.called_at, e.started_at) >= ${yStart}
               AND COALESCE(e.called_at, e.started_at) < ${yNow}
               ${memberIds ? sql`AND e.user_id IN (${memberIds})` : sql``}) AS y_calls,
          (SELECT count(*)::int FROM lead_activities a
             JOIN leads l ON l.id = a.lead_id AND l.deleted_at IS NULL
             JOIN lead_stages s ON s.id = l.stage_id AND s.kind = 'won'
             WHERE a.organization_id = ${org} AND a.type = 'stage_change'
               AND a.created_at >= ${pStart} ${leadScope}) AS won_today
        FROM m
      `),
      // Flow across the period: by hour today, by day this month, by month this year.
      () =>
        this.rows(sql`
        SELECT extract(${flowField} FROM m.created_at AT TIME ZONE ${tz})::int AS bucket,
          count(*) FILTER (WHERE ${SENDER_KIND} = 'customer')::int AS inbound,
          count(*) FILTER (WHERE ${SENDER_KIND} = 'user')::int AS human,
          count(*) FILTER (WHERE ${SENDER_KIND} = 'ai')::int AS ai
        FROM messages m
        JOIN conversations c ON c.id = m.conversation_id AND c.deleted_at IS NULL
        WHERE m.organization_id = ${org} AND m.deleted_at IS NULL
          AND COALESCE(m.is_internal, false) = false
          AND m.created_at >= ${pStart}
          ${convScope}
        GROUP BY 1
      `),
      // Inbound customer messages: weekday × hour over the last 7 days.
      () =>
        this.rows(sql`
        SELECT extract(isodow FROM m.created_at AT TIME ZONE ${tz})::int AS dow,
          extract(hour FROM m.created_at AT TIME ZONE ${tz})::int AS hour,
          count(*)::int AS count
        FROM messages m
        JOIN conversations c ON c.id = m.conversation_id AND c.deleted_at IS NULL
        WHERE m.organization_id = ${org} AND m.deleted_at IS NULL
          AND m.sender_type = 'customer'
          AND m.created_at >= now() - interval '7 days'
          ${convScope}
        GROUP BY 1, 2
      `),
      // Pipeline by stage, in stage order.
      () =>
        this.rows(sql`
        SELECT s.id, s.name, s.color, s.kind, s."order" AS ord,
          count(l.id)::int AS count,
          COALESCE(sum(l.value), 0)::float AS value,
          count(l.id) FILTER (WHERE l.updated_at >= ${pStart})::int AS moved_today
        FROM lead_stages s
        LEFT JOIN leads l ON l.stage_id = s.id AND l.deleted_at IS NULL
          AND l.organization_id = ${org} ${leadScope}
        WHERE s.organization_id = ${org}
        GROUP BY s.id
        ORDER BY s."order" ASC, s.name ASC
      `),
      // Inbox health.
      () =>
        this.rows(sql`
        WITH lastmsg AS (
          SELECT DISTINCT ON (m.conversation_id) m.conversation_id, m.sender_type, m.created_at
          FROM messages m
          JOIN conversations c ON c.id = m.conversation_id
          WHERE m.organization_id = ${org} AND m.deleted_at IS NULL
            AND COALESCE(m.is_internal, false) = false
            AND m.sender_type IN ('customer', 'user', 'ai')
            AND c.deleted_at IS NULL AND c.status = 'open'
            AND c.last_message_at >= now() - interval '24 hours'
            ${convScope}
          ORDER BY m.conversation_id, m.created_at DESC
        )
        SELECT
          count(*) FILTER (WHERE c.status = 'open')::int AS open,
          count(*) FILTER (WHERE c.status = 'open' AND c.assigned_user_id IS NULL)::int AS unassigned,
          count(*) FILTER (WHERE c.status = 'open' AND c.ai_status = 'active')::int AS ai_active,
          count(*) FILTER (WHERE c.status = 'open' AND c.ai_status <> 'active')::int AS ai_paused,
          count(*) FILTER (WHERE c.status = 'open' AND c.escalated_at >= now() - interval '24 hours')::int AS escalated,
          count(*) FILTER (WHERE c.unread_count > 0)::int AS unread_chats,
          (SELECT count(*)::int FROM lastmsg WHERE sender_type = 'customer') AS awaiting,
          (SELECT COALESCE(extract(epoch FROM now() - min(created_at)) / 60, 0)::int
             FROM lastmsg WHERE sender_type = 'customer') AS oldest_wait_min
        FROM conversations c
        WHERE c.organization_id = ${org} AND c.deleted_at IS NULL ${convScope}
      `),
      () =>
        this.rows(sql`
        SELECT
          count(*) FILTER (WHERE t.status IN ('todo', 'in_progress', 'blocked'))::int AS open,
          count(*) FILTER (WHERE t.status IN ('todo', 'in_progress', 'blocked') AND t.due_at < now())::int AS overdue,
          count(*) FILTER (WHERE t.status IN ('todo', 'in_progress', 'blocked')
            AND t.due_at >= now() AND t.due_at >= ${dayStart} AND t.due_at < ${dayStart} + interval '1 day')::int AS due_today,
          count(*) FILTER (WHERE t.status = 'done' AND t.completed_at >= ${pStart})::int AS done_today
        FROM tasks t
        WHERE t.organization_id = ${org} AND t.deleted_at IS NULL ${taskScope}
      `),
      () =>
        this.rows(sql`
        SELECT
          count(*) FILTER (WHERE f.status IN ('scheduled', 'snoozed')
            AND f.due_at >= ${dayStart} AND f.due_at < ${dayStart} + interval '1 day')::int AS due_today,
          count(*) FILTER (WHERE f.status IN ('scheduled', 'snoozed') AND f.due_at < now())::int AS overdue,
          count(*) FILTER (WHERE f.status IN ('sent', 'responded', 'completed')
            AND f.updated_at >= ${pStart})::int AS sent_today,
          count(*) FILTER (WHERE f.status = 'responded' AND f.updated_at >= ${pStart})::int AS responded_today
        FROM lead_followups f
        WHERE f.organization_id = ${org} ${fuScope}
      `),
      // Per-person live board: one grouped pass per table instead of ten subqueries per person
      // (the per-person form scanned the period's messages once per member and timed out on Year).
      () =>
        this.rows(sql`
        WITH members AS (
          SELECT u.id, u.name, om.role
          FROM organization_memberships om
          JOIN users u ON u.id = om.user_id AND u.deleted_at IS NULL
          WHERE om.organization_id = ${org}
            AND u.status = 'active'
            ${memberIds ? sql`AND u.id IN (${memberIds})` : sql``}
          ORDER BY u.name ASC
          LIMIT 60
        ),
        msg AS (
          SELECT m.metadata->>'sentBy' AS uid,
            count(*) FILTER (WHERE m.created_at >= ${pStart})::int AS messages_today,
            max(m.created_at) FILTER (WHERE m.created_at >= now() - interval '7 days') AS last_message_at
          FROM messages m
          WHERE m.organization_id = ${org} AND m.sender_type = 'user' AND m.deleted_at IS NULL
            AND m.created_at >= LEAST(${pStart}, now() - interval '7 days')
            AND m.metadata->>'sentBy' IN (SELECT id::text FROM members)
          GROUP BY 1
        ),
        act AS (
          SELECT a.performed_by_id AS uid, max(a.created_at) AS last_activity_at
          FROM lead_activities a
          WHERE a.organization_id = ${org} AND a.created_at >= now() - interval '7 days'
            AND a.performed_by_id IN (SELECT id FROM members)
          GROUP BY 1
        ),
        calls AS (
          SELECT e.user_id AS uid, count(*)::int AS calls_today,
            COALESCE(sum(e.duration_seconds), 0)::int AS call_seconds
          FROM agent_phone_call_events e
          WHERE e.organization_id = ${org} AND COALESCE(e.called_at, e.started_at) >= ${pStart}
            AND e.user_id IN (SELECT id FROM members)
          GROUP BY 1
        ),
        tk AS (
          SELECT t.assigned_to_id AS uid,
            count(*) FILTER (WHERE t.status = 'done' AND t.completed_at >= ${pStart})::int AS tasks_done,
            count(*) FILTER (WHERE t.status IN ('todo', 'in_progress', 'blocked'))::int AS tasks_open,
            count(*) FILTER (WHERE t.status IN ('todo', 'in_progress', 'blocked') AND t.due_at < now())::int AS tasks_overdue
          FROM tasks t
          WHERE t.organization_id = ${org} AND t.assigned_to_id IN (SELECT id FROM members)
            AND (t.status IN ('todo', 'in_progress', 'blocked')
              OR (t.status = 'done' AND t.completed_at >= ${pStart}))
          GROUP BY 1
        ),
        conv AS (
          SELECT c.assigned_user_id AS uid, count(*)::int AS unread_chats
          FROM conversations c
          WHERE c.organization_id = ${org} AND c.deleted_at IS NULL AND c.status = 'open'
            AND c.unread_count > 0 AND c.assigned_user_id IN (SELECT id FROM members)
          GROUP BY 1
        ),
        ld AS (
          SELECT l.assigned_user_id AS uid, count(*)::int AS open_leads
          FROM leads l
          WHERE l.organization_id = ${org} AND l.deleted_at IS NULL AND l.is_open = true
            AND l.assigned_user_id IN (SELECT id FROM members)
          GROUP BY 1
        )
        SELECT mb.id, mb.name, mb.role,
          COALESCE(msg.messages_today, 0) AS messages_today, msg.last_message_at,
          act.last_activity_at,
          COALESCE(calls.calls_today, 0) AS calls_today, COALESCE(calls.call_seconds, 0) AS call_seconds,
          COALESCE(tk.tasks_done, 0) AS tasks_done, COALESCE(tk.tasks_open, 0) AS tasks_open,
          COALESCE(tk.tasks_overdue, 0) AS tasks_overdue,
          COALESCE(conv.unread_chats, 0) AS unread_chats, COALESCE(ld.open_leads, 0) AS open_leads
        FROM members mb
        LEFT JOIN msg ON msg.uid = mb.id::text
        LEFT JOIN act ON act.uid = mb.id
        LEFT JOIN calls ON calls.uid = mb.id
        LEFT JOIN tk ON tk.uid = mb.id
        LEFT JOIN conv ON conv.uid = mb.id
        LEFT JOIN ld ON ld.uid = mb.id
        ORDER BY mb.name ASC
      `),
      includeOrgWide
        ? () =>
            this.rows(sql`
            SELECT id, name, phone_number, status, last_seen_at, last_connected_at, ai_mode
            FROM whatsapp_instances
            WHERE organization_id = ${org}
            ORDER BY is_default DESC, name ASC
            LIMIT 12
          `)
        : () => Promise.resolve([] as Row[]),
      // Recent lead events — the CRM's flight recorder.
      () =>
        this.rows(sql`
        SELECT a.id, a.type, left(a.description, 160) AS description, a.created_at, a.via,
          l.id AS lead_id, l.name AS lead_name, u.name AS actor
        FROM lead_activities a
        JOIN leads l ON l.id = a.lead_id AND l.deleted_at IS NULL
        LEFT JOIN users u ON u.id = a.performed_by_id
        WHERE a.organization_id = ${org}
          AND a.created_at >= now() - interval '2 days'
          ${leadScope}
        ORDER BY a.created_at DESC
        LIMIT 30
      `),
      () =>
        this.rows(sql`
        SELECT count(*) FILTER (WHERE e.created_at >= ${pStart})::int AS today,
          count(*) FILTER (WHERE e.status = 'needs_review')::int AS needs_review
        FROM lead_enquiries e
        JOIN leads l ON l.id = e.lead_id AND l.deleted_at IS NULL
        WHERE e.organization_id = ${org} ${leadScope}
      `),
      // Where leads come from: today and the last 7 days.
      () =>
        this.rows(sql`
        SELECT ${LEAD_SOURCE_SQL} AS source,
          count(*) FILTER (WHERE l.created_at >= ${dayStart})::int AS today,
          count(*)::int AS period
        FROM leads l
        WHERE l.organization_id = ${org} AND l.deleted_at IS NULL
          AND l.created_at >= ${pStart} ${leadScope}
        GROUP BY 1
        ORDER BY period DESC
      `),
      // What customers are asking for (30 days).
      () =>
        this.rows(sql`
        SELECT p.id, p.name, count(DISTINCT lp.lead_id)::int AS leads,
          count(DISTINCT lp.lead_id) FILTER (WHERE lp.created_at >= now() - interval '7 days')::int AS week
        FROM lead_products lp
        JOIN products p ON p.id = lp.product_id
        JOIN leads l ON l.id = lp.lead_id AND l.deleted_at IS NULL
        WHERE lp.organization_id = ${org}
          AND lp.created_at >= LEAST(${pStart}, now() - interval '30 days') ${leadScope}
        GROUP BY p.id, p.name
        ORDER BY leads DESC
        LIMIT 8
      `),
      includeOrgWide
        ? () =>
            this.rows(sql`
            SELECT
              (SELECT count(*)::int FROM broadcasts b
                 WHERE b.organization_id = ${org} AND b.status IN ('running', 'scheduled')) AS live,
              (SELECT count(*)::int FROM broadcasts b
                 WHERE b.organization_id = ${org} AND b.status = 'paused') AS paused,
              count(*) FILTER (WHERE r.status = 'sent' AND r.sent_at >= ${pStart})::int AS sent,
              count(*) FILTER (WHERE r.delivered_at >= ${pStart})::int AS delivered,
              count(*) FILTER (WHERE r.status = 'failed' AND r.updated_at >= ${pStart})::int AS failed,
              count(*) FILTER (WHERE r.status IN ('pending', 'sending'))::int AS queued
            FROM broadcast_recipients r
            WHERE r.organization_id = ${org}
              AND (r.status IN ('pending', 'sending') OR r.updated_at >= ${pStart})
          `)
        : () => Promise.resolve([] as Row[]),
      includeOrgWide
        ? () =>
            this.rows(sql`
            SELECT count(*)::int AS calls,
              COALESCE(sum(total_tokens), 0)::bigint AS tokens,
              COALESCE(sum(NULLIF(cost_estimate, '')::numeric), 0)::float AS cost,
              COALESCE(avg(latency_ms), 0)::int AS latency,
              count(*) FILTER (WHERE created_at >= now() - interval '1 hour')::int AS last_hour,
              (SELECT json_agg(x) FROM (
                SELECT operation_type AS op, count(*)::int AS n
                FROM ai_usage_logs
                WHERE organization_id = ${org} AND created_at >= ${pStart}
                GROUP BY 1 ORDER BY 2 DESC LIMIT 5
              ) x) AS ops
            FROM ai_usage_logs
            WHERE organization_id = ${org} AND created_at >= ${pStart}
          `)
        : () => Promise.resolve([] as Row[]),
      () =>
        this.rows(sql`
        SELECT COALESCE(NULLIF(c.escalation_category, ''), 'other') AS category, count(*)::int AS count
        FROM conversations c
        WHERE c.organization_id = ${org} AND c.deleted_at IS NULL
          AND c.status = 'open' AND c.escalated_at >= now() - interval '7 days'
          ${convScope}
        GROUP BY 1
        ORDER BY 2 DESC
        LIMIT 6
      `),
      // History for the live stream, so it isn't empty after a reload.
      () =>
        this.rows(sql`
        (
          SELECT 'msg-' || m.id AS id, 'message'::text AS kind, ${SENDER_KIND} AS sub,
            m.created_at AS at, left(m.content, 160)::text AS detail,
            COALESCE(l.name, cu.name, c.customer_phone)::text AS who,
            u.name::text AS actor, m.conversation_id::text AS conversation_id, NULL::text AS lead_id
          FROM messages m
          JOIN conversations c ON c.id = m.conversation_id AND c.deleted_at IS NULL
          LEFT JOIN leads l ON l.id = c.active_lead_id
          LEFT JOIN customers cu ON cu.id = c.customer_id
          LEFT JOIN users u ON u.id::text = m.metadata->>'sentBy'
          WHERE m.organization_id = ${org} AND m.deleted_at IS NULL
            AND COALESCE(m.is_internal, false) = false
            AND m.sender_type IN ('customer', 'user', 'ai')
            AND m.created_at >= now() - interval '24 hours'
            ${convScope}
          ORDER BY m.created_at DESC
          LIMIT 60
        )
        UNION ALL
        (
          SELECT 'lead-' || l.id, 'lead', COALESCE(l.source, ''), l.created_at,
            COALESCE(l.phone, ''), l.name, NULL, NULL, l.id::text
          FROM leads l
          WHERE l.organization_id = ${org} AND l.deleted_at IS NULL
            AND l.created_at >= now() - interval '24 hours' ${leadScope}
          ORDER BY l.created_at DESC
          LIMIT 20
        )
        UNION ALL
        (
          SELECT 'esc-' || c.id, 'alert', COALESCE(c.escalation_category, ''), c.escalated_at,
            COALESCE(c.escalation_reason, ''), COALESCE(l.name, c.customer_phone), NULL,
            c.id::text, NULL
          FROM conversations c
          LEFT JOIN leads l ON l.id = c.active_lead_id
          WHERE c.organization_id = ${org} AND c.deleted_at IS NULL
            AND c.escalated_at >= now() - interval '24 hours' ${convScope}
          ORDER BY c.escalated_at DESC
          LIMIT 20
        )
      `),
    ]);

    const p = pulse[0] || {};
    const p0 = pulse[0] || {};
    const flowBuckets =
      period === 'day'
        ? Array.from({ length: 24 }, (_, i) => i)
        : period === 'month'
          ? Array.from({ length: num(p0.dim) || 31 }, (_, i) => i + 1)
          : Array.from({ length: 12 }, (_, i) => i + 1);
    const flow = {
      unit: FLOW_FIELD[period] as 'hour' | 'day' | 'month',
      current: num(p0.cur),
      buckets: flowBuckets.map((index) => {
        const r = hourly.find((h) => num(h.bucket) === index);
        return {
          index,
          inbound: num(r?.inbound),
          human: num(r?.human),
          ai: num(r?.ai),
        };
      }),
    };
    const grid = Array.from({ length: 7 }, (_, d) =>
      Array.from({ length: 24 }, (_, h) => {
        const r = heatmap.find(
          (x) => num(x.dow) === d + 1 && num(x.hour) === h,
        );
        return num(r?.count);
      }),
    );
    const ib = inbox[0] || {};
    const tk = tasks[0] || {};
    const fu = followups[0] || {};
    const enq = enquiries[0] || {};
    const bc = broadcasts[0] || {};
    const ai = aiEngine[0] || {};
    const iso = (v: unknown) =>
      v ? new Date(v as string).toISOString() : null;

    return {
      generatedAt: new Date().toISOString(),
      timezone: tz,
      pulse: {
        inbound: num(p.inbound),
        humanOut: num(p.human_out),
        aiOut: num(p.ai_out),
        activeChats: num(p.active_chats),
        newLeads: num(p.new_leads),
        calls: num(p.calls),
        callSeconds: num(p.call_seconds),
        wonToday: num(p.won_today),
        enquiriesToday: num(enq.today),
        yesterday: {
          inbound: num(p.y_inbound),
          humanOut: num(p.y_human_out),
          aiOut: num(p.y_ai_out),
          activeChats: num(p.y_active_chats),
          newLeads: num(p.y_new_leads),
          calls: num(p.y_calls),
        },
      },
      period,
      flow,
      heatmap: grid,
      pipeline: pipeline.map((s) => ({
        id: s.id as string,
        name: s.name as string,
        color: (s.color as string) || null,
        kind: s.kind as string,
        count: num(s.count),
        value: num(s.value),
        movedToday: num(s.moved_today),
      })),
      inbox: {
        open: num(ib.open),
        unassigned: num(ib.unassigned),
        aiActive: num(ib.ai_active),
        aiPaused: num(ib.ai_paused),
        escalated: num(ib.escalated),
        unreadChats: num(ib.unread_chats),
        awaiting: num(ib.awaiting),
        oldestWaitMinutes: num(ib.oldest_wait_min),
      },
      tasks: {
        open: num(tk.open),
        overdue: num(tk.overdue),
        dueToday: num(tk.due_today),
        doneToday: num(tk.done_today),
      },
      followups: {
        dueToday: num(fu.due_today),
        overdue: num(fu.overdue),
        sentToday: num(fu.sent_today),
        respondedToday: num(fu.responded_today),
      },
      enquiries: { today: num(enq.today), needsReview: num(enq.needs_review) },
      sources: sources.map((r) => ({
        source: r.source as string,
        today: num(r.today),
        period: num(r.period),
      })),
      demand: demand.map((r) => ({
        productId: r.id as string,
        name: r.name as string,
        leads: num(r.leads),
        week: num(r.week),
      })),
      broadcasts: includeOrgWide
        ? {
            live: num(bc.live),
            paused: num(bc.paused),
            sent: num(bc.sent),
            delivered: num(bc.delivered),
            failed: num(bc.failed),
            queued: num(bc.queued),
          }
        : null,
      ai: includeOrgWide
        ? {
            calls: num(ai.calls),
            tokens: num(ai.tokens),
            cost: num(ai.cost),
            latencyMs: num(ai.latency),
            lastHour: num(ai.last_hour),
            ops: ((ai.ops as Row[] | null) || []).map((o) => ({
              op: String(o.op),
              count: num(o.n),
            })),
          }
        : null,
      recentEvents: recentEvents
        .map((e) => ({
          id: e.id as string,
          kind: e.kind as 'message' | 'lead' | 'alert',
          sub: (e.sub as string) || '',
          at: iso(e.at),
          who: (e.who as string) || null,
          actor: (e.actor as string) || null,
          detail: (e.detail as string) || '',
          conversationId: (e.conversation_id as string) || null,
          leadId: (e.lead_id as string) || null,
        }))
        .sort((a, b) => (b.at || '').localeCompare(a.at || ''))
        .slice(0, 100),
      escalationReasons: escalationReasons.map((r) => ({
        category: r.category as string,
        count: num(r.count),
      })),
      agents: agents.map((a) => {
        const last = [a.last_message_at, a.last_activity_at]
          .filter(Boolean)
          .map((v) => new Date(v as string).getTime());
        return {
          userId: a.id as string,
          name: a.name as string,
          role: a.role as string,
          messagesToday: num(a.messages_today),
          callsToday: num(a.calls_today),
          callSeconds: num(a.call_seconds),
          tasksDone: num(a.tasks_done),
          tasksOpen: num(a.tasks_open),
          tasksOverdue: num(a.tasks_overdue),
          unreadChats: num(a.unread_chats),
          openLeads: num(a.open_leads),
          lastActiveAt: last.length
            ? new Date(Math.max(...last)).toISOString()
            : null,
        };
      }),
      lines: lines.map((l) => ({
        id: l.id as string,
        name: l.name as string,
        phoneNumber: (l.phone_number as string) || null,
        status: l.status as string,
        lastSeenAt: iso(l.last_seen_at || l.last_connected_at),
        aiMode: l.ai_mode as string,
      })),
      activity: activity.map((a) => ({
        id: a.id as string,
        type: a.type as string,
        description: a.description as string,
        at: iso(a.created_at),
        leadId: a.lead_id as string,
        leadName: a.lead_name as string,
        actor:
          (a.actor as string) || (a.via ? String(a.via).toUpperCase() : null),
      })),
    };
  }
}
