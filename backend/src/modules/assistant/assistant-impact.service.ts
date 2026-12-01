import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { loadOrgTimezone, zonedDateKey } from '../../shared/utils/org-timezone.util.js';
import { resolveAudienceUserIds } from './assistant-audience.util.js';
import { AssistantContextService } from './assistant-context.service.js';
import type { AgentImpact, ImpactDirectives, ImpactMember, ImpactRange } from './assistant-impact.types.js';
import {
  addCost,
  addCount,
  beforeAfterWindows,
  median,
  money,
  perDay,
  roundCosts,
  chatTools,
  summarizeActions,
  type ChatRowDigest,
} from './assistant-impact.util.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const READ_DAYS_TTL = 60 * 24 * 60 * 60;
const readDaysKey = (orgId: string, userId: string) => `assistant:readdays:${orgId}:${userId}`;

type Rows<T> = T[];

/**
 * Owner / admin view: is the AI Agent worth it? Use, cost, instructions, work done through
 * the agent, and calls / tasks per day before vs after each member's switch-on.
 * Web /dashboard/agent/impact and MCP get_agent_impact.
 */
@Injectable()
export class AssistantImpactService {
  constructor(
    private readonly database: DatabaseService,
    private readonly context: AssistantContextService,
    private readonly redis: RedisService,
  ) {}

  private get db() {
    return this.database.db;
  }

  private async rows<T>(query: ReturnType<typeof sql>): Promise<Rows<T>> {
    return (await this.db.execute(query)) as unknown as Rows<T>;
  }

  /** The member opened their agent thread today (Morning Edition "opened"). Never throws. */
  async markRead(orgId: string, userId: string): Promise<void> {
    try {
      const tz = await loadOrgTimezone(this.db, orgId);
      const key = readDaysKey(orgId, userId);
      const client = this.redis.getClient();
      await client.sadd(key, zonedDateKey(new Date(), tz));
      await client.expire(key, READ_DAYS_TTL);
    } catch {
      // a read marker must never break the thread
    }
  }

  private async readDays(orgId: string, userId: string): Promise<Set<string>> {
    try {
      return new Set(await this.redis.getClient().smembers(readDaysKey(orgId, userId)));
    } catch {
      return new Set();
    }
  }

  /** Cached 10 min per org + range: the page is a report, not live data (prod DB has 2 CPUs). */
  async impact(orgId: string, days: ImpactRange): Promise<AgentImpact> {
    const key = `assistant:impact:${orgId}:${days}`;
    const cached = await this.redis.get(key).catch(() => null);
    if (cached) {
      try {
        return JSON.parse(cached) as AgentImpact;
      } catch {
        /* rebuild */
      }
    }
    const fresh = await this.build(orgId, days);
    await this.redis.set(key, JSON.stringify(fresh), 600).catch(() => undefined);
    return fresh;
  }

  private async build(orgId: string, days: ImpactRange): Promise<AgentImpact> {
    const now = new Date();
    const from = new Date(now.getTime() - days * DAY_MS);
    const fromIso = from.toISOString();
    const tz = await loadOrgTimezone(this.db, orgId);
    const fromDay = zonedDateKey(from, tz);

    const [members, teams, firsts, joined, turns, editions, costs, directives, reads, tagged, chat] = await Promise.all([
      this.context.members(orgId),
      this.context.teams(orgId),
      this.rows<{ user_id: string; first_at: string }>(sql`
        SELECT user_id, min(created_at) AS first_at FROM assistant_messages
        WHERE organization_id = ${orgId} GROUP BY user_id`),
      this.rows<{ user_id: string; created_at: string }>(sql`
        SELECT user_id, created_at FROM organization_memberships WHERE organization_id = ${orgId}`),
      // Chat turns = what the member typed / said; the agent's own "[Confirmed and done…]" nudges are not turns.
      this.rows<{ user_id: string; turns: number; days: string[] }>(sql`
        SELECT user_id, count(*)::int AS turns,
          array_agg(DISTINCT to_char(created_at AT TIME ZONE ${tz}, 'YYYY-MM-DD')) AS days
        FROM assistant_messages
        WHERE organization_id = ${orgId} AND role = 'user' AND created_at >= ${fromIso}::timestamptz
          AND NOT (text = '' AND COALESCE(llm -> 0 ->> 'content', '') LIKE '[%')
        GROUP BY user_id`),
      this.rows<{ user_id: string; day: string }>(sql`
        SELECT user_id, blocks -> 0 ->> 'day' AS day FROM assistant_messages
        WHERE organization_id = ${orgId} AND role = 'assistant' AND blocks -> 0 ->> 'type' = 'edition'
          AND created_at >= ${fromIso}::timestamptz - interval '1 day'`),
      // Agent usage rows carry no user: each goes to the member whose agent thread has a row nearest in time.
      this.rows<{ user_id: string | null; op: string; cost: number }>(sql`
        SELECT COALESCE(u.user_id, m.user_id) AS user_id, u.op, sum(u.cost)::float8 AS cost
        FROM (
          SELECT user_id, created_at, operation_type AS op,
            CASE WHEN cost_estimate ~ '^[0-9]*[.]?[0-9]+$' THEN cost_estimate::numeric ELSE 0 END AS cost
          FROM ai_usage_logs
          WHERE organization_id = ${orgId} AND operation_type LIKE 'staff_assistant%' AND created_at >= ${fromIso}::timestamptz
        ) u
        LEFT JOIN LATERAL (
          SELECT a.user_id FROM assistant_messages a
          WHERE u.user_id IS NULL AND a.organization_id = ${orgId}
            AND a.created_at BETWEEN u.created_at - interval '10 minutes' AND u.created_at + interval '10 minutes'
          ORDER BY abs(extract(epoch FROM a.created_at - u.created_at)) LIMIT 1
        ) m ON true
        GROUP BY 1, 2`),
      this.rows<{ id: string; audience: unknown; starts_at: string }>(sql`
        SELECT id, audience, starts_at FROM assistant_directives
        WHERE organization_id = ${orgId} AND created_at >= ${fromIso}::timestamptz`),
      this.rows<{ directive_id: string; user_id: string; seen_at: string | null; done_at: string | null; starts_at: string }>(sql`
        SELECT r.directive_id, r.user_id, r.seen_at, r.done_at, d.starts_at
        FROM assistant_directive_reads r JOIN assistant_directives d ON d.id = r.directive_id
        WHERE d.organization_id = ${orgId} AND d.created_at >= ${fromIso}::timestamptz`),
      // Audit rows name the agent since the executor started tagging them (_via / _userId).
      this.rows<{ user_id: string | null; tool_name: string; n: number }>(sql`
        SELECT arguments ->> '_userId' AS user_id, tool_name, count(*)::int AS n FROM mcp_audit_logs
        WHERE organization_id = ${orgId} AND created_at >= ${fromIso}::timestamptz AND success
          AND arguments ->> '_via' = 'assistant'
        GROUP BY 1, 2`),
      // Only what is needed from each agent row (llm can hold long tool results).
      this.rows<ChatRowDigest>(sql`
        SELECT user_id, created_at,
          jsonb_path_query_array(llm, '$[*].tool_calls[*].function') AS "toolCalls",
          jsonb_path_query_array(llm, '$[*] ? (@.role == "user").content') AS "userTexts",
          jsonb_path_query_array(blocks, '$[*] ? (@.type == "confirm")') AS confirms,
          jsonb_path_query_array(blocks, '$[*] ? (@.type == "done").ok') AS "doneOk"
        FROM assistant_messages
        WHERE organization_id = ${orgId} AND role = 'assistant' AND llm IS NOT NULL
          AND created_at >= ${fromIso}::timestamptz`),
    ]);
    // When the executor started tagging agent rows: fixed once found, so it is cached for a day.
    const tagKey = `assistant:impact:tagged:${orgId}`;
    let taggedAt = await this.redis.get(tagKey).catch(() => null);
    if (!taggedAt) {
      const [tagStart] = await this.rows<{ at: string | null }>(sql`
        SELECT min(created_at) AS at FROM mcp_audit_logs
        WHERE organization_id = ${orgId} AND arguments ->> '_via' = 'assistant'`);
      taggedAt = tagStart?.at ? new Date(tagStart.at).toISOString() : '';
      if (taggedAt) await this.redis.set(tagKey, taggedAt, 24 * 3600).catch(() => undefined);
    }
    const taggedSince = taggedAt ? new Date(taggedAt) : null;

    // ---- per-member maps ----
    const firstAt = new Map(firsts.map((r) => [r.user_id, new Date(r.first_at)]));
    const joinedAt = new Map(joined.map((r) => [r.user_id, new Date(r.created_at)]));
    const turnsOf = new Map(turns.map((r) => [r.user_id, r]));
    const costOf = new Map<string, number>();
    const costByOpOf = new Map<string, Record<string, number>>();
    const orgCostByOp: Record<string, number> = {};
    let unassignedCost = 0;
    for (const r of costs) {
      const c = Number(r.cost) || 0;
      addCost(orgCostByOp, r.op, c);
      if (r.user_id) {
        costOf.set(r.user_id, (costOf.get(r.user_id) || 0) + c);
        if (!costByOpOf.has(r.user_id)) costByOpOf.set(r.user_id, {});
        addCost(costByOpOf.get(r.user_id)!, r.op, c);
      } else unassignedCost += c;
    }
    const editionDays = new Map<string, Set<string>>();
    for (const r of editions) {
      if (!r.day || r.day < fromDay) continue;
      if (!editionDays.has(r.user_id)) editionDays.set(r.user_id, new Set());
      editionDays.get(r.user_id)!.add(r.day);
    }
    const toolsOf = new Map<string, Map<string, number>>();
    const orgTools = new Map<string, number>();
    const count = (userId: string | null, tool: string, n = 1) => {
      addCount(orgTools, tool, n);
      if (!userId) return;
      if (!toolsOf.has(userId)) toolsOf.set(userId, new Map());
      addCount(toolsOf.get(userId)!, tool, n);
    };
    for (const r of tagged) count(r.user_id, r.tool_name, Number(r.n) || 0);
    for (const [userId, tool] of chatTools(chat, (r) => !taggedSince || new Date(r.created_at) < taggedSince)) {
      count(userId, tool);
    }

    // ---- instructions ----
    const live = members.filter((m) => !m.blocked);
    const givenTo = new Map<string, Set<string>>();
    const give = (userId: string, directiveId: string) => {
      if (!givenTo.has(userId)) givenTo.set(userId, new Set());
      givenTo.get(userId)!.add(directiveId);
    };
    for (const d of directives) {
      for (const userId of resolveAudienceUserIds(d.audience as never, live, teams)) give(userId, d.id);
    }
    for (const r of reads) give(r.user_id, r.directive_id);
    const directiveStats = (rs: typeof reads, given: number): ImpactDirectives => ({
      given,
      seen: rs.filter((r) => r.seen_at || r.done_at).length,
      done: rs.filter((r) => r.done_at).length,
      medianMinutesToDone: roundOrNull(
        median(
          rs
            .filter((r) => r.done_at)
            .map((r) => Math.max(0, (new Date(r.done_at!).getTime() - new Date(r.starts_at).getTime()) / 60000)),
        ),
      ),
    });

    // ---- who is listed: agent on now, or used it in the range ----
    const used = new Set([...turnsOf.keys(), ...costOf.keys(), ...toolsOf.keys()]);
    const listed = members.filter((m) => (m.aiAgent && !m.blocked) || used.has(m.userId));

    const result: ImpactMember[] = await Promise.all(
      listed.map(async (m) => {
        const t = turnsOf.get(m.userId);
        const activeDays = new Set(t?.days || []);
        const read = await this.readDays(orgId, m.userId);
        const eDays = [...(editionDays.get(m.userId) || [])];
        const switchOn = firstAt.get(m.userId) ?? null;
        return {
          userId: m.userId,
          name: m.name,
          role: m.role,
          agentOn: m.aiAgent && !m.blocked,
          switchedOnAt: switchOn ? switchOn.toISOString() : null,
          chatTurns: t?.turns ?? 0,
          activeDays: activeDays.size,
          cost: money(costOf.get(m.userId) || 0),
          costByOp: roundCosts(costByOpOf.get(m.userId) || {}),
          directives: directiveStats(
            reads.filter((r) => r.user_id === m.userId),
            givenTo.get(m.userId)?.size ?? 0,
          ),
          actions: summarizeActions(toolsOf.get(m.userId) || new Map()),
          // Opened = read marker that day, or the member chatted that day (before markers existed).
          editions: { written: eDays.length, opened: eDays.filter((d) => read.has(d) || activeDays.has(d)).length },
          beforeAfter: switchOn ? await this.beforeAfter(orgId, m.userId, switchOn, now, days, joinedAt.get(m.userId)) : null,
        };
      }),
    );
    result.sort((a, b) => b.chatTurns - a.chatTurns || b.actions.total - a.actions.total || a.name.localeCompare(b.name));

    const sum = (f: (m: ImpactMember) => number) => result.reduce((s, m) => s + f(m), 0);
    const withBa = result.filter((m) => m.beforeAfter);
    const baSum = (k: 'callsPerDayBefore' | 'callsPerDayAfter' | 'tasksPerDayBefore' | 'tasksPerDayAfter') =>
      Math.round(withBa.reduce((s, m) => s + (m.beforeAfter?.[k] || 0), 0) * 100) / 100;
    const activeMembers = result.filter((m) => m.chatTurns > 0).length;
    const memberCost = sum((m) => m.cost);
    const allCost = money(memberCost + unassignedCost);
    return {
      days,
      from: fromIso,
      to: now.toISOString(),
      timezone: tz,
      auditTaggedSince: taggedSince ? taggedSince.toISOString() : null,
      members: result,
      total: {
        membersOn: result.filter((m) => m.agentOn).length,
        activeMembers,
        chatTurns: sum((m) => m.chatTurns),
        activeDays: sum((m) => m.activeDays),
        cost: allCost,
        unassignedCost: money(unassignedCost),
        costByOp: roundCosts(orgCostByOp),
        costPerActiveMember: activeMembers ? money(allCost / activeMembers) : null,
        directives: { count: directives.length, ...directiveStats(reads, sum((m) => m.directives.given)) },
        actions: summarizeActions(orgTools),
        editions: { written: sum((m) => m.editions.written), opened: sum((m) => m.editions.opened) },
        beforeAfter: {
          members: withBa.length,
          callsPerDayBefore: baSum('callsPerDayBefore'),
          callsPerDayAfter: baSum('callsPerDayAfter'),
          tasksPerDayBefore: baSum('tasksPerDayBefore'),
          tasksPerDayAfter: baSum('tasksPerDayAfter'),
        },
      },
    };
  }

  /** Phone calls and tasks done per day in the N days before switch-on vs since. */
  private async beforeAfter(orgId: string, userId: string, switchOn: Date, now: Date, days: number, joined?: Date) {
    const w = beforeAfterWindows(switchOn, now, days, joined);
    const b0 = w.beforeStart.toISOString();
    const s = switchOn.toISOString();
    const [r] = await this.rows<{ cb: number; ca: number; tb: number; ta: number }>(sql`
      SELECT
        (SELECT count(*)::int FROM agent_phone_call_events WHERE organization_id = ${orgId} AND user_id = ${userId}
          AND called_at >= ${b0}::timestamptz AND called_at < ${s}::timestamptz) AS cb,
        (SELECT count(*)::int FROM agent_phone_call_events WHERE organization_id = ${orgId} AND user_id = ${userId}
          AND called_at >= ${s}::timestamptz) AS ca,
        (SELECT count(*)::int FROM tasks WHERE organization_id = ${orgId} AND assigned_to_id = ${userId}
          AND deleted_at IS NULL AND status = 'done'
          AND completed_at >= ${b0}::timestamptz AND completed_at < ${s}::timestamptz) AS tb,
        (SELECT count(*)::int FROM tasks WHERE organization_id = ${orgId} AND assigned_to_id = ${userId}
          AND deleted_at IS NULL AND status = 'done' AND completed_at >= ${s}::timestamptz) AS ta`);
    return {
      beforeDays: w.beforeDays,
      afterDays: w.afterDays,
      callsPerDayBefore: perDay(Number(r?.cb) || 0, w.beforeDays),
      callsPerDayAfter: perDay(Number(r?.ca) || 0, w.afterDays),
      tasksPerDayBefore: perDay(Number(r?.tb) || 0, w.beforeDays),
      tasksPerDayAfter: perDay(Number(r?.ta) || 0, w.afterDays),
    };
  }
}

function roundOrNull(n: number | null): number | null {
  return n == null ? null : Math.round(n);
}
