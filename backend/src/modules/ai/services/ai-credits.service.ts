import { Injectable, Logger } from '@nestjs/common';
import { and, asc, eq, gt, gte, inArray, lt, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { RedisService } from '../../../core/redis/redis.service.js';
import { organizations } from '../../../core/database/schema/organizations.js';
import { organizationMemberships } from '../../../core/database/schema/organization_memberships.js';
import { aiUsageLogs } from '../../../core/database/schema/ai.js';
import { aiCreditAdjustments, aiCreditTopups } from '../../../core/database/schema/ai_credits.js';
import { NotificationsService } from '../../notifications/notifications.service.js';
import { resolveSubscription } from '../../onboarding/subscription.util.js';
import { billingCurrencyOf, type BillingCurrency } from '../../billing/billing-currency.util.js';
import { AiPlatformService } from './ai-platform.service.js';
import {
  creditBalance,
  creditAnchorDay,
  creditPeriod,
  creditPlanKey,
  creditsForCostUsd,
  displayCredits,
  AGENT_ONBOARDING_DAYS,
  AGENT_ONBOARDING_OPERATION,
  grantForOrg,
  isOnboardingOperation,
  mediaCostUsd,
  onboardingWindow,
  overflowCredits,
  periodRange,
  periodResetsAt,
  type CreditBalance,
  type CreditPlanKey,
} from '../utils/ai-credits.util.js';
import type { AiKeySource } from '../utils/ai-platform.util.js';
import { buildSpendSummary, spendPeriodStarts, type SpendSummary } from '../utils/ai-spend-summary.util.js';
import { DEFAULT_VEO_MODEL } from '../utils/ai-studio-media.util.js';
import { AiCreditsExhaustedError } from '../utils/ai-spend-cap.util.js';
import {
  CALL_RESERVATION_TTL_MS,
  DEFAULT_CALL_RESERVE_USD,
  JOB_RESERVATION_TTL_MS,
  RESERVE_CREDITS_LUA,
  SETTLE_CREDITS_LUA,
  creditReservationKey,
  parseReserveReply,
  reservationField,
  reservationOp,
  type CreditReservationKind,
} from '../utils/ai-credit-reservation.util.js';
import { randomUUID } from 'crypto';

/** onboarding = Leadhood pays (§9.1): logged separately, never counted against the org. */
export type BilledBy = 'platform' | 'byok' | 'exempt' | 'org' | 'onboarding';

/** Credit accounts that count against the org (exempt: metered for the report, never blocked). */
const METERED: BilledBy[] = ['platform', 'exempt'];

const ORG_CACHE_MS = 60 * 1000;
const SPEND_CACHE_MS = 30 * 1000;
const usedKey = (org: string, period: string) => `ai:credits:used:${org}:${period}`;
const allowKey = (org: string, period: string) => `ai:credits:allow:${org}:${period}`;
const topupKey = (org: string) => `ai:credits:topup:${org}`;
const alertKey = (org: string, period: string, level: string) => `ai:credits:alerted:${org}:${period}:${level}`;
/** Credits Leadhood paid for this org's onboarding (all time; the window is short). */
const onboardingKey = (org: string) => `ai:credits:onboarding:${org}`;
/** Owed top-up credits that could not be written to the database either (no TTL; settled later). */
const owedRedisKey = (org: string) => `ai:credits:owed:${org}`;
/** Set while the org owes top-up credits, so record() settles them on the next call. */
const owedFlagKey = (org: string) => `ai:credits:owedflag:${org}`;
/** One settler of owed credits per org at a time (two would both take the same owed amount). */
const owedLockKey = (org: string) => `ai:credits:owedlock:${org}`;

/**
 * ai_credit_adjustments.period of the owed-credits ledger: top-up credits a call used but that
 * could not be taken from the packs (+), and owed credits taken later (−). Never a real period, so
 * the plan allowance (sum per period) does not see it; the top-up balance subtracts its sum.
 */
export const TOPUP_OWED_PERIOD = 'topup_owed';

export interface OrgCreditStatus {
  enabled: boolean;
  exempt: boolean;
  billedBy: BilledBy;
  plan: CreditPlanKey;
  period: string;
  resetsAt: string | null;
  balance: CreditBalance;
  warnPct: number;
  /** Used ≥ warnPct of what the org can use this period. */
  warning: boolean;
  /** Nothing left: AI is off for the org until credits are added or the period resets. */
  exhausted: boolean;
  /** Next step for the customer when it runs low. */
  upsell: 'none' | 'upgrade' | 'topup';
  /**
   * Credits one US dollar of real AI cost takes today (creditsForCostUsd(1)). Screens multiply a
   * cost or cap they get in USD by this (rounding a cost UP) so users only ever see credits.
   */
  creditsPerUsd: number;
}

/**
 * AI credits per org: what it may use this period (plan grant + adjustments + top-ups), what it
 * used (sum of ai_usage_logs.credits, cached in Redis), and the checks before and after a paid call.
 */
@Injectable()
export class AiCreditsService {
  private readonly logger = new Logger(AiCreditsService.name);
  private readonly orgCache = new Map<string, { plan: CreditPlanKey; currency: BillingCurrency; anchorDay: number; at: number }>();
  private readonly onboardingCache = new Map<string, { createdAt: Date; completedAt: unknown; agentDoneAt: unknown; at: number } | null>();

  constructor(
    private readonly db: DatabaseService,
    private readonly redis: RedisService,
    private readonly platform: AiPlatformService,
    private readonly notifications: NotificationsService,
  ) {}

  private async planFor(organizationId: string, settings?: Record<string, any> | null): Promise<CreditPlanKey> {
    if (settings) {
      const sub = resolveSubscription(settings);
      const plan = creditPlanKey(sub.plan);
      this.orgCache.set(organizationId, { plan, currency: billingCurrencyOf(settings), anchorDay: creditAnchorDay(sub.paidUntil, settings?.billing?.currentPeriodStart), at: Date.now() });
      return plan;
    }
    const hit = this.orgCache.get(organizationId);
    if (hit && Date.now() - hit.at < ORG_CACHE_MS) return hit.plan;
    const [org] = await this.db.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId));
    return this.planFor(organizationId, (org?.settings || {}) as Record<string, any>);
  }

  /** The org's current credit period: its credit month starts on its payment day (call planFor first). */
  private periodOf(organizationId: string, plan: CreditPlanKey): string {
    return creditPeriod(plan, new Date(), this.orgCache.get(organizationId)?.anchorDay ?? 1);
  }

  /** Whose account a call by this org is billed to. */
  async billedBy(organizationId: string, source: AiKeySource): Promise<BilledBy> {
    if (source === 'byok') return 'byok';
    const s = await this.platform.credits();
    if (s.exemptOrgIds.includes(organizationId)) return 'exempt';
    return source === 'org' ? 'org' : 'platform';
  }

  /** Credits for a real cost with today's margin and rate (0 for BYOK). */
  async creditsFor(costUsd: number, billedBy: BilledBy): Promise<number> {
    if (billedBy === 'byok') return 0;
    return creditsForCostUsd(costUsd, await this.platform.credits());
  }

  /** When the org was created and when its onboarding was marked done (cached 1 minute). */
  private async onboardingInfo(organizationId: string): Promise<{ createdAt: Date; completedAt: unknown; agentDoneAt: unknown } | null> {
    const hit = this.onboardingCache.get(organizationId);
    if (hit && Date.now() - hit.at < ORG_CACHE_MS) return hit;
    const [org] = await this.db.db
      .select({ createdAt: organizations.createdAt, settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId));
    if (!org?.createdAt) return null;
    const info = {
      createdAt: new Date(org.createdAt),
      completedAt: ((org.settings || {}) as Record<string, any>).onboarding?.completedAt,
      // Agent-led onboarding ends at finish_onboarding, not when the required checklist is done.
      agentDoneAt: ((org.settings || {}) as Record<string, any>).onboarding?.agentDoneAt,
      at: Date.now(),
    };
    this.onboardingCache.set(organizationId, info);
    return info;
  }

  /** The org is still onboarding (not marked done, within AGENT_ONBOARDING_DAYS of creation). */
  async agentOnboardingOpen(organizationId: string): Promise<boolean> {
    try {
      const info = await this.onboardingInfo(organizationId);
      return !!info && onboardingWindow(info.createdAt, info.agentDoneAt, AGENT_ONBOARDING_DAYS).open;
    } catch (err) {
      this.logger.warn(`Agent onboarding check failed for ${organizationId}: ${err}`);
      return false;
    }
  }

  /** Is this operation, for this org, right now, one Leadhood pays for (cap not checked)? */
  private async inOnboarding(organizationId: string, operationType: string | null | undefined): Promise<boolean> {
    // AI Agent onboarding turns: always Leadhood's while onboarding is open, whatever the list says.
    if (operationType === AGENT_ONBOARDING_OPERATION) return this.agentOnboardingOpen(organizationId);
    const o = (await this.platform.credits()).onboarding;
    if (!o?.enabled || o.capCredits <= 0 || !isOnboardingOperation(o.operations, operationType)) return false;
    const info = await this.onboardingInfo(organizationId);
    return !!info && onboardingWindow(info.createdAt, info.completedAt, o.days).open;
  }

  private async onboardingUsedFromDb(organizationId: string): Promise<number> {
    const [row] = await this.db.db
      .select({ n: sql<string>`coalesce(sum(${aiUsageLogs.credits}), 0)` })
      .from(aiUsageLogs)
      .where(and(eq(aiUsageLogs.organizationId, organizationId), eq(aiUsageLogs.billedBy, 'onboarding')));
    return parseFloat(row?.n ?? '0') || 0;
  }

  /** Credits Leadhood already paid for this org's onboarding. */
  async onboardingUsed(organizationId: string): Promise<number> {
    return this.cachedNumber(onboardingKey(organizationId), 400 * 24 * 3600, () => this.onboardingUsedFromDb(organizationId));
  }

  /**
   * Before a paid call: true when the call is an onboarding operation in the org's window and the
   * cap still has room, so it may run even when the org's own credits are used up.
   */
  async onboardingCovers(organizationId: string, operationType: string | null | undefined, estimateCredits = 0): Promise<boolean> {
    try {
      if (!(await this.inOnboarding(organizationId, operationType))) return false;
      if (operationType === AGENT_ONBOARDING_OPERATION) return true; // no cap for agent onboarding
      const cap = (await this.platform.credits()).onboarding.capCredits;
      return (await this.onboardingUsed(organizationId)) + Math.max(0, estimateCredits) < cap;
    } catch (err) {
      this.logger.warn(`Onboarding check failed for ${organizationId}: ${err}`);
      return false;
    }
  }

  /**
   * When a platform-billed call is logged: claim it for onboarding (Leadhood pays) if it fits under
   * the cap. Returns 'onboarding' or the billedBy it was given. A call that would go over the cap
   * is charged to the org in full (one row has one payer).
   */
  async claimOnboarding(organizationId: string, operationType: string, credits: number, billedBy: BilledBy): Promise<BilledBy> {
    if (billedBy !== 'platform' || !(credits > 0)) return billedBy;
    // Agent onboarding: Leadhood pays with no cap while onboarding is open.
    if (operationType === AGENT_ONBOARDING_OPERATION) {
      return (await this.agentOnboardingOpen(organizationId)) ? 'onboarding' : billedBy;
    }
    try {
      if (!(await this.inOnboarding(organizationId, operationType))) return billedBy;
      const cap = (await this.platform.credits()).onboarding.capCredits;
      const client = this.redis.getClient();
      const key = onboardingKey(organizationId);
      if (!(await client.exists(key))) {
        await client.set(key, String(await this.onboardingUsedFromDb(organizationId)), 'EX', 400 * 24 * 3600, 'NX');
      }
      const after = parseFloat(String(await client.incrbyfloat(key, credits))) || 0;
      if (after > cap + 1e-9) {
        await client.incrbyfloat(key, -credits);
        return billedBy;
      }
      return 'onboarding';
    } catch (err) {
      this.logger.warn(`Onboarding claim failed for ${organizationId}: ${err}`);
      return billedBy;
    }
  }

  private async cachedNumber(key: string, ttl: number, load: () => Promise<number>): Promise<number> {
    try {
      const hit = await this.redis.get(key);
      if (hit !== null && hit !== undefined && hit !== '') return parseFloat(hit) || 0;
    } catch {
      /* fall through to the database */
    }
    const value = await load();
    try {
      await this.redis.set(key, String(value), ttl);
    } catch {
      /* best effort */
    }
    return value;
  }

  private async usedFromDb(organizationId: string, period: string): Promise<number> {
    const range = periodRange(period);
    const conds = [eq(aiUsageLogs.organizationId, organizationId), inArray(aiUsageLogs.billedBy, METERED)];
    if (range) conds.push(gte(aiUsageLogs.createdAt, range.from), lt(aiUsageLogs.createdAt, range.to));
    const [row] = await this.db.db
      .select({ n: sql<string>`coalesce(sum(${aiUsageLogs.credits}), 0)` })
      .from(aiUsageLogs)
      .where(and(...conds));
    return parseFloat(row?.n ?? '0') || 0;
  }

  private async used(organizationId: string, period: string): Promise<number> {
    return this.cachedNumber(usedKey(organizationId, period), 40 * 24 * 3600, () => this.usedFromDb(organizationId, period));
  }

  private async allowance(organizationId: string, period: string, plan: CreditPlanKey): Promise<number> {
    const s = await this.platform.credits();
    const adjust = await this.cachedNumber(allowKey(organizationId, period), 300, async () => {
      const [row] = await this.db.db
        .select({ n: sql<string>`coalesce(sum(${aiCreditAdjustments.credits}), 0)` })
        .from(aiCreditAdjustments)
        .where(and(eq(aiCreditAdjustments.organizationId, organizationId), eq(aiCreditAdjustments.period, period)));
      return parseFloat(row?.n ?? '0') || 0;
    });
    // planFor() ran just before for this org, so its currency is in the cache.
    const currency = this.orgCache.get(organizationId)?.currency ?? 'INR';
    return grantForOrg(s, organizationId, plan, currency) + adjust;
  }

  /** Top-up credits left in the packs minus what the org still owes them. */
  private async topupLeft(organizationId: string): Promise<number> {
    return this.cachedNumber(topupKey(organizationId), 120, async () => {
      const owed = await this.owedTotal(organizationId);
      const [row] = await this.db.db
        .select({ n: sql<string>`coalesce(sum(${aiCreditTopups.creditsLeft}), 0)` })
        .from(aiCreditTopups)
        .where(
          and(
            eq(aiCreditTopups.organizationId, organizationId),
            eq(aiCreditTopups.status, 'paid'),
            gt(aiCreditTopups.creditsLeft, '0'),
            gt(aiCreditTopups.expiresAt, new Date()),
          ),
        );
      return (parseFloat(row?.n ?? '0') || 0) - owed;
    });
  }

  /** Owed top-up credits in the database ledger. */
  private async owedFromDb(organizationId: string): Promise<number> {
    const [row] = await this.db.db
      .select({ n: sql<string>`coalesce(sum(${aiCreditAdjustments.credits}), 0)` })
      .from(aiCreditAdjustments)
      .where(and(eq(aiCreditAdjustments.organizationId, organizationId), eq(aiCreditAdjustments.period, TOPUP_OWED_PERIOD)));
    return parseFloat(row?.n ?? '0') || 0;
  }

  private async owedFromRedis(organizationId: string): Promise<number> {
    try {
      return parseFloat((await this.redis.get(owedRedisKey(organizationId))) ?? '0') || 0;
    } catch {
      return 0;
    }
  }

  /** Top-up credits the org used but that are not yet taken from its packs. */
  async owedTotal(organizationId: string): Promise<number> {
    const [db, redis] = await Promise.all([this.owedFromDb(organizationId), this.owedFromRedis(organizationId)]);
    return Math.max(0, db + redis);
  }

  /** Raw numbers behind the balance (unrounded; the reservation script needs them exactly). */
  private async numbers(organizationId: string, settings?: Record<string, any> | null) {
    const plan = await this.planFor(organizationId, settings);
    const period = this.periodOf(organizationId, plan);
    const [allowance, used, topups] = await Promise.all([
      this.allowance(organizationId, period, plan),
      this.used(organizationId, period),
      this.topupLeft(organizationId),
    ]);
    return { plan, period, allowance, used, topups };
  }

  /** The org's credits right now (for the page, MCP and the checks). */
  async status(organizationId: string, opts: { settings?: Record<string, any> | null; source?: AiKeySource } = {}): Promise<OrgCreditStatus> {
    const s = await this.platform.credits();
    const billedBy = await this.billedBy(organizationId, opts.source ?? 'platform');
    const { plan, period, allowance, used, topups } = await this.numbers(organizationId, opts.settings);
    const balance = creditBalance(allowance, used, topups);
    const counts = billedBy === 'platform';
    const exhausted = s.enabled && counts && balance.left <= 0;
    const warning = s.enabled && counts && !exhausted && balance.usedPct >= s.warnPct;
    return {
      enabled: s.enabled,
      exempt: billedBy === 'exempt',
      billedBy,
      plan,
      period,
      resetsAt: periodResetsAt(period)?.toISOString() ?? null,
      balance,
      warnPct: s.warnPct,
      warning,
      exhausted,
      upsell: !(warning || exhausted) ? 'none' : s.topupPlans.includes(plan) ? 'topup' : 'upgrade',
      creditsPerUsd: creditsForCostUsd(1, s),
    };
  }

  /**
   * Before a paid call: throws AiCreditsExhaustedError when credits are on, the org pays with
   * credits and nothing is left (or less than `estimateCredits` for a big job).
   */
  async assertCanSpend(
    organizationId: string,
    source: AiKeySource,
    settings?: Record<string, any> | null,
    estimateCredits = 0,
    operationType?: string,
    /**
     * Reserve the credits in the same atomic step (parallel calls cannot overdraw): 'call' for one
     * model call (removed when it is logged), 'job' for a whole job's estimate (drawn down by the
     * credits logged). Omitted = only check (e.g. "is AI off for this org?").
     */
    reserve?: CreditReservationKind,
    /** Name of the reservation (so the caller can release it if its job fails); random when omitted. */
    reservationId?: string,
  ): Promise<void> {
    const s = await this.platform.credits();
    if (!s.enabled) return;
    // Exempt orgs are never blocked and BYOK is never charged: neither checks nor reserves.
    if ((await this.billedBy(organizationId, source)) !== 'platform') return;
    // Onboarding work Leadhood pays for runs even when the org's own credits are used up.
    if (operationType && (await this.onboardingCovers(organizationId, operationType, estimateCredits))) return;
    const n = await this.numbers(organizationId, settings);
    const left = creditBalance(n.allowance, n.used, n.topups).left;
    if (left <= 0 || (estimateCredits > 0 && left < estimateCredits)) {
      throw new AiCreditsExhaustedError(organizationId, left, estimateCredits);
    }
    if (!reserve) return;
    const amount = estimateCredits > 0 ? estimateCredits : creditsForCostUsd(DEFAULT_CALL_RESERVE_USD, s);
    const res = await this.reserve(organizationId, reserve, operationType, estimateCredits, amount, n, reservationId);
    if (res && !res.ok) {
      throw new AiCreditsExhaustedError(organizationId, Math.max(0, Math.round(res.available * 100) / 100), estimateCredits);
    }
  }

  /**
   * One Redis script: reads the used counter, the top-up balance and the other reservations,
   * refuses when nothing is left for this call, else reserves `amount`. Null when Redis fails
   * (the plain check above already ran; a Redis outage must not stop AI).
   */
  private async reserve(
    organizationId: string,
    kind: CreditReservationKind,
    operationType: string | undefined,
    need: number,
    amount: number,
    n: { period: string; allowance: number; used: number; topups: number },
    reservationId?: string,
  ) {
    try {
      const now = Date.now();
      const ttl = kind === 'job' ? JOB_RESERVATION_TTL_MS : CALL_RESERVATION_TTL_MS;
      const reply = await this.redis
        .getClient()
        .eval(
          RESERVE_CREDITS_LUA,
          3,
          creditReservationKey(organizationId),
          usedKey(organizationId, n.period),
          topupKey(organizationId),
          reservationField(kind, operationType, reservationId || randomUUID()),
          String(Math.max(0, need)),
          amount.toFixed(4),
          String(now + ttl),
          String(now),
          String(n.allowance),
          String(n.used),
          String(n.topups),
          String(JOB_RESERVATION_TTL_MS),
        );
      return parseReserveReply(reply);
    } catch (err) {
      this.logger.warn(`Credit reservation failed for ${organizationId} (checked without it): ${err}`);
      return null;
    }
  }

  /**
   * A job that reserved credits under `reservationId` failed before it spent them (e.g. a HeyGen
   * presenter preview that HeyGen refused): free the hold now instead of after its 20 min TTL, so
   * the next try does not see the credits as used up. Never throws.
   */
  async releaseReservation(
    organizationId: string,
    kind: CreditReservationKind,
    operationType: string | null | undefined,
    reservationId: string,
  ): Promise<void> {
    if (!reservationId) return;
    try {
      await this.redis.getClient().hdel(creditReservationKey(organizationId), reservationField(kind, operationType, reservationId));
    } catch (err) {
      this.logger.warn(`Credit reservation release failed for ${organizationId}: ${err}`);
    }
  }

  /**
   * A call was logged (or failed / timed out): remove its call reservation and draw the credits it
   * used down from the org's job reservations. Never throws.
   */
  async settleReservation(organizationId: string, operationType: string | null | undefined, credits: number): Promise<void> {
    try {
      await this.redis
        .getClient()
        .eval(
          SETTLE_CREDITS_LUA,
          1,
          creditReservationKey(organizationId),
          reservationOp(operationType),
          String(Math.max(0, credits || 0)),
          String(Date.now()),
        );
    } catch (err) {
      this.logger.warn(`Credit reservation settle failed for ${organizationId}: ${err}`);
    }
  }

  /**
   * After a call was logged: add its credits to the period counter, take what goes beyond the plan
   * from top-ups (oldest expiry first), and tell owners/admins at the warning level and at 0.
   */
  async record(organizationId: string, credits: number, billedBy: BilledBy): Promise<void> {
    if (!(credits > 0) || !METERED.includes(billedBy)) return;
    const plan = await this.planFor(organizationId);
    const period = this.periodOf(organizationId, plan);
    const key = usedKey(organizationId, period);
    let usedAfter: number;
    try {
      const client = this.redis.getClient();
      // Rebuild a missing counter from the log first (it already holds this call's row).
      if (!(await client.exists(key))) {
        usedAfter = await this.usedFromDb(organizationId, period);
        await client.set(key, String(usedAfter), 'EX', 40 * 24 * 3600);
      } else {
        usedAfter = parseFloat(String(await client.incrbyfloat(key, credits))) || 0;
      }
    } catch (err) {
      this.logger.warn(`Credit counter update failed for ${organizationId}: ${err}`);
      return;
    }
    if (billedBy !== 'platform') return;
    const allowance = await this.allowance(organizationId, period, plan);
    const overflow = overflowCredits(allowance, usedAfter - credits, credits);
    if (overflow > 0 || (await this.owesTopups(organizationId))) await this.takeFromTopups(organizationId, overflow);
    await this.alertIfNeeded(organizationId, period);
  }

  /**
   * A refund row (negative credits) was written to ai_usage_logs: take it off the period counter
   * so the balance shows the credits back at once. Never throws (the counter rebuilds from the log).
   */
  async unrecord(organizationId: string, credits: number, billedBy: BilledBy | string): Promise<void> {
    if (!(credits > 0) || !METERED.includes(billedBy as BilledBy)) return;
    this.spendCache.delete(organizationId);
    try {
      const plan = await this.planFor(organizationId);
      const key = usedKey(organizationId, this.periodOf(organizationId, plan));
      const client = this.redis.getClient();
      if (await client.exists(key)) await client.incrbyfloat(key, -credits);
    } catch (err) {
      this.logger.warn(`Credit counter refund failed for ${organizationId}: ${err}`);
    }
  }

  private async owesTopups(organizationId: string): Promise<boolean> {
    try {
      return !!(await this.redis.get(owedFlagKey(organizationId)));
    } catch {
      return false;
    }
  }

  /** Waits between tries of taking credits from the packs (tests set them to 0). */
  retryDelaysMs = [100, 400];

  /**
   * Take `credits` (beyond the plan) plus anything the org still owes from its top-up packs, oldest
   * expiry first. Tried 3 times; what still could not be taken goes to the owed ledger
   * (ai_credit_adjustments, period topup_owed; Redis when the database is down too). The top-up
   * balance subtracts owed credits at once, and the next deduction takes them from the packs.
   */
  async takeFromTopups(organizationId: string, credits: number): Promise<void> {
    const client = this.redis.getClient();
    let locked = false;
    try {
      locked = (await client.set(owedLockKey(organizationId), '1', 'PX', 30_000, 'NX')) === 'OK';
    } catch {
      locked = false;
    }
    try {
      // Only the lock holder settles owed credits (two settlers would both take the same amount).
      const owedDb = locked ? Math.max(0, await this.owedFromDb(organizationId).catch(() => 0)) : 0;
      const owedRedis = locked ? await this.owedFromRedis(organizationId) : 0;
      const owed = Math.max(0, owedDb + owedRedis);
      const own = Math.max(0, credits || 0);
      const total = Math.round((own + owed) * 10_000) / 10_000;
      if (total <= 0) {
        if (locked) await client.del(owedFlagKey(organizationId)).catch(() => 0);
        return;
      }
      const progress = { taken: 0 };
      let lastErr: unknown = null;
      for (let attempt = 0; ; attempt++) {
        try {
          await this.deductPacks(organizationId, total, progress);
          lastErr = null;
          break;
        } catch (err) {
          lastErr = err;
          this.logger.warn(`Top-up use failed for ${organizationId} (try ${attempt + 1}): ${err}`);
          const wait = this.retryDelaysMs[attempt];
          if (wait === undefined) break;
          if (wait > 0) await new Promise((r) => setTimeout(r, wait));
        }
      }
      const taken = progress.taken;
      // Owed credits are paid first. What this call could not take is owed only when taking failed
      // (empty packs owe nothing: the balance check let that last call through, as before).
      const settled = Math.min(owed, taken);
      const newOwed = lastErr ? Math.max(0, own - Math.max(0, taken - owed)) : 0;
      const fromRedis = Math.min(Math.max(0, owedRedis), settled);
      const netDb = Math.round((newOwed - (settled - fromRedis)) * 10_000) / 10_000;
      if (fromRedis > 0) await client.incrbyfloat(owedRedisKey(organizationId), -fromRedis).catch(() => 0);
      if (netDb !== 0) await this.writeOwed(organizationId, netDb, lastErr);
      const remaining = owed - settled + newOwed;
      if (remaining > 1e-6) {
        await client.set(owedFlagKey(organizationId), '1').catch(() => 0);
        if (newOwed > 0) this.logger.error(`Top-up credits owed by ${organizationId}: ${newOwed.toFixed(4)} (taken on the next call)`);
      } else if (locked) {
        await client.del(owedFlagKey(organizationId)).catch(() => 0);
      }
    } finally {
      if (locked) await client.del(owedLockKey(organizationId)).catch(() => 0);
      await this.redis.del(topupKey(organizationId)).catch(() => 0);
    }
  }

  /** Takes up to `total` from the packs into progress.taken (re-reads when a pack shrank under a parallel call). Throws on DB errors. */
  private async deductPacks(organizationId: string, total: number, progress: { taken: number }): Promise<void> {
    for (let pass = 0; pass < 3 && total - progress.taken > 1e-6; pass++) {
      const packs = await this.db.db
        .select({ id: aiCreditTopups.id, left: aiCreditTopups.creditsLeft })
        .from(aiCreditTopups)
        .where(
          and(
            eq(aiCreditTopups.organizationId, organizationId),
            eq(aiCreditTopups.status, 'paid'),
            gt(aiCreditTopups.creditsLeft, '0'),
            gt(aiCreditTopups.expiresAt, new Date()),
          ),
        )
        .orderBy(asc(aiCreditTopups.expiresAt), asc(aiCreditTopups.createdAt))
        .limit(5);
      if (!packs.length) return;
      let raced = false;
      for (const p of packs) {
        const need = Math.round((total - progress.taken) * 10_000) / 10_000;
        if (need <= 0) break;
        const take = Math.min(need, parseFloat(p.left) || 0);
        if (take <= 0) continue;
        const amount = take.toFixed(4);
        // Guarded: only while the pack still holds `take` (a parallel call may have used it).
        const done = await this.db.db
          .update(aiCreditTopups)
          .set({ creditsLeft: sql`${aiCreditTopups.creditsLeft} - ${amount}::numeric` })
          .where(and(eq(aiCreditTopups.id, p.id), gte(aiCreditTopups.creditsLeft, amount)))
          .returning({ id: aiCreditTopups.id });
        if (done.length) progress.taken += take;
        else raced = true;
      }
      if (!raced) return;
    }
  }

  /** Add (+) or settle (−) owed credits in the ledger; Redis when the database write fails. */
  private async writeOwed(organizationId: string, credits: number, cause: unknown): Promise<void> {
    try {
      await this.db.db.insert(aiCreditAdjustments).values({
        organizationId,
        period: TOPUP_OWED_PERIOD,
        credits: credits.toFixed(4),
        reason:
          credits > 0
            ? `Top-up credits owed: taking them from the pack failed (${String((cause as Error)?.message ?? cause ?? '').slice(0, 120)})`
            : 'Owed top-up credits taken from the pack',
        createdBy: null,
      });
    } catch (err) {
      try {
        await this.redis.getClient().incrbyfloat(owedRedisKey(organizationId), credits);
        this.logger.warn(`Owed top-up credits kept in Redis for ${organizationId} (${credits}): ${err}`);
      } catch (redisErr) {
        this.logger.error(`Owed top-up credits could not be saved for ${organizationId} (${credits}): ${err}; ${redisErr}`);
      }
    }
  }

  private async alertIfNeeded(organizationId: string, period: string): Promise<void> {
    try {
      const st = await this.status(organizationId);
      const level = st.exhausted ? 'out' : st.warning ? 'warn' : null;
      if (!level) return;
      const client = this.redis.getClient();
      const first = await client.set(alertKey(organizationId, period, level), '1', 'EX', 40 * 24 * 3600, 'NX');
      if (first !== 'OK') return;
      const action = st.upsell === 'topup' ? 'Buy more credits' : 'Upgrade your plan';
      const title = level === 'out' ? 'AI credits used up' : `${Math.round(st.balance.usedPct)}% of AI credits used`;
      const body =
        level === 'out'
          ? `AI replies, drafts and other AI work are paused until you add credits. ${action} in Settings → Plan & Billing. Everything else keeps working.`
          : `${displayCredits(st.balance.left)} AI credits left this month. ${action} in Settings → Plan & Billing so AI keeps working.`;
      const admins = await this.db.db
        .select({ userId: organizationMemberships.userId })
        .from(organizationMemberships)
        .where(
          and(
            eq(organizationMemberships.organizationId, organizationId),
            inArray(organizationMemberships.role, ['owner', 'admin']),
          ),
        );
      await Promise.all(
        admins.map((m) =>
          this.notifications.createNotification(organizationId, m.userId, title, body, 'ai_budget_alert', {
            kind: 'ai_credits',
            level,
            period,
            usedPct: st.balance.usedPct,
            upsell: st.upsell,
          }),
        ),
      );
    } catch (err) {
      this.logger.warn(`Credit alert failed for ${organizationId}: ${err}`);
    }
  }

  /** After a top-up or an adjustment: drop cached numbers and the sent alerts of this period. */
  async invalidate(organizationId: string): Promise<void> {
    this.spendCache.delete(organizationId);
    const plan = await this.planFor(organizationId);
    const period = this.periodOf(organizationId, plan);
    await Promise.all(
      [topupKey(organizationId), allowKey(organizationId, period), alertKey(organizationId, period, 'warn'), alertKey(organizationId, period, 'out')].map(
        (k) => this.redis.del(k).catch(() => 0),
      ),
    );
  }

  /** Super admin: add (+) or remove (−) credits for this period, with a reason. */
  async adjust(organizationId: string, credits: number, reason: string, userId: string | null) {
    const plan = await this.planFor(organizationId);
    const period = this.periodOf(organizationId, plan);
    await this.db.db.insert(aiCreditAdjustments).values({
      organizationId,
      period,
      credits: credits.toFixed(4),
      reason,
      createdBy: userId,
    });
    await this.invalidate(organizationId);
    return this.status(organizationId);
  }

  private readonly spendCache = new Map<string, { at: number; value: SpendSummary }>();

  /**
   * Today / this week (Monday) / this month spend in India time plus the quota, for the header
   * widget and get_ai_spend_summary. One aggregate over ai_usage_logs (org, created_at index),
   * cached 30 seconds per org. `status` comes from AiCoreService.creditStatus (key source known).
   */
  async spendSummary(organizationId: string, status: OrgCreditStatus | null): Promise<SpendSummary> {
    const hit = this.spendCache.get(organizationId);
    if (hit && Date.now() - hit.at < SPEND_CACHE_MS) return hit.value;
    const now = new Date();
    const starts = spendPeriodStarts(now);
    const sumSince = (d: Date) =>
      sql<string>`coalesce(sum(${aiUsageLogs.credits}) filter (where ${aiUsageLogs.createdAt} >= ${d.toISOString()}::timestamptz), 0)`;
    const [row] = await this.db.db
      .select({ today: sumSince(starts.dayStart), week: sumSince(starts.weekStart), month: sumSince(starts.monthStart) })
      .from(aiUsageLogs)
      .where(
        and(
          eq(aiUsageLogs.organizationId, organizationId),
          gte(aiUsageLogs.createdAt, starts.from),
          inArray(aiUsageLogs.billedBy, METERED),
        ),
      );
    const s = await this.platform.credits();
    const value = buildSpendSummary({
      status,
      spend: {
        today: parseFloat(row?.today ?? '0') || 0,
        week: parseFloat(row?.week ?? '0') || 0,
        month: parseFloat(row?.month ?? '0') || 0,
      },
      topupPlans: s.topupPlans,
      starts,
      now,
    });
    if (this.spendCache.size > 2000) this.spendCache.clear();
    this.spendCache.set(organizationId, { at: Date.now(), value });
    return value;
  }

  /** Last-30-days usage per area (service) in credits, for the customer's page. */
  async usageByArea(organizationId: string) {
    const rows = await this.db.db
      .select({
        service: aiUsageLogs.service,
        operation: aiUsageLogs.operationType,
        calls: sql<number>`count(*)::int`,
        credits: sql<string>`coalesce(sum(${aiUsageLogs.credits}), 0)`,
      })
      .from(aiUsageLogs)
      .where(
        and(
          eq(aiUsageLogs.organizationId, organizationId),
          gte(aiUsageLogs.createdAt, new Date(Date.now() - 30 * 24 * 3600 * 1000)),
          inArray(aiUsageLogs.billedBy, METERED),
        ),
      )
      .groupBy(aiUsageLogs.service, aiUsageLogs.operationType);
    return rows.map((r) => ({ ...r, credits: Math.round((parseFloat(r.credits) || 0) * 100) / 100 }));
  }

  private actionCostCache: { at: number; rows: Array<{ action: string; usdPerUse: number }> } | null = null;

  /**
   * "What things cost" for customers: average credits per action from the last 30 days on the
   * whole platform (cached 1 hour), priced with today's margin. Voice / video come from the price table.
   */
  async actionCosts(): Promise<Array<{ action: string; credits: number }>> {
    const s = await this.platform.credits();
    if (!this.actionCostCache || Date.now() - this.actionCostCache.at > 3600 * 1000) {
      const since = new Date(Date.now() - 30 * 24 * 3600 * 1000);
      const cost = sql`nullif(${aiUsageLogs.costEstimate}, '')::numeric`;
      const [turns] = await this.db.db
        .select({
          usd: sql<string>`coalesce(sum(${cost}) / nullif(count(distinct ${aiUsageLogs.turnId}), 0), 0)`,
        })
        .from(aiUsageLogs)
        .where(and(gte(aiUsageLogs.createdAt, since), sql`${aiUsageLogs.turnId} is not null`));
      const perOp = await this.db.db
        .select({
          op: aiUsageLogs.operationType,
          usd: sql<string>`coalesce(avg(${cost}), 0)`,
        })
        .from(aiUsageLogs)
        .where(
          and(
            gte(aiUsageLogs.createdAt, since),
            inArray(aiUsageLogs.operationType, ['vendor_photo_describe', 'product_image_generation', 'transcription']),
          ),
        )
        .groupBy(aiUsageLogs.operationType);
      const op = (name: string) => parseFloat(perOp.find((r) => r.op === name)?.usd ?? '0') || 0;
      this.actionCostCache = {
        at: Date.now(),
        rows: [
          { action: 'chat_reply', usdPerUse: parseFloat(turns?.usd ?? '0') || 0 },
          { action: 'photo_read', usdPerUse: op('vendor_photo_describe') },
          { action: 'ai_photo', usdPerUse: op('product_image_generation') },
          { action: 'call_transcription', usdPerUse: op('transcription') },
        ],
      };
    }
    const media = [
      { action: 'voiceover_30s', usdPerUse: mediaCostUsd(s.mediaPrices, 'elevenlabs', null, { characters: 450 }) },
      // The Studio's default Veo model (what an AI clip is made with unless the person picks another).
      { action: 'ai_video_5s', usdPerUse: mediaCostUsd(s.mediaPrices, 'gemini', DEFAULT_VEO_MODEL, { seconds: 5 }) },
    ];
    return [...this.actionCostCache.rows, ...media].map((r) => ({
      action: r.action,
      credits: Math.round(creditsForCostUsd(r.usdPerUse, s) * 10) / 10,
    }));
  }
}
