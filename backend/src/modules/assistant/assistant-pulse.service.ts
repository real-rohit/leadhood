import { Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { loadOrgTimezone } from '../../shared/utils/org-timezone.util.js';
import { tr, type MessageKey } from '../task-engine/i18n/translate.js';
import { AssistantContextService } from './assistant-context.service.js';
import { canDirect } from './assistant-directives.service.js';
import type { AssistantLanguage, Pulse } from './assistant.types.js';

const CACHE_SECONDS = 600;

type Counts = { today: number; week: number };
type Metric = { key: string; labelKey: MessageKey; today: number; avg7: number };

/** Plain rules: "New leads up 40%" when today is clearly off the 7-day average. */
export function pulseInsights(
  metrics: Metric[],
  lang: AssistantLanguage,
  minBase = 3,
): string[] {
  const out: string[] = [];
  for (const m of metrics) {
    if (m.key === 'escalations') continue;
    if (m.avg7 < minBase && m.today < minBase) continue;
    if (m.avg7 <= 0) continue;
    const pct = Math.round(((m.today - m.avg7) / m.avg7) * 100);
    if (Math.abs(pct) < 30) continue;
    out.push(
      tr(lang, pct > 0 ? 'assistant.pulseUp' : 'assistant.pulseDown', {
        metric: tr(lang, m.labelKey),
        pct: Math.abs(pct),
      }),
    );
  }
  return out;
}

/**
 * Business pulse for the AI Agent (CONTRACT §8). Rules only, cached 10 min.
 * Owner/admin: the whole org + who is behind. Others: their own numbers vs their own
 * 7-day average and the team average (no colleague names).
 */
@Injectable()
export class AssistantPulseService {
  private readonly logger = new Logger(AssistantPulseService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    private readonly context: AssistantContextService,
  ) {}

  async pulse(
    orgId: string,
    viewer: { userId: string; role: string },
    lang: AssistantLanguage,
    hotReplyMinutes = 15,
  ): Promise<Pulse> {
    const org = canDirect(viewer.role);
    const key = `assistant:pulse:${orgId}:${org ? 'org' : viewer.userId}:${lang}`;
    const cached = await this.redis.get(key).catch(() => null);
    if (cached) {
      try {
        return JSON.parse(cached) as Pulse;
      } catch {
        /* rebuild */
      }
    }
    const pulse = org
      ? await this.orgPulse(orgId, lang, hotReplyMinutes)
      : await this.memberPulse(orgId, viewer.userId, lang);
    await this.redis.set(key, JSON.stringify(pulse), CACHE_SECONDS).catch(() => undefined);
    return pulse;
  }

  private async counts(orgId: string, userId: string | null): Promise<Record<string, Counts>> {
    const tz = await loadOrgTimezone(this.database.db, orgId);
    const mine = (col: string) => (userId ? sql`AND ${sql.raw(col)} = ${userId}` : sql``);
    // Past days count only up to this time of day, so "today so far" is
    // compared with what those days had done by the same hour.
    const byNow = (col: string) =>
      sql`AND (${sql.raw(col)} AT TIME ZONE ${tz})::time <= (now() AT TIME ZONE ${tz})::time`;
    const rows = (await this.database.db.execute(sql`
      WITH b AS (SELECT (date_trunc('day', now() AT TIME ZONE ${tz}) AT TIME ZONE ${tz}) AS t0)
      SELECT
        (SELECT count(*) FROM leads l, b WHERE l.organization_id = ${orgId} AND l.deleted_at IS NULL
           AND l.created_at >= b.t0 ${mine('l.assigned_user_id')})::int AS leads_today,
        (SELECT count(*) FROM leads l, b WHERE l.organization_id = ${orgId} AND l.deleted_at IS NULL
           AND l.created_at >= b.t0 - interval '7 days' AND l.created_at < b.t0 ${byNow('l.created_at')} ${mine('l.assigned_user_id')})::int AS leads_week,
        (SELECT count(*) FROM messages m JOIN conversations c ON c.id = m.conversation_id, b
           WHERE m.organization_id = ${orgId} AND m.sender_type = 'customer' AND m.deleted_at IS NULL
           AND m.created_at >= b.t0 ${mine('c.assigned_user_id')})::int AS replies_today,
        (SELECT count(*) FROM messages m JOIN conversations c ON c.id = m.conversation_id, b
           WHERE m.organization_id = ${orgId} AND m.sender_type = 'customer' AND m.deleted_at IS NULL
           AND m.created_at >= b.t0 - interval '7 days' AND m.created_at < b.t0 ${byNow('m.created_at')} ${mine('c.assigned_user_id')})::int AS replies_week,
        (SELECT count(*) FROM agent_phone_call_events e, b WHERE e.organization_id = ${orgId}
           AND e.called_at >= b.t0 ${mine('e.user_id')})::int AS calls_today,
        (SELECT count(*) FROM agent_phone_call_events e, b WHERE e.organization_id = ${orgId}
           AND e.called_at >= b.t0 - interval '7 days' AND e.called_at < b.t0 ${byNow('e.called_at')} ${mine('e.user_id')})::int AS calls_week,
        (SELECT count(*) FROM lead_activities a JOIN lead_stages s
             ON s.id::text = COALESCE(a.metadata->>'toStageId', a.metadata->>'stageId') AND s.kind = 'won'
           JOIN leads l ON l.id = a.lead_id, b
           WHERE a.organization_id = ${orgId} AND a.type = 'stage_change'
           AND a.created_at >= b.t0 ${mine('l.assigned_user_id')})::int AS won_today,
        (SELECT count(*) FROM lead_activities a JOIN lead_stages s
             ON s.id::text = COALESCE(a.metadata->>'toStageId', a.metadata->>'stageId') AND s.kind = 'won'
           JOIN leads l ON l.id = a.lead_id, b
           WHERE a.organization_id = ${orgId} AND a.type = 'stage_change'
           AND a.created_at >= b.t0 - interval '7 days' AND a.created_at < b.t0 ${byNow('a.created_at')} ${mine('l.assigned_user_id')})::int AS won_week,
        (SELECT count(*) FROM tasks t, b WHERE t.organization_id = ${orgId} AND t.deleted_at IS NULL
           AND t.status = 'done' AND t.completed_at >= b.t0 ${mine('t.assigned_to_id')})::int AS done_today,
        (SELECT count(*) FROM tasks t, b WHERE t.organization_id = ${orgId} AND t.deleted_at IS NULL
           AND t.status = 'done' AND t.completed_at >= b.t0 - interval '7 days' AND t.completed_at < b.t0
           ${byNow('t.completed_at')} ${mine('t.assigned_to_id')})::int AS done_week,
        (SELECT count(*) FROM tasks t WHERE t.organization_id = ${orgId} AND t.deleted_at IS NULL
           AND t.status IN ('todo','in_progress') AND t.escalation_category IS NOT NULL
           ${mine('t.assigned_to_id')})::int AS escalations_open
    `)) as unknown as Array<Record<string, number>>;
    const r = rows[0] || {};
    const n = (k: string) => Number(r[k] || 0);
    return {
      leads: { today: n('leads_today'), week: n('leads_week') },
      replies: { today: n('replies_today'), week: n('replies_week') },
      calls: { today: n('calls_today'), week: n('calls_week') },
      won: { today: n('won_today'), week: n('won_week') },
      tasksDone: { today: n('done_today'), week: n('done_week') },
      escalations: { today: n('escalations_open'), week: n('escalations_open') * 7 },
    };
  }

  private metrics(c: Record<string, Counts>): Metric[] {
    const m = (key: string, labelKey: MessageKey): Metric => ({
      key,
      labelKey,
      today: c[key]?.today ?? 0,
      avg7: Math.round(((c[key]?.week ?? 0) / 7) * 10) / 10,
    });
    return [
      m('leads', 'assistant.metricNewLeads'),
      m('replies', 'assistant.metricReplies'),
      m('calls', 'assistant.metricCalls'),
      m('won', 'assistant.metricWon'),
      m('tasksDone', 'assistant.metricTasksDone'),
      m('escalations', 'assistant.metricEscalations'),
    ];
  }

  private async orgPulse(orgId: string, lang: AssistantLanguage, hotReplyMinutes: number): Promise<Pulse> {
    const [c, members, overdueRows, waiting] = await Promise.all([
      this.counts(orgId, null),
      this.context.members(orgId),
      this.database.db.execute(sql`
        SELECT assigned_to_id AS user_id, count(*)::int AS n FROM tasks
        WHERE organization_id = ${orgId} AND deleted_at IS NULL AND status IN ('todo','in_progress')
          AND due_at < now() AND assigned_to_id IS NOT NULL
        GROUP BY assigned_to_id`) as unknown as Promise<Array<{ user_id: string; n: number }>>,
      this.context.waitingReplies(orgId, null, hotReplyMinutes, 500),
    ]);
    const metrics = this.metrics(c);
    const overdue = new Map(overdueRows.map((r) => [String(r.user_id), Number(r.n)]));
    const hot = new Map<string, number>();
    let unattended = 0;
    for (const w of waiting) {
      if (!w.assignedUserId) unattended++;
      else hot.set(w.assignedUserId, (hot.get(w.assignedUserId) || 0) + 1);
    }
    const behind = members
      .filter((m) => !m.blocked)
      .map((m) => ({
        userId: m.userId,
        name: m.name,
        overdue: overdue.get(m.userId) || 0,
        hotWaiting: hot.get(m.userId) || 0,
      }))
      .filter((b) => b.overdue >= 3 || b.hotWaiting >= 2)
      .sort((a, b) => b.hotWaiting * 3 + b.overdue - (a.hotWaiting * 3 + a.overdue))
      .slice(0, 8);

    const insights = pulseInsights(metrics, lang);
    const topHot = [...behind].sort((a, b) => b.hotWaiting - a.hotWaiting)[0];
    if (topHot?.hotWaiting) {
      insights.push(tr(lang, 'assistant.pulseHotWaiting', { name: topHot.name, n: topHot.hotWaiting }));
    }
    const topOverdue = [...behind].sort((a, b) => b.overdue - a.overdue)[0];
    if (topOverdue?.overdue && topOverdue.userId !== topHot?.userId) {
      insights.push(tr(lang, 'assistant.pulseOverdue', { name: topOverdue.name, n: topOverdue.overdue }));
    }
    if (unattended > 0) insights.push(tr(lang, 'assistant.pulseUnattended', { n: unattended }));
    if (!insights.length) insights.push(tr(lang, 'assistant.pulseAllGood'));

    return {
      asOf: new Date().toISOString(),
      headline: tr(lang, 'assistant.pulseHeadline', {
        leads: c.leads.today,
        replies: c.replies.today,
        calls: c.calls.today,
      }),
      metrics: metrics.map((m) => ({ key: m.key, label: tr(lang, m.labelKey), today: m.today, avg7: m.avg7 })),
      insights: insights.slice(0, 4),
      behind,
    };
  }

  private async memberPulse(orgId: string, userId: string, lang: AssistantLanguage): Promise<Pulse> {
    const tz = await loadOrgTimezone(this.database.db, orgId);
    const [c, team, streakRows] = await Promise.all([
      this.counts(orgId, userId),
      this.database.db.execute(sql`
        WITH b AS (SELECT (date_trunc('day', now() AT TIME ZONE ${tz}) AT TIME ZONE ${tz}) AS t0)
        SELECT count(*)::int AS calls, count(DISTINCT e.user_id)::int AS people
        FROM agent_phone_call_events e, b
        WHERE e.organization_id = ${orgId} AND e.called_at >= b.t0`) as unknown as Promise<Array<{ calls: number; people: number }>>,
      this.database.db.execute(sql`
        SELECT to_char(due_at AT TIME ZONE ${tz}, 'YYYY-MM-DD') AS day,
               count(*) FILTER (WHERE status = 'done' AND completed_at <= due_at + interval '2 hours')::int AS ok,
               count(*) FILTER (WHERE NOT (status = 'done' AND completed_at <= due_at + interval '2 hours'))::int AS missed
        FROM tasks
        WHERE organization_id = ${orgId} AND assigned_to_id = ${userId} AND deleted_at IS NULL
          AND due_at >= now() - interval '30 days' AND due_at < date_trunc('day', now() AT TIME ZONE ${tz}) AT TIME ZONE ${tz}
          AND status NOT IN ('skipped','on_hold')
        GROUP BY 1 ORDER BY 1 DESC`) as unknown as Promise<Array<{ day: string; ok: number; missed: number }>>,
    ]);
    const metrics = this.metrics(c).filter((m) => m.key !== 'escalations' || m.today > 0);
    const insights = pulseInsights(metrics, lang, 2);
    const t = team[0];
    const teamAvg = t && t.people > 0 ? Math.round((Number(t.calls) / Number(t.people)) * 10) / 10 : 0;
    if (t && Number(t.people) > 1) {
      insights.push(tr(lang, 'assistant.pulseVsTeam', { mine: c.calls.today, team: teamAvg }));
    }
    let streak = 0;
    for (const d of streakRows) {
      if (Number(d.missed) > 0) break;
      if (Number(d.ok) > 0) streak++;
    }
    if (streak >= 2) insights.push(tr(lang, 'assistant.pulseStreak', { n: streak }));
    if (!insights.length) insights.push(tr(lang, 'assistant.pulseAllGood'));
    return {
      asOf: new Date().toISOString(),
      headline: tr(lang, 'assistant.pulseHeadline', {
        leads: c.leads.today,
        replies: c.replies.today,
        calls: c.calls.today,
      }),
      metrics: metrics.map((m) => ({ key: m.key, label: tr(lang, m.labelKey), today: m.today, avg7: m.avg7 })),
      insights: insights.slice(0, 4),
      behind: [],
    };
  }
}
