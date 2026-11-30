import { BadRequestException, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { eq, inArray } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { platformSettings } from '../../core/database/schema/platform_settings.js';
import {
  BILLING_PLANS,
  BILLING_PLANS_SETTING_KEY,
  DEFAULT_BILLING_PLANS,
  AI_CREDITS,
  applyAiCreditsSetting,
  planLossError,
  applyBillingPlanSetting,
  parseBillingPlanSetting,
  publicPlans,
} from './billing-plans.js';
import { AI_CREDITS_SETTING_KEY } from '../ai/utils/ai-credits.util.js';
import { isBillingCurrency } from './billing-currency.util.js';

const REFRESH_MS = 5 * 60 * 1000;

/**
 * Plan prices and limits a super admin sets in System Console → Plans. One saved setting feeds
 * the website pricing, Plan & Billing, Razorpay charges and the users / numbers limits.
 */
@Injectable()
export class BillingPlansService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(BillingPlansService.name);
  private timer?: ReturnType<typeof setInterval>;

  constructor(private readonly database: DatabaseService) {}

  async onModuleInit() {
    await this.reload();
    this.timer = setInterval(() => void this.reload(), REFRESH_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  private async savedSetting(): Promise<unknown> {
    const [row] = await this.database.db
      .select({ value: platformSettings.value })
      .from(platformSettings)
      .where(eq(platformSettings.key, BILLING_PLANS_SETTING_KEY))
      .limit(1);
    return row?.value ?? null;
  }

  /**
   * Reads the saved plan and AI credit settings into BILLING_PLANS / AI_CREDITS. A failed read
   * keeps what is loaded.
   */
  async reload() {
    try {
      const rows = await this.database.db
        .select({ key: platformSettings.key, value: platformSettings.value })
        .from(platformSettings)
        .where(inArray(platformSettings.key, [BILLING_PLANS_SETTING_KEY, AI_CREDITS_SETTING_KEY]));
      const byKey = new Map(rows.map((r) => [r.key, r.value]));
      applyBillingPlanSetting(byKey.get(BILLING_PLANS_SETTING_KEY) ?? null);
      applyAiCreditsSetting(byKey.get(AI_CREDITS_SETTING_KEY) ?? null);
    } catch (err: any) {
      this.logger.warn(`Could not load plan settings: ${err?.message ?? err}`);
    }
  }

  /** Website pricing: prices, limits, prices with GST and AI credits per plan. */
  async publicPlans(currency?: unknown) {
    return publicPlans(undefined, isBillingCurrency(currency) ? currency : 'INR');
  }

  /** System Console → Plans: what is in use and the shipped defaults. */
  async forSuperAdmin() {
    await this.reload();
    return {
      plans: publicPlans(),
      /** The same plans as workspaces outside India see them (US dollars, no GST). */
      plansUsd: publicPlans(undefined, 'USD'),
      defaults: DEFAULT_BILLING_PLANS,
      customized: (await this.savedSetting()) != null,
    };
  }

  /** Saves prices / limits for any of the plans; fields left out keep their current value. */
  async save(input: unknown, userId: string | null) {
    const body = input && typeof input === 'object' ? (input as Record<string, unknown>) : {};
    let next;
    try {
      next = parseBillingPlanSetting(body.plans ?? body, BILLING_PLANS);
    } catch (err) {
      throw new BadRequestException((err as Error).message);
    }
    // Never sell at a loss: a plan's AI credits must stay well under its price.
    const loss = planLossError(next, AI_CREDITS.value);
    if (loss) throw new BadRequestException(loss);
    await this.database.db
      .insert(platformSettings)
      .values({ key: BILLING_PLANS_SETTING_KEY, value: next, updatedBy: userId })
      .onConflictDoUpdate({
        target: platformSettings.key,
        set: { value: next, updatedBy: userId, updatedAt: new Date() },
      });
    applyBillingPlanSetting(next);
    return this.forSuperAdmin();
  }

  /** Back to the shipped prices and limits. */
  async reset() {
    await this.database.db.delete(platformSettings).where(eq(platformSettings.key, BILLING_PLANS_SETTING_KEY));
    applyBillingPlanSetting(null);
    return this.forSuperAdmin();
  }
}
