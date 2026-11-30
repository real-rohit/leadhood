import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { and, eq, inArray } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  organizationMemberships,
  organizations,
} from '../../core/database/schema/index.js';
import { RedisService } from '../../core/redis/redis.service.js';
import {
  loadOrgTimezone,
  zonedDateKey,
} from '../../shared/utils/org-timezone.util.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { AGENT_ONBOARDING_OPERATION } from '../ai/utils/ai-credits.util.js';

/** Every AI Agent call is logged under an operation type starting with this. */
export const ASSISTANT_OP_PREFIX = 'staff_assistant';
/** The op of v2 employee runs (assistant-employee-runner registerEnginePorts): its own budget pool. */
export const EMPLOYEE_V2_OP_PREFIX = 'staff_assistant_employee_v2';
/** Org-wide AI Agent spend per day (USD) when `assistantWatch.assistantDailyUsd` is unset. */
export const DEFAULT_ORG_DAILY_USD = 2.5;
/** Per-member AI Agent spend per day (USD) when `assistantWatch.memberDailyBudgetUsd` is unset. */
export const DEFAULT_MEMBER_DAILY_USD = 0.4;

const TTL_SECONDS = 48 * 3600;
const spendKey = (org: string, day: string, user?: string) =>
  user
    ? `assistant:spend:${org}:${user}:${day}`
    : `assistant:spend:${org}:${day}`;
const alertedKey = (org: string, day: string) =>
  `assistant:budget:alerted:${org}:${day}`;

export type AssistantBudgetLevel = {
  spentUsd: number;
  /** The cap in USD; 0 blocks every paid call. null is reserved for a future explicit "no cap". */
  capUsd: number | null;
  remainingUsd: number | null;
  exceeded: boolean;
};

export type AssistantBudgetStatus = {
  /** 'YYYY-MM-DD' in the org timezone; counters reset at that day's midnight. */
  day: string;
  timezone: string;
  org: AssistantBudgetLevel;
  member: AssistantBudgetLevel;
};

/** The usage event ai-core emits after every ai_usage_logs insert (`ai.usage.logged`). */
export type AiUsageLoggedEvent = {
  organizationId: string;
  userId?: string | null;
  operationType?: string;
  costUsd?: number;
  log?: {
    userId?: string | null;
    operationType?: string;
    costEstimate?: string | number;
    metadata?: Record<string, unknown> | null;
  };
};

export const ORG_BUDGET_MESSAGE =
  'The AI Agent budget for your team is used up for today. It resets at midnight.';
export const MEMBER_BUDGET_MESSAGE =
  'Your AI Agent budget for today is used up. It resets at midnight.';

/** Thrown by assertAllowed; assistant-agent turns it into a friendly chat reply. */
export class AssistantBudgetExceededError extends Error {
  readonly level: 'org' | 'member';
  readonly spentUsd: number;
  readonly capUsd: number;

  constructor(level: 'org' | 'member', spentUsd: number, capUsd: number) {
    super(level === 'org' ? ORG_BUDGET_MESSAGE : MEMBER_BUDGET_MESSAGE);
    this.name = 'AssistantBudgetExceededError';
    this.level = level;
    this.spentUsd = spentUsd;
    this.capUsd = capUsd;
  }
}

/**
 * A cap setting: a finite number >= 0 is the cap (0 = the Agent does no paid AI work, as every
 * owner-facing text says); negative or junk = the default. Never null: "unlimited" would need its
 * own explicit value, not 0.
 */
export function resolveCapUsd(raw: unknown, fallback: number): number | null {
  const n = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : raw;
  if (typeof n !== 'number' || !Number.isFinite(n)) return fallback;
  return n >= 0 ? n : fallback;
}

/**
 * AI Agent daily spend counters (CONTRACT / agent-spec §3.1): one Redis counter per org-day and
 * one per member-day, fed by the `ai.usage.logged` event for `staff_assistant*` operations.
 * Caps live in `organizations.settings.assistantWatch` (assistantDailyUsd, memberDailyBudgetUsd).
 */
@Injectable()
export class AssistantBudgetService {
  private readonly logger = new Logger(AssistantBudgetService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    private readonly notifications: NotificationsService,
  ) {}

  @OnEvent('ai.usage.logged', { async: true })
  async onUsageLogged(payload: AiUsageLoggedEvent): Promise<void> {
    const op = payload?.operationType ?? payload?.log?.operationType;
    if (!payload?.organizationId || !op || !op.startsWith(ASSISTANT_OP_PREFIX))
      return;
    // AI Employees v2 runs spend from their own pool, never the Agent's (plan §4 "Budget").
    if (op.startsWith(EMPLOYEE_V2_OP_PREFIX)) return;
    // Agent onboarding turns are Leadhood's (no Agent day budget while the org is set up).
    if (op === AGENT_ONBOARDING_OPERATION) return;
    const cost =
      typeof payload.costUsd === 'number'
        ? payload.costUsd
        : Number(payload.log?.costEstimate);
    if (!Number.isFinite(cost) || cost <= 0) return;
    const userId =
      payload.userId ??
      payload.log?.userId ??
      (typeof payload.log?.metadata?.userId === 'string'
        ? payload.log.metadata.userId
        : null);
    try {
      await this.record(payload.organizationId, userId, cost);
    } catch (err) {
      this.logger.warn(
        `AI Agent spend counter update failed: ${(err as Error).message}`,
      );
    }
  }

  /** Add one call's cost to the org-day and (when known) member-day counters. */
  async record(
    orgId: string,
    userId: string | null | undefined,
    costUsd: number,
  ): Promise<void> {
    const { day } = await this.dayInfo(orgId);
    const client = this.redis.getClient();
    const orgKey = spendKey(orgId, day);
    const orgTotal = Number(await client.incrbyfloat(orgKey, costUsd));
    await client.expire(orgKey, TTL_SECONDS);
    if (userId) {
      const userKey = spendKey(orgId, day, userId);
      await client.incrbyfloat(userKey, costUsd);
      await client.expire(userKey, TTL_SECONDS);
    }
    const { orgCapUsd } = await this.caps(orgId);
    if (orgCapUsd !== null && orgTotal >= orgCapUsd) {
      await this.alertOwnersOnce(orgId, day, orgTotal, orgCapUsd);
    }
  }

  /** Before a paid AI Agent turn: throws AssistantBudgetExceededError when a cap is used up. */
  /** `operationType` is informational (which paid step asked); every staff_assistant* op shares the caps. */
  async assertAllowed(orgId: string, userId: string, operationType?: string): Promise<void> {
    void operationType;
    const status = await this.getStatus(orgId, userId);
    if (status.org.exceeded) {
      await this.alertOwnersOnce(
        orgId,
        status.day,
        status.org.spentUsd,
        status.org.capUsd as number,
      );
      throw new AssistantBudgetExceededError(
        'org',
        status.org.spentUsd,
        status.org.capUsd as number,
      );
    }
    if (status.member.exceeded) {
      throw new AssistantBudgetExceededError(
        'member',
        status.member.spentUsd,
        status.member.capUsd as number,
      );
    }
  }

  /** Spent / cap for both levels (the UI's budget line). */
  async getStatus(
    orgId: string,
    userId: string,
  ): Promise<AssistantBudgetStatus> {
    const [{ day, timezone }, { orgCapUsd, memberCapUsd }] = await Promise.all([
      this.dayInfo(orgId),
      this.caps(orgId),
    ]);
    const [orgRaw, memberRaw] = await Promise.all([
      this.redis.get(spendKey(orgId, day)).catch(() => null),
      this.redis.get(spendKey(orgId, day, userId)).catch(() => null),
    ]);
    return {
      day,
      timezone,
      org: level(orgRaw, orgCapUsd),
      member: level(memberRaw, memberCapUsd),
    };
  }

  private async dayInfo(
    orgId: string,
  ): Promise<{ day: string; timezone: string }> {
    const timezone = await loadOrgTimezone(this.database.db, orgId);
    return { day: zonedDateKey(new Date(), timezone), timezone };
  }

  private async caps(
    orgId: string,
  ): Promise<{ orgCapUsd: number | null; memberCapUsd: number | null }> {
    const [org] = await this.database.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);
    const watch = ((org?.settings as Record<string, unknown> | undefined)
      ?.assistantWatch ?? {}) as Record<string, unknown>;
    return {
      orgCapUsd: resolveCapUsd(watch.assistantDailyUsd, DEFAULT_ORG_DAILY_USD),
      memberCapUsd: resolveCapUsd(
        watch.memberDailyBudgetUsd,
        DEFAULT_MEMBER_DAILY_USD,
      ),
    };
  }

  /** First time the org cap is hit on a day: one in-app notification to every owner / admin. */
  private async alertOwnersOnce(
    orgId: string,
    day: string,
    spentUsd: number,
    capUsd: number,
  ): Promise<void> {
    let claimed = false;
    try {
      claimed = await this.redis.setIfNotExists(
        alertedKey(orgId, day),
        new Date().toISOString(),
        TTL_SECONDS,
      );
    } catch (err) {
      this.logger.warn(
        `AI Agent budget alert de-dupe failed: ${(err as Error).message}`,
      );
      return;
    }
    if (!claimed) return;
    try {
      const admins = await this.database.db
        .select({ userId: organizationMemberships.userId })
        .from(organizationMemberships)
        .where(
          and(
            eq(organizationMemberships.organizationId, orgId),
            inArray(organizationMemberships.role, ['owner', 'admin']),
          ),
        );
      await Promise.all(
        admins.map((m) =>
          this.notifications.createNotification(
            orgId,
            m.userId,
            'AI Agent daily budget reached',
            'The AI Agent reached its daily AI budget today. ' +
              'Members get rule-based help only until midnight. Raise the cap in AI Agent settings if needed.',
            'ai_spend_cap_exceeded',
            { event: 'assistant_budget', level: 'org', day, spentUsd, capUsd },
          ),
        ),
      );
    } catch (err) {
      this.logger.error(
        `Failed to notify owners of the AI Agent budget: ${(err as Error).message}`,
      );
    }
  }
}

function level(
  raw: string | null,
  capUsd: number | null,
): AssistantBudgetLevel {
  const spentUsd = round6(Number(raw) || 0);
  if (capUsd === null)
    return { spentUsd, capUsd: null, remainingUsd: null, exceeded: false };
  return {
    spentUsd,
    capUsd,
    remainingUsd: round6(Math.max(0, capUsd - spentUsd)),
    exceeded: spentUsd >= capUsd,
  };
}

function round6(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}
