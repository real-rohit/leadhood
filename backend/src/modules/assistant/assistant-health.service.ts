import { Injectable, NotFoundException } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { assistantMemories, users } from '../../core/database/schema/index.js';
import { loadOrgTimezone, zonedDateKey, zonedDayStart } from '../../shared/utils/org-timezone.util.js';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import { assistantModel } from '../ai/utils/ai-model-settings.util.js';
import { serviceRoute } from '../ai/utils/ai-service-routing.util.js';
import { AssistantContextService } from './assistant-context.service.js';
import { AssistantMemoryService } from './assistant-memory.service.js';
import { AssistantWatchService } from './assistant-watch.service.js';
import { AssistantBrainCache } from './assistant-brain-cache.util.js';
import { assertBrainAccess, brainVisibleSet, seesUsd } from './assistant-brain.guard.js';
import type { MemberHealth } from './assistant.types.js';

type Viewer = { organizationId: string; userId: string; role: string };

/** Per-member AI Agent spend per day (USD) when the org sets nothing (WS-A `DEFAULT_MEMBER_DAILY_USD`). */
const DEFAULT_MEMBER_DAILY_USD = 0.4;
const DEFAULT_ORG_DAILY_USD = 2.5;

/**
 * Member slice of the AI Agent health (addendum B4): budget from Redis (WS-A spend keys), model
 * route, turns, failures / timeouts / latency from ai_usage_logs, memory counts, AI Watch tick,
 * push token. Agents see percentages only (owner decision 4). Zero LLM, cached 60 s.
 */
@Injectable()
export class AssistantHealthService {
  private readonly cache: AssistantBrainCache;

  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    private readonly aiCore: AiCoreService,
    private readonly context: AssistantContextService,
    private readonly memory: AssistantMemoryService,
    private readonly watch: AssistantWatchService,
  ) {
    this.cache = new AssistantBrainCache(redis);
  }

  private get db() {
    return this.database.db;
  }

  /** Credits per USD of AI cost (0 = unknown): AI money is shown to members in credits only. */
  async creditsPerUsd(): Promise<number> {
    try {
      return (await this.aiCore.estimateCredits(1)) || 0;
    } catch {
      return 0;
    }
  }

  /** Today's spend from the WS-A Redis counters (`assistant:spend:<org>[:<user>]:<day>`); 0 when absent. */
  async spendToday(orgId: string, day: string, userId?: string): Promise<number> {
    const key = userId ? `assistant:spend:${orgId}:${userId}:${day}` : `assistant:spend:${orgId}:${day}`;
    const raw = await this.redis.get(key).catch(() => null);
    const n = Number(raw);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }

  async budgetPct(orgId: string, userIds: string[]): Promise<Map<string, number>> {
    const tz = await loadOrgTimezone(this.db, orgId);
    const day = zonedDateKey(new Date(), tz);
    const settings = await this.watch.getSettings(orgId);
    const cap = settings.memberDailyBudgetUsd ?? DEFAULT_MEMBER_DAILY_USD;
    const out = new Map<string, number>();
    await Promise.all(
      userIds.map(async (u) => {
        const used = await this.spendToday(orgId, day, u);
        out.set(u, cap > 0 ? Math.min(100, Math.round((used / cap) * 100)) : 0);
      }),
    );
    return out;
  }

  /** GET /assistant/brain/:userId/health */
  async member(viewer: Viewer, userId: string): Promise<MemberHealth> {
    const [members, teams] = await Promise.all([this.context.members(viewer.organizationId), this.context.teams(viewer.organizationId)]);
    assertBrainAccess(viewer, userId, brainVisibleSet(viewer, members, teams));
    const target = members.find((m) => m.userId === userId);
    if (!target) throw new NotFoundException('Member not found');
    const usd = seesUsd(viewer);
    const cached = await this.cache.get<MemberHealth>('health', viewer.organizationId, userId, { usd });
    if (cached) return cached;
    const out = await this.build(viewer.organizationId, userId, target, usd);
    await this.cache.set('health', viewer.organizationId, userId, { usd }, out);
    return out;
  }

  private async build(orgId: string, userId: string, target: { role: string; aiAgent: boolean }, usd: boolean): Promise<MemberHealth> {
    const tz = await loadOrgTimezone(this.db, orgId);
    const now = new Date();
    const day = zonedDateKey(now, tz);
    const dayStart = zonedDayStart(now, tz);
    const [settings, ai, usedUsd, orgUsedUsd, counts, memRow, user, lastTick, usage, turns] = await Promise.all([
      this.watch.getSettings(orgId),
      this.aiCore.getSettings(orgId).catch(() => ({}) as Record<string, any>),
      this.spendToday(orgId, day, userId),
      this.spendToday(orgId, day),
      this.memory.counts(orgId, [userId]),
      this.db.select({ summary: assistantMemories.summary }).from(assistantMemories).where(and(eq(assistantMemories.organizationId, orgId), eq(assistantMemories.userId, userId))).limit(1),
      this.db.select({ profile: users.profile }).from(users).where(eq(users.id, userId)).limit(1),
      this.redis.get(`assistant:watch:last:${orgId}`).catch(() => null),
      this.db.execute(sql`
        SELECT
          count(*) filter (where created_at > now() - interval '24 hours' AND (metadata ->> 'error') IS NOT NULL)::int AS failures24,
          count(*) filter (where created_at > now() - interval '7 days' AND (metadata ->> 'error') IS NOT NULL)::int AS failures7,
          count(*) filter (where created_at > now() - interval '24 hours' AND (metadata ->> 'aborted') = 'true')::int AS timeouts24,
          coalesce(avg(latency_ms) filter (where created_at > now() - interval '24 hours' AND operation_type = 'staff_assistant'), 0)::int AS avg_ms
        FROM ai_usage_logs
        WHERE organization_id = ${orgId} AND user_id = ${userId} AND operation_type LIKE 'staff_assistant%' AND created_at > now() - interval '7 days'
      `) as unknown as Promise<Array<{ failures24: number; failures7: number; timeouts24: number; avg_ms: number }>>,
      this.db.execute(sql`
        SELECT count(*) filter (where role = 'user' AND created_at >= ${dayStart.toISOString()}::timestamptz)::int AS turns, max(created_at) AS last_at
        FROM assistant_messages WHERE organization_id = ${orgId} AND user_id = ${userId}
      `) as unknown as Promise<Array<{ turns: number; last_at: Date | string | null }>>,
    ]);
    const cap = settings.memberDailyBudgetUsd ?? DEFAULT_MEMBER_DAILY_USD;
    const orgCap = settings.assistantDailyUsd ?? DEFAULT_ORG_DAILY_USD;
    const route = serviceRoute(ai as Record<string, any>, 'staff_assistant');
    const mem = counts.get(userId) ?? { memories: 0, rules: 0, pinned: 0 };
    const tokens = Array.isArray((user[0]?.profile as Record<string, unknown> | undefined)?.deviceTokens) ? ((user[0]!.profile as Record<string, unknown>).deviceTokens as unknown[]) : [];
    let openItems = 0;
    try {
      openItems = (await this.watch.nudges(orgId, { userId, role: target.role })).items.length;
    } catch {
      openItems = 0;
    }
    const lastAt = turns[0]?.last_at;
    return {
      budget: {
        ...(usd ? { usedUsd: Number(usedUsd.toFixed(4)), capUsd: cap } : {}),
        pct: cap > 0 ? Math.min(100, Math.round((usedUsd / cap) * 100)) : 0,
        orgPct: orgCap > 0 ? Math.min(100, Math.round((orgUsedUsd / orgCap) * 100)) : 0,
      },
      model: route
        ? { provider: String(route.provider), model: route.model, route: 'saved', effort: route.effort ?? null }
        : { provider: 'gemini', model: assistantModel(ai as Record<string, any>), route: 'shim', effort: null },
      turnsToday: Number(turns[0]?.turns || 0),
      lastTurnAt: lastAt ? (lastAt instanceof Date ? lastAt : new Date(lastAt)).toISOString() : null,
      failures24h: Number(usage[0]?.failures24 || 0),
      failures7d: Number(usage[0]?.failures7 || 0),
      timeouts24h: Number(usage[0]?.timeouts24 || 0),
      avgMs24h: Number(usage[0]?.avg_ms || 0),
      memory: { items: mem.memories, rules: mem.rules, pinned: mem.pinned, summaryChars: (memRow[0]?.summary || '').length },
      watch: { lastTickAt: lastTick || null, openItems },
      push: { tokenPresent: tokens.length > 0 },
      agentOn: target.aiAgent,
    };
  }
}
