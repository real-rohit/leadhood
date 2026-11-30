import { ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { assistantMessages } from '../../core/database/schema/index.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { addDaysToKey, loadOrgTimezone, sqlTzLiteral, zonedDateKey, zonedKeyStart } from '../../shared/utils/org-timezone.util.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { tr } from '../task-engine/i18n/translate.js';
import { coachingBlock, lastFullWeek, weekRange, type CoachingBlock, type CoachingStats } from './assistant-coaching.util.js';
import { AssistantContextService } from './assistant-context.service.js';
import { canDirect } from './assistant-directives.service.js';
import { memberWorkdayFlags, type WorkdayViewer } from './assistant-workday.ports.js';

const CACHE_TTL = 8 * 24 * 3600;
const cacheKey = (orgId: string, userId: string, week: string) => `assistant:coaching:${orgId}:${userId}:${week}`;
const deliveredKey = (orgId: string, userId: string, week: string) => `assistant:coaching:sent:${orgId}:${userId}:${week}`;

export type CoachingDigest = { week: string; block: CoachingBlock | null; enabled: boolean; note?: string };

/**
 * Weekly coaching (owner decision): rule-made from the member's own calls, replies and follow-ups,
 * private to the member — the endpoint and MCP only ever return the caller's own week — with an
 * explicit "Share with my manager". Delivered into the thread on Monday morning when the member's
 * `aiAgentCoaching` switch is on (default off). Zero LLM.
 */
@Injectable()
export class AssistantCoachingService {
  private readonly logger = new Logger(AssistantCoachingService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    private readonly context: AssistantContextService,
    private readonly notifications: NotificationsService,
  ) {}

  private get db() {
    return this.database.db;
  }

  /** The caller's own digest for `week` (default: the last full week). */
  async digest(viewer: WorkdayViewer, week?: string): Promise<CoachingDigest> {
    const org = viewer.organizationId;
    const tz = await loadOrgTimezone(this.db, org);
    const wk = week || lastFullWeek(zonedDateKey(new Date(), tz));
    const [lang, enabled] = await Promise.all([this.context.languageOf(org, viewer.userId), this.enabledFor(org, viewer.userId)]);
    const cached = await this.redis.get(cacheKey(org, viewer.userId, wk)).catch(() => null);
    let block: CoachingBlock | null = null;
    if (cached) {
      try {
        block = (JSON.parse(cached) as { block: CoachingBlock | null }).block;
      } catch {
        block = null;
      }
    } else {
      block = coachingBlock(wk, await this.stats(org, viewer.userId, wk, tz), lang);
      await this.redis.set(cacheKey(org, viewer.userId, wk), JSON.stringify({ block }), CACHE_TTL).catch(() => undefined);
    }
    return {
      week: wk,
      block,
      enabled,
      ...(block ? {} : { note: tr(lang, 'assistant.coaching.empty') }),
      ...(enabled ? {} : { note: tr(lang, 'assistant.coaching.off') }),
    };
  }

  /** Monday morning: this week's digest into the thread of each member who switched coaching on (once per week). */
  async deliverWeekly(orgId: string, day: string): Promise<number> {
    const week = lastFullWeek(day);
    const flags = await this.flags(orgId);
    let sent = 0;
    for (const m of (await this.context.members(orgId)).filter((x) => x.aiAgent && !x.blocked)) {
      if (!flags.get(m.userId)?.coaching) continue;
      const once = await this.redis.setIfNotExists(deliveredKey(orgId, m.userId, week), '1', CACHE_TTL).catch(() => false);
      if (!once) continue;
      try {
        const d = await this.digest({ organizationId: orgId, userId: m.userId, role: m.role }, week);
        if (!d.block) continue;
        const lang = await this.context.languageOf(orgId, m.userId);
        await this.db.insert(assistantMessages).values({
          organizationId: orgId,
          userId: m.userId,
          role: 'assistant',
          text: tr(lang, 'assistant.coaching.privateNote'),
          blocks: [d.block],
          llm: null,
        });
        sent += 1;
      } catch (err) {
        this.logger.warn(`Coaching digest for ${m.userId} failed: ${String(err)}`);
      }
    }
    return sent;
  }

  /** One line for the Morning Edition coach section (the tip, else the first line); null when off / nothing. */
  async editionLine(viewer: WorkdayViewer): Promise<string | null> {
    if (!(await this.enabledFor(viewer.organizationId, viewer.userId))) return null;
    const d = await this.digest(viewer).catch(() => null);
    const lines = d?.block?.lines || [];
    return lines.length ? lines[lines.length - 1] : null;
  }

  /**
   * Opt-in share: the member sends one week to their manager (reports-to), else to the owner /
   * admins. Only the member can share their own week; nothing is shared without this tap.
   */
  async share(viewer: WorkdayViewer, week?: string): Promise<{ sharedWith: number; week: string }> {
    const d = await this.digest(viewer, week);
    if (!d.block) {
      const lang = await this.context.languageOf(viewer.organizationId, viewer.userId);
      throw new ForbiddenException(tr(lang, 'assistant.coaching.empty'));
    }
    const members = await this.context.members(viewer.organizationId);
    const me = members.find((m) => m.userId === viewer.userId);
    const manager = me?.reportsToUserId ? members.find((m) => m.userId === me.reportsToUserId && !m.blocked) : null;
    const to = (manager ? [manager] : members.filter((m) => canDirect(m.role) && !m.blocked)).filter((m) => m.userId !== viewer.userId);
    for (const m of to) {
      const lang = await this.context.languageOf(viewer.organizationId, m.userId);
      await this.notifications
        .createNotification(
          viewer.organizationId,
          m.userId,
          tr(lang, 'assistant.coaching.sharedTitle', { name: me?.name || '' }),
          d.block.lines.join(' · ').slice(0, 400),
          'workflow_alert',
          { event: 'assistant_coaching_shared', userId: viewer.userId, week: d.week },
        )
        .catch(() => undefined);
    }
    return { sharedWith: to.length, week: d.week };
  }

  private async enabledFor(orgId: string, userId: string): Promise<boolean> {
    const rows = (await this.db.execute(sql`
      SELECT settings->'app' AS app FROM organization_memberships
      WHERE organization_id = ${orgId} AND user_id = ${userId} LIMIT 1
    `)) as unknown as Array<{ app: unknown }>;
    return memberWorkdayFlags(rows[0]?.app).coaching;
  }

  private async flags(orgId: string) {
    const rows = (await this.db.execute(sql`
      SELECT user_id, settings->'app' AS app FROM organization_memberships
      WHERE organization_id = ${orgId} AND blocked_at IS NULL
    `)) as unknown as Array<{ user_id: string; app: unknown }>;
    return new Map(rows.map((r) => [String(r.user_id), memberWorkdayFlags(r.app)]));
  }

  /** The member's own numbers for the week (SQL only). */
  async stats(orgId: string, userId: string, week: string, tz: string): Promise<CoachingStats> {
    const r = weekRange(week);
    const start = zonedKeyStart(r.startDay, tz).toISOString();
    const end = zonedKeyStart(r.endDay, tz).toISOString();
    const prev = zonedKeyStart(r.prevStartDay, tz).toISOString();
    const hourStart = zonedKeyStart(addDaysToKey(r.endDay, -28), tz).toISOString();
    const [row] = (await this.db.execute(sql`
      SELECT
        (SELECT count(*)::int FROM agent_phone_call_events e WHERE e.organization_id = ${orgId} AND e.user_id = ${userId}
          AND COALESCE(e.direction, '') NOT IN ('incoming', 'in')
          AND e.called_at >= ${start}::timestamptz AND e.called_at < ${end}::timestamptz) AS calls,
        (SELECT count(*)::int FROM agent_phone_call_events e WHERE e.organization_id = ${orgId} AND e.user_id = ${userId}
          AND COALESCE(e.direction, '') NOT IN ('incoming', 'in')
          AND e.called_at >= ${prev}::timestamptz AND e.called_at < ${start}::timestamptz) AS calls_prev,
        (SELECT count(*)::int FROM agent_phone_call_events e WHERE e.organization_id = ${orgId} AND e.user_id = ${userId}
          AND COALESCE(e.direction, '') NOT IN ('incoming', 'in') AND COALESCE(e.duration_seconds, 0) >= 20
          AND e.called_at >= ${start}::timestamptz AND e.called_at < ${end}::timestamptz) AS connected,
        (SELECT count(*)::int FROM lead_followups f WHERE f.organization_id = ${orgId} AND f.assigned_to_id = ${userId}
          AND f.status <> 'cancelled' AND f.due_at >= ${start}::timestamptz AND f.due_at < ${end}::timestamptz) AS fu_due,
        (SELECT count(*)::int FROM lead_followups f WHERE f.organization_id = ${orgId} AND f.assigned_to_id = ${userId}
          AND f.status = 'completed' AND f.completed_at <= f.due_at + interval '2 hours'
          AND f.due_at >= ${start}::timestamptz AND f.due_at < ${end}::timestamptz) AS fu_on_time
    `)) as unknown as Array<Record<string, number>>;
    const [reply] = (await this.db.execute(sql`
      SELECT avg(EXTRACT(EPOCH FROM (r.created_at - m.created_at)) / 60)::float AS avg_min, count(*)::int AS n
      FROM messages m
      JOIN conversations c ON c.id = m.conversation_id AND c.assigned_user_id = ${userId}
      JOIN LATERAL (
        SELECT m2.created_at, m2.metadata->>'sentBy' AS sent_by FROM messages m2
        WHERE m2.conversation_id = m.conversation_id AND m2.created_at > m.created_at
          AND m2.sender_type <> 'customer' AND m2.deleted_at IS NULL AND COALESCE(m2.is_internal, false) = false
        ORDER BY m2.created_at ASC LIMIT 1
      ) r ON true
      WHERE m.organization_id = ${orgId} AND m.sender_type = 'customer' AND m.deleted_at IS NULL
        AND m.created_at >= ${start}::timestamptz AND m.created_at < ${end}::timestamptz
        AND r.sent_by = ${userId} AND r.created_at < m.created_at + interval '24 hours'
        AND NOT EXISTS (
          SELECT 1 FROM messages p WHERE p.conversation_id = m.conversation_id AND p.sender_type = 'customer'
            AND p.deleted_at IS NULL AND p.created_at < m.created_at AND p.created_at > m.created_at - interval '30 minutes'
        )
    `)) as unknown as Array<{ avg_min: number | null; n: number }>;
    const [best] = (await this.db.execute(sql`
      SELECT EXTRACT(HOUR FROM (e.called_at AT TIME ZONE ${sqlTzLiteral(tz)}))::int AS h, count(*)::int AS n,
             count(*) FILTER (WHERE COALESCE(e.duration_seconds, 0) >= 20)::int AS c
      FROM agent_phone_call_events e
      WHERE e.organization_id = ${orgId} AND e.user_id = ${userId}
        AND COALESCE(e.direction, '') NOT IN ('incoming', 'in')
        AND e.called_at >= ${hourStart}::timestamptz AND e.called_at < ${end}::timestamptz
      GROUP BY 1 HAVING count(*) >= 3
      ORDER BY (count(*) FILTER (WHERE COALESCE(e.duration_seconds, 0) >= 20))::float / count(*) DESC, count(*) DESC
      LIMIT 1
    `)) as unknown as Array<{ h: number; n: number; c: number }>;
    const n = (k: string) => Number(row?.[k] || 0);
    return {
      calls: n('calls'),
      callsPrev: n('calls_prev'),
      connected: n('connected'),
      avgFirstReplyMin: reply && Number(reply.n) > 0 && reply.avg_min !== null ? Number(reply.avg_min) : null,
      replies: Number(reply?.n || 0),
      followupsDue: n('fu_due'),
      followupsOnTime: n('fu_on_time'),
      bestHour: best && Number(best.c) > 0 ? Number(best.h) : null,
    };
  }
}
