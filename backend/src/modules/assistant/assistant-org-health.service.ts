import { Injectable, Logger } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { organizations } from '../../core/database/schema/index.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { loadOrgTimezone, zonedDateKey, zonedDayStart } from '../../shared/utils/org-timezone.util.js';
import { assistantModel } from '../ai/utils/ai-model-settings.util.js';
import { serviceRoute } from '../ai/utils/ai-service-routing.util.js';
import { AssistantContextService } from './assistant-context.service.js';
import { buildHealthReport, type AgentHealthReport, type AgentUsageRow } from './assistant-health.util.js';
import { AssistantWatchService } from './assistant-watch.service.js';

/** Org-wide AI Agent spend cap per day when the AI settings set none (WS-A default). */
export const DEFAULT_ORG_ASSISTANT_DAILY_USD = 2.5;
const CACHE_TTL = 60;
const OPEN_SCAN_CAP = 5000;

/**
 * AI Agent org health card (spec §3.14): model route (saved / Gemini shim), today's spend against
 * the org cap (Redis, WS-A keys), turns today, 24 h calls / failures / timeouts (`metadata.aborted`)
 * / latency / cost per op from ai_usage_logs (index 0264 `ai_usage_logs_assistant_user_idx`), AI
 * Watch last tick, chats open on members' screens (`assistant:open:<org>:*`), AI-down flag.
 * Owner / admin. Rules only, cached 60 s. The member slice is AI Brain → Health.
 */
@Injectable()
export class AssistantOrgHealthService {
  private readonly logger = new Logger(AssistantOrgHealthService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    private readonly context: AssistantContextService,
    private readonly watch: AssistantWatchService,
  ) {}

  private get db() {
    return this.database.db;
  }

  async report(orgId: string, opts: { fresh?: boolean } = {}): Promise<AgentHealthReport> {
    const cacheKey = `assistant:health:org:${orgId}`;
    if (!opts.fresh) {
      const hit = await this.redis.get(cacheKey).catch(() => null);
      if (hit) {
        try {
          return JSON.parse(hit) as AgentHealthReport;
        } catch {
          /* rebuild */
        }
      }
    }
    const out = await this.build(orgId);
    await this.redis.set(cacheKey, JSON.stringify(out), CACHE_TTL).catch(() => undefined);
    return out;
  }

  /** Count of `assistant:open:<org>:*` keys (90 s TTL heartbeat per member, spec §3.9). */
  async openChats(orgId: string): Promise<number> {
    try {
      const client = this.redis.getClient();
      let cursor = '0';
      let n = 0;
      do {
        const [next, keys] = await client.scan(cursor, 'MATCH', `assistant:open:${orgId}:*`, 'COUNT', 200);
        cursor = next;
        n += keys.length;
      } while (cursor !== '0' && n < OPEN_SCAN_CAP);
      return n;
    } catch (err) {
      this.logger.warn(`open chats ${orgId}: ${String(err)}`);
      return 0;
    }
  }

  /** `organizations.settings.aiSettings` (model routes); {} when unset. */
  private async aiSettings(orgId: string): Promise<Record<string, any>> {
    const [org] = await this.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1)
      .catch(() => [] as Array<{ settings: unknown }>);
    const ai = (org?.settings as Record<string, unknown> | undefined)?.aiSettings;
    return ai && typeof ai === 'object' ? (ai as Record<string, any>) : {};
  }

  private async spend(orgId: string, day: string): Promise<number> {
    const raw = await this.redis.get(`assistant:spend:${orgId}:${day}`).catch(() => null);
    const n = Number(raw);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }

  private async usage24h(orgId: string): Promise<AgentUsageRow[]> {
    const rows = (await this.db
      .execute(
        sql`
        SELECT operation_type AS op,
          count(*)::int AS calls,
          count(*) filter (where (metadata ->> 'failed') = 'true' OR (metadata ->> 'error') IS NOT NULL)::int AS failures,
          count(*) filter (where (metadata ->> 'aborted') = 'true')::int AS timeouts,
          coalesce(avg(latency_ms), 0)::int AS avg_ms,
          coalesce(sum(CASE WHEN cost_estimate ~ '^[0-9]*[.]?[0-9]+$' THEN cost_estimate::numeric ELSE 0 END), 0)::float8 AS cost
        FROM ai_usage_logs
        WHERE organization_id = ${orgId}
          AND operation_type LIKE 'staff_assistant%'
          AND created_at > now() - interval '24 hours'
        GROUP BY operation_type`,
      )
      .catch(() => [])) as unknown as Array<{ op: string; calls: number; failures: number; timeouts: number; avg_ms: number; cost: number }>;
    return rows.map((r) => ({
      op: String(r.op),
      calls: Number(r.calls) || 0,
      failures: Number(r.failures) || 0,
      timeouts: Number(r.timeouts) || 0,
      avgMs: Number(r.avg_ms) || 0,
      costUsd: Number(r.cost) || 0,
    }));
  }

  private async build(orgId: string): Promise<AgentHealthReport> {
    const now = new Date();
    const tz = await loadOrgTimezone(this.db, orgId);
    const day = zonedDateKey(now, tz);
    const dayStart = zonedDayStart(now, tz);
    const [members, settings, ai, spendUsd, usage, turns, lastTick, aiDownRaw, openChats] = await Promise.all([
      this.context.members(orgId),
      this.watch.getSettings(orgId),
      this.aiSettings(orgId),
      this.spend(orgId, day),
      this.usage24h(orgId),
      this.db
        .execute(
          sql`SELECT count(*)::int AS n FROM assistant_messages
              WHERE organization_id = ${orgId} AND role = 'user' AND created_at >= ${dayStart.toISOString()}::timestamptz`,
        )
        .catch(() => []) as unknown as Promise<Array<{ n: number }>>,
      this.redis.get(`assistant:watch:last:${orgId}`).catch(() => null),
      this.redis.get(`ai:health:${orgId}`).catch(() => null),
      this.openChats(orgId),
    ]);
    const aiSettings = (ai ?? {}) as Record<string, any>;
    const route = serviceRoute(aiSettings, 'staff_assistant');
    let aiDown: AgentHealthReport['aiDown'] = null;
    if (aiDownRaw) {
      try {
        const p = JSON.parse(aiDownRaw) as { kind?: string; since?: string };
        if (p.kind === 'credits' || p.kind === 'key') aiDown = { kind: p.kind, since: String(p.since || '') };
      } catch {
        aiDown = null;
      }
    }
    const live = members.filter((m) => !m.blocked);
    return buildHealthReport({
      now,
      members: { agentOn: live.filter((m) => m.aiAgent).length, total: live.length },
      model: route
        ? { provider: String(route.provider), model: route.model, route: 'saved', effort: route.effort ?? null }
        : { provider: 'gemini', model: assistantModel(aiSettings), route: 'shim', effort: null },
      spendUsd,
      // Caps live in assistantWatch (the same fields AssistantBudgetService enforces).
      capUsd: settings.assistantDailyUsd ?? DEFAULT_ORG_ASSISTANT_DAILY_USD,
      memberCapUsd: settings.memberDailyBudgetUsd,
      turnsToday: Number(turns[0]?.n || 0),
      usage,
      watchEnabled: settings.enabled,
      lastTickAt: lastTick || null,
      openChats,
      aiDown,
    });
  }
}
