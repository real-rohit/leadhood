import {
  BadRequestException,
  Injectable,
  OnModuleDestroy,
  OnModuleInit,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { and, eq, like, not, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { organizations, platformSettings, users, whatsappInstances } from '../../core/database/schema/index.js';
import {
  currencyForPhones,
  currencyForTimezone,
  formatMoney,
  isBillingCurrency,
  runningPlanCurrency,
  type BillingCurrency,
} from './billing-currency.util.js';
import { resolveSubscription } from '../onboarding/subscription.util.js';
import { BillingRefundsService } from './billing-refunds.service.js';
import { PlanLimitsService, planLimitsFromSettings } from './plan-limits.service.js';
import {
  BILLING_PLANS,
  TOTAL_CYCLES,
  chargeMinor,
  isBillingInterval,
  isBillingPlanId,
  publicPlans,
  type BillingInterval,
  type BillingPlanId,
} from './billing-plans.js';
import {
  billingPatchFromRazorpay,
  changeKind,
  customChargePaise,
  type CustomPlan,
  hasLiveSubscription,
  hasPaidPeriod,
  parseOrgBilling,
  proRataRefundPaise,
  type OrgBilling,
  type PendingPlanChange,
} from './billing.util.js';
import {
  RazorpayError,
  isValidSubscriptionPayment,
  razorpayConfigured,
  razorpayEnv,
  razorpayRequest,
  type RazorpaySubscription,
} from './razorpay.client.js';

/**
 * A custom plan Leadhood made for this workspace that is waiting for its first payment:
 * the owner pays it from Plan & Billing (or the lock screen), no link needed.
 */
function customOfferOf(billing: OrgBilling | null) {
  if (!billing) return null;
  const pending = billing.pendingChange;
  if (pending?.plan === 'custom' && pending.custom && !pending.claimedAt) {
    return {
      subscriptionId: pending.subscriptionId,
      shortUrl: pending.shortUrl ?? null,
      plan: pending.custom,
      currency: pending.custom.currency ?? 'INR',
      amountWithGst: customChargePaise(pending.custom) / 100,
      replacesCurrentPlan: true,
    };
  }
  if (billing.plan === 'custom' && billing.custom && billing.status === 'created') {
    return {
      subscriptionId: billing.subscriptionId,
      shortUrl: billing.shortUrl,
      plan: billing.custom,
      currency: billing.custom.currency ?? 'INR',
      amountWithGst: customChargePaise(billing.custom) / 100,
      replacesCurrentPlan: false,
    };
  }
  return null;
}

/** platform_settings key: Razorpay plan ids per key/plan/interval/amount. */
const PLAN_IDS_KEY = 'razorpay_plans';

/**
 * Leadhood plan billing on our own Razorpay account. The org's Razorpay subscription
 * lives in settings.billing; paying moves settings.subscription to the plan with a
 * paidUntil date, so access follows payments (see resolveSubscription).
 */
@Injectable()
export class BillingService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(BillingService.name);

  private timer?: ReturnType<typeof setInterval>;

  constructor(
    private readonly database: DatabaseService,
    private readonly planLimits: PlanLimitsService,
    private readonly refunds: BillingRefundsService,
    @Optional() private readonly events?: EventEmitter2,
  ) {}

  onModuleInit() {
    if (process.env.DISABLE_BACKGROUND_WORKERS === 'true' || process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => void this.sendDueCancellations(), 60 * 60 * 1000);
    this.timer.unref();
    void this.sendDueCancellations();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  private get db() {
    return this.database.db;
  }

  private async orgSettings(organizationId: string): Promise<Record<string, any>> {
    const [org] = await this.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    if (!org) throw new NotFoundException('Organization not found');
    return (org.settings || {}) as Record<string, any>;
  }

  async status(organizationId: string) {
    const settings = await this.orgSettings(organizationId);
    const billing = parseOrgBilling(settings.billing);
    const customOffer = customOfferOf(billing);
    const currency = await this.currencyFor(organizationId, settings);
    return {
      configured: razorpayConfigured(),
      /** INR (India, GST added) or USD (every other country, no GST added). */
      currency,
      /** Public key id, for Razorpay Checkout in the browser. */
      keyId: razorpayEnv().keyId || null,
      // A plan Leadhood made for this workspace replaces the plans on sale.
      plans: customOffer ? [] : publicPlans(undefined, currency),
      subscription: resolveSubscription(settings),
      billing,
      customOffer,
      limits: planLimitsFromSettings(settings),
      usage: await this.planLimits.usage(organizationId),
    };
  }

  /**
   * The currency this workspace pays in. Until one is saved it is worked out from the country of
   * the workspace's own WhatsApp numbers, else its timezone; the first time either is known it is
   * saved (a running plan's own currency always comes first), so a later change cannot move the workspace to the other price list (only a Leadhood
   * super admin can: setCurrency). With no signal at all it is INR and nothing is saved yet.
   */
  private async currencyFor(organizationId: string, settings: Record<string, any>): Promise<BillingCurrency> {
    // A running plan is changed and resumed in its own currency: show that list.
    const running = runningPlanCurrency(settings.billing);
    if (running) return running;
    if (isBillingCurrency(settings.billingCurrency)) return settings.billingCurrency;
    const numbers = await this.db
      .select({ phone: whatsappInstances.phoneNumber })
      .from(whatsappInstances)
      .where(
        and(
          eq(whatsappInstances.organizationId, organizationId),
          not(like(whatsappInstances.providerInstanceId, 'playground_instance_%')),
        ),
      )
      .catch(() => [] as Array<{ phone: string | null }>);
    const known =
      currencyForPhones(numbers.map((n) => n.phone)) ??
      currencyForTimezone(settings.timezone || settings.businessHours?.timezone);
    if (!known) return 'INR';
    await this.db
      .update(organizations)
      .set({
        settings: sql`jsonb_set(COALESCE(${organizations.settings}, '{}'::jsonb), '{billingCurrency}', to_jsonb(${known}::text), true)`,
      })
      .where(sql`${organizations.id} = ${organizationId} AND ${organizations.settings}->>'billingCurrency' IS NULL`)
      .catch((e: any) => this.logger.warn(`Could not save billing currency for ${organizationId}: ${e.message}`));
    return known;
  }

  /** System Console (super admin): which price list a workspace pays from. */
  async setCurrency(organizationId: string, currencyRaw: unknown) {
    if (!isBillingCurrency(currencyRaw)) throw new BadRequestException('currency must be INR or USD');
    const settings = await this.orgSettings(organizationId);
    const billing = parseOrgBilling(settings.billing);
    // Also while a cancelled plan is still inside its paid period: it can be resumed in its own currency.
    const running = runningPlanCurrency(billing);
    if (running && running !== currencyRaw) {
      throw new BadRequestException(
        'This workspace has a running plan in the other currency. Cancel it first; the new currency applies to the next plan.',
      );
    }
    await this.db
      .update(organizations)
      .set({
        settings: sql`jsonb_set(COALESCE(${organizations.settings}, '{}'::jsonb), '{billingCurrency}', to_jsonb(${currencyRaw}::text), true)`,
        updatedAt: new Date(),
      })
      .where(eq(organizations.id, organizationId));
    return this.status(organizationId);
  }

  private requireConfigured() {
    if (!razorpayConfigured()) {
      throw new ServiceUnavailableException('Online payment is not set up yet. Contact Leadhood.');
    }
  }

  /** Razorpay plan for this price, created once and remembered. */
  private async planId(plan: BillingPlanId, interval: BillingInterval, currency: BillingCurrency): Promise<string> {
    const amount = chargeMinor(plan, interval, currency);
    // Rupee keys keep their old shape, so plans made before US dollar prices are still found.
    const cacheKey = `${razorpayEnv().keyId}:${plan}:${interval}:${amount}${currency === 'INR' ? '' : `:${currency}`}`;
    const [row] = await this.db
      .select({ value: platformSettings.value })
      .from(platformSettings)
      .where(eq(platformSettings.key, PLAN_IDS_KEY))
      .limit(1);
    const cached = (row?.value as Record<string, string> | undefined)?.[cacheKey];
    if (cached) return cached;

    const p = BILLING_PLANS[plan];
    const created = await razorpayRequest<{ id: string }>('POST', '/plans', {
      period: interval,
      interval: 1,
      item: {
        name: `Leadhood ${p.name} (${interval})`,
        amount,
        currency,
        description: currency === 'INR' ? `${p.name} plan, ${interval}, includes 18% GST` : `${p.name} plan, ${interval}`,
      },
      notes: { plan, interval, currency },
    });
    await this.db
      .insert(platformSettings)
      .values({ key: PLAN_IDS_KEY, value: { [cacheKey]: created.id } })
      .onConflictDoUpdate({
        target: platformSettings.key,
        set: {
          value: sql`${platformSettings.value} || ${JSON.stringify({ [cacheKey]: created.id })}::jsonb`,
          updatedAt: new Date(),
        },
      });
    return created.id;
  }

  private async save(
    organizationId: string,
    billing: OrgBilling,
    subscription?: Record<string, unknown>,
  ) {
    const billingJson = JSON.stringify({ billing });
    const wasActive =
      subscription?.status === 'active' &&
      resolveSubscription(await this.orgSettings(organizationId)).status === 'active';
    const base = subscription
      ? sql`COALESCE(${organizations.settings}, '{}'::jsonb) || ${billingJson}::jsonb || jsonb_build_object('subscription', COALESCE(${organizations.settings}->'subscription', '{}'::jsonb) || ${JSON.stringify(subscription)}::jsonb)`
      : sql`COALESCE(${organizations.settings}, '{}'::jsonb) || ${billingJson}::jsonb`;
    // The first paid activation is remembered (kept across plan changes).
    const settings =
      subscription?.status === 'active'
        ? sql`${base} || jsonb_build_object('billingHistory', COALESCE(${organizations.settings}->'billingHistory', '{}'::jsonb) || jsonb_build_object('firstPaidAt', COALESCE(${organizations.settings}->'billingHistory'->'firstPaidAt', to_jsonb(${new Date().toISOString()}::text))))`
        : base;
    await this.db
      .update(organizations)
      .set({ settings, updatedAt: new Date() })
      .where(eq(organizations.id, organizationId));
    if (subscription?.status === 'active' && !wasActive) {
      // First payment (or back after a lapse): sales funnel marks the lead paid, owner gets next steps.
      this.events?.emit('billing.activated', {
        organizationId,
        plan: billing.plan === 'custom' ? (billing.custom?.name ?? 'custom') : billing.plan,
        interval: billing.interval ?? null,
      });
    }
  }

  /** Every Razorpay subscription made for the workspace (refunds look up their payments). */
  private async rememberSubscription(organizationId: string, subscriptionId: string) {
    await this.db
      .update(organizations)
      .set({
        settings: sql`COALESCE(${organizations.settings}, '{}'::jsonb) || jsonb_build_object('billingHistory', COALESCE(${organizations.settings}->'billingHistory', '{}'::jsonb) || jsonb_build_object('subscriptionIds', COALESCE(${organizations.settings}->'billingHistory'->'subscriptionIds', '[]'::jsonb) || to_jsonb(${subscriptionId}::text)))`,
      })
      .where(eq(organizations.id, organizationId));
  }

  /** Starts a Razorpay subscription; the page opens Razorpay Checkout with it. */
  async checkout(organizationId: string, userId: string | null, planRaw: unknown, intervalRaw: unknown) {
    this.requireConfigured();
    if (!isBillingPlanId(planRaw)) throw new BadRequestException('plan must be starter, growth or business');
    if (!isBillingInterval(intervalRaw)) throw new BadRequestException('interval must be monthly or yearly');
    const settings = await this.orgSettings(organizationId);
    const current = parseOrgBilling(settings.billing);
    if (customOfferOf(current)) {
      throw new BadRequestException('Leadhood made a plan for your workspace. Pay that plan, or contact Leadhood to change it.');
    }
    if (hasPaidPeriod(current)) {
      return this.changePlan(organizationId, userId, current!, planRaw, intervalRaw);
    }
    if (hasLiveSubscription(current)) {
      // Mandate set up, first charge not confirmed yet.
      throw new BadRequestException('Your payment is still being confirmed. Press Refresh in a minute.');
    }
    await this.assertPlanFits(organizationId, planRaw);
    const currency = await this.currencyFor(organizationId, settings);

    const sub = await this.wrap(async () =>
      razorpayRequest<RazorpaySubscription>('POST', '/subscriptions', {
        plan_id: await this.planId(planRaw, intervalRaw, currency),
        total_count: TOTAL_CYCLES[intervalRaw],
        customer_notify: 1,
        notes: { organizationId, plan: planRaw, interval: intervalRaw, currency },
      }),
    );
    await this.rememberSubscription(organizationId, sub.id);
    const billing: OrgBilling = {
      provider: 'razorpay',
      subscriptionId: sub.id,
      plan: planRaw,
      interval: intervalRaw,
      currency,
      status: sub.status,
      currentPeriodEnd: null,
      cancelAtPeriodEnd: false,
      shortUrl: sub.short_url ?? null,
      updatedAt: new Date().toISOString(),
    };
    await this.save(organizationId, billing);
    return this.checkoutOptions(userId, sub, planRaw, intervalRaw, currency, { kind: 'new' });
  }

  private async checkoutOptions(
    userId: string | null,
    sub: RazorpaySubscription,
    plan: BillingPlanId,
    interval: BillingInterval,
    currency: BillingCurrency,
    change: { kind: 'new' | 'upgrade' | 'scheduled'; startsAt?: string | null; refundEstimate?: number },
  ) {
    const [user] = userId
      ? await this.db
          .select({ name: users.name, email: users.email })
          .from(users)
          .where(eq(users.id, userId))
          .limit(1)
      : [];
    const p = BILLING_PLANS[plan];
    return {
      keyId: razorpayEnv().keyId,
      subscriptionId: sub.id,
      shortUrl: sub.short_url ?? null,
      name: 'Leadhood',
      description: `${p.name} plan (${interval})`,
      currency,
      /** The amount charged: with GST in rupees, the plain price in US dollars. */
      amountWithGst: chargeMinor(plan, interval, currency) / 100,
      prefill: { name: user?.name ?? '', email: user?.email ?? '' },
      kind: change.kind,
      startsAt: change.startsAt ?? null,
      refundEstimate: change.refundEstimate ?? 0,
    };
  }

  /**
   * Plan change while paid days remain. Upgrades (bigger plan, or monthly → yearly) start now
   * and the unused part of the old payment is refunded; others start when the paid period ends.
   */
  private async changePlan(
    organizationId: string,
    userId: string | null,
    current: OrgBilling,
    plan: BillingPlanId,
    interval: BillingInterval,
  ) {
    // A plan change stays in the currency the workspace already pays in.
    const currency: BillingCurrency = current.currency ?? 'INR';
    const kind = changeKind(current, { plan, interval, currency });
    if (kind === 'same' && !current.cancelAtPeriodEnd) {
      throw new BadRequestException('This workspace is already on this plan.');
    }
    const immediate = kind === 'upgrade';
    await this.assertPlanFits(organizationId, plan);
    const startsAt = immediate ? null : current.currentPeriodEnd;
    const sub = await this.wrap(async () =>
      razorpayRequest<RazorpaySubscription>('POST', '/subscriptions', {
        plan_id: await this.planId(plan, interval, currency),
        total_count: TOTAL_CYCLES[interval],
        customer_notify: 1,
        ...(startsAt && { start_at: Math.floor(new Date(startsAt).getTime() / 1000) }),
        notes: { organizationId, plan, interval, currency, replaces: current.subscriptionId },
      }),
    );
    await this.rememberSubscription(organizationId, sub.id);
    const pendingChange: PendingPlanChange = {
      subscriptionId: sub.id,
      plan,
      interval,
      currency,
      kind: immediate ? 'upgrade' : 'scheduled',
      startsAt,
      createdAt: new Date().toISOString(),
    };
    await this.save(organizationId, { ...current, pendingChange, updatedAt: new Date().toISOString() });
    const refundEstimate = immediate ? (await this.refundablePaise(current)) / 100 : 0;
    return this.checkoutOptions(userId, sub, plan, interval, currency, {
      kind: pendingChange.kind,
      startsAt,
      refundEstimate,
    });
  }

  /**
   * System Console (super admin): a plan priced for one workspace, as a Razorpay payment link.
   * With a paid plan running, it replaces that plan once paid and the unused days are refunded.
   */
  async createCustomPlanLink(
    organizationId: string,
    input: {
      name?: unknown;
      price?: unknown;
      interval?: unknown;
      users?: unknown;
      whatsappNumbers?: unknown;
      /** INR (price before GST) or USD (no GST added). Left out = the workspace's currency. */
      currency?: unknown;
    },
  ) {
    this.requireConfigured();
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    const price = Number(input.price);
    const limit = (v: unknown) => {
      if (v === null || v === undefined || v === '') return null;
      const n = Number(v);
      if (!Number.isInteger(n) || n < 1) throw new BadRequestException('Limits must be whole numbers (or empty for no limit)');
      return n;
    };
    if (!name) throw new BadRequestException('Give the plan a name');
    if (!Number.isFinite(price) || price < 1) throw new BadRequestException('Price must be at least 1');
    if (input.currency != null && input.currency !== '' && !isBillingCurrency(input.currency)) {
      throw new BadRequestException('currency must be INR or USD');
    }
    if (!isBillingInterval(input.interval)) throw new BadRequestException('interval must be monthly or yearly');
    const settings = await this.orgSettings(organizationId);
    const currency: BillingCurrency = isBillingCurrency(input.currency)
      ? input.currency
      : await this.currencyFor(organizationId, settings);
    const custom: CustomPlan = {
      name,
      price: Math.round(price * 100) / 100,
      currency,
      interval: input.interval,
      users: limit(input.users),
      whatsappNumbers: limit(input.whatsappNumbers),
    };
    const amount = customChargePaise(custom);

    const current = parseOrgBilling(settings.billing);
    const replaces = hasPaidPeriod(current) ? current! : null;
    const sub = await this.wrap(async () => {
      const plan = await razorpayRequest<{ id: string }>('POST', '/plans', {
        period: custom.interval,
        interval: 1,
        item: {
          name: `Leadhood ${custom.name}`,
          amount,
          currency,
          description: currency === 'INR' ? `${custom.name}, includes 18% GST` : custom.name,
        },
        notes: { plan: 'custom', organizationId, currency },
      });
      return razorpayRequest<RazorpaySubscription>('POST', '/subscriptions', {
        plan_id: plan.id,
        total_count: TOTAL_CYCLES[custom.interval],
        customer_notify: 1,
        notes: {
          organizationId,
          plan: 'custom',
          interval: custom.interval,
          currency,
          ...(replaces && { replaces: replaces.subscriptionId }),
        },
      });
    });
    await this.rememberSubscription(organizationId, sub.id);

    const now = new Date().toISOString();
    if (replaces) {
      const pendingChange: PendingPlanChange = {
        subscriptionId: sub.id,
        plan: 'custom',
        custom,
        interval: custom.interval,
        currency,
        kind: 'upgrade',
        startsAt: null,
        createdAt: now,
        shortUrl: sub.short_url ?? null,
      };
      await this.save(organizationId, { ...replaces, pendingChange, updatedAt: now });
    } else {
      await this.save(organizationId, {
        provider: 'razorpay',
        subscriptionId: sub.id,
        plan: 'custom',
        custom,
        interval: custom.interval,
        currency,
        status: sub.status,
        currentPeriodEnd: null,
        cancelAtPeriodEnd: false,
        shortUrl: sub.short_url ?? null,
        updatedAt: now,
      });
    }
    return {
      paymentLink: sub.short_url ?? null,
      subscriptionId: sub.id,
      plan: custom,
      currency,
      amountWithGst: amount / 100,
      replacesCurrentPlan: !!replaces,
    };
  }

  /** A plan must fit the members and numbers the workspace already has (else Business, via sales). */
  private async assertPlanFits(organizationId: string, plan: BillingPlanId) {
    const usage = await this.planLimits.usage(organizationId);
    const target = BILLING_PLANS[plan];
    const users = usage.users + usage.pendingInvites;
    if (users > target.users || usage.whatsappNumbers > target.whatsappNumbers) {
      throw new BadRequestException(
        `${target.name} allows ${target.users} users and ${target.whatsappNumbers} WhatsApp number(s); this workspace has ${users} users (with invites) and ${usage.whatsappNumbers} numbers. Choose a bigger plan, remove some, or talk to Leadhood about Business.`,
      );
    }
  }

  /** Unused part of the last payment on this subscription, in paise. */
  private async refundablePaise(billing: OrgBilling): Promise<number> {
    const paymentId = await this.lastPaymentId(billing);
    if (!paymentId) return 0;
    billing.lastPaymentId = paymentId;
    try {
      const payment = await razorpayRequest<{ amount: number; amount_refunded?: number }>(
        'GET',
        `/payments/${paymentId}`,
      );
      let { currentPeriodStart: start, currentPeriodEnd: end } = billing;
      if (!start || !end) {
        // Older records kept only the end date; Razorpay has both.
        const sub = await razorpayRequest<RazorpaySubscription>('GET', `/subscriptions/${billing.subscriptionId}`);
        start = sub.current_start ? new Date(sub.current_start * 1000).toISOString() : null;
        end = sub.current_end ? new Date(sub.current_end * 1000).toISOString() : end;
      }
      const left = payment.amount - (payment.amount_refunded ?? 0);
      return Math.min(left, proRataRefundPaise(payment.amount, start, end));
    } catch (e: any) {
      this.logger.warn(`Refund estimate failed for ${billing.lastPaymentId}: ${e.message}`);
      return 0;
    }
  }

  /**
   * The payment that paid the current period. Saved when it comes with the checkout or the
   * webhook; otherwise (activated by Refresh or a payment link) read from the subscription's invoices.
   */
  private async lastPaymentId(billing: OrgBilling): Promise<string | null> {
    if (billing.lastPaymentId) return billing.lastPaymentId;
    try {
      const invoices = await razorpayRequest<{ items?: Array<{ payment_id?: string | null; status?: string; paid_at?: number | null }> }>(
        'GET',
        `/invoices?subscription_id=${billing.subscriptionId}`,
      );
      const paid = (invoices.items ?? [])
        .filter((i) => i.status === 'paid' && i.payment_id)
        .sort((x, y) => (y.paid_at ?? 0) - (x.paid_at ?? 0));
      return paid[0]?.payment_id ?? null;
    } catch (e: any) {
      this.logger.warn(`Invoices lookup failed for ${billing.subscriptionId}: ${e.message}`);
      return null;
    }
  }

  /** Marks the pending change as taken; false when a webhook or the checkout return already did. */
  private async claimPendingChange(organizationId: string, subscriptionId: string): Promise<boolean> {
    const rows = await this.db
      .update(organizations)
      .set({
        settings: sql`jsonb_set(${organizations.settings}, '{billing,pendingChange,claimedAt}', to_jsonb(${new Date().toISOString()}::text))`,
      })
      .where(
        sql`${organizations.id} = ${organizationId}
          AND ${organizations.settings}->'billing'->'pendingChange'->>'subscriptionId' = ${subscriptionId}
          AND ${organizations.settings}->'billing'->'pendingChange'->>'claimedAt' IS NULL`,
      )
      .returning({ id: organizations.id });
    return rows.length > 0;
  }

  /**
   * The new subscription of a plan change moved on. Upgrade: once paid, stop the old one now and
   * refund its unused days. Scheduled: once the mandate is set, stop the old one at period end;
   * when the new one starts charging, it becomes the org's subscription.
   */
  private async applyPendingChange(
    organizationId: string,
    current: OrgBilling,
    sub: RazorpaySubscription,
    paymentId: string | null,
  ) {
    const pending = current.pendingChange!;
    if (pending.kind === 'scheduled' && sub.status === 'authenticated') {
      if (!current.razorpayCancelSent && ['authenticated', 'active', 'pending'].includes(current.status)) {
        await this.wrap(() =>
          razorpayRequest('POST', `/subscriptions/${current.subscriptionId}/cancel`, { cancel_at_cycle_end: 1 }),
        );
      }
      await this.save(organizationId, {
        ...current,
        cancelAtPeriodEnd: true,
        razorpayCancelSent: true,
        updatedAt: new Date().toISOString(),
      });
      return;
    }
    if (sub.status !== 'active') return;
    if (!(await this.claimPendingChange(organizationId, sub.id))) return;

    let lastRefund: Record<string, unknown> | null = null;
    if (pending.kind === 'upgrade') {
      if (['authenticated', 'active', 'pending'].includes(current.status)) {
        try {
          await razorpayRequest('POST', `/subscriptions/${current.subscriptionId}/cancel`, { cancel_at_cycle_end: 0 });
        } catch (e: any) {
          this.logger.error(`Upgrade: could not cancel old subscription ${current.subscriptionId}: ${e.message}`);
        }
      }
      const amount = await this.refundablePaise(current);
      if (amount >= 100 && current.lastPaymentId) {
        try {
          const refund = await razorpayRequest<{ id: string }>('POST', `/payments/${current.lastPaymentId}/refund`, {
            amount,
            notes: { reason: 'Plan upgrade: unused days', organizationId, newSubscription: sub.id },
          });
          lastRefund = { id: refund.id, amount: amount / 100, paymentId: current.lastPaymentId, at: new Date().toISOString() };
        } catch (e: any) {
          this.logger.error(`Upgrade refund failed for ${current.lastPaymentId} (${formatMoney(amount / 100, current.currency ?? 'INR')}): ${e.message}`);
          lastRefund = { failed: true, amount: amount / 100, paymentId: current.lastPaymentId, at: new Date().toISOString() };
        }
      }
    }
    const next: OrgBilling = {
      provider: 'razorpay',
      subscriptionId: sub.id,
      plan: pending.plan,
      custom: pending.custom ?? null,
      interval: pending.interval,
      currency: pending.currency ?? pending.custom?.currency ?? current.currency ?? 'INR',
      status: sub.status,
      currentPeriodStart: null,
      currentPeriodEnd: null,
      cancelAtPeriodEnd: false,
      shortUrl: sub.short_url ?? null,
      lastPaymentId: paymentId,
      pendingChange: null,
      ...(lastRefund && { lastRefund }),
      updatedAt: new Date().toISOString(),
    } as OrgBilling;
    const patch = billingPatchFromRazorpay(sub, next, { paymentId });
    await this.save(organizationId, patch.billing, patch.subscription);
    this.logger.log(`Plan change ${pending.kind} → ${pending.plan}/${pending.interval} for org ${organizationId}`);
  }

  /** Checkout success: check Razorpay's signature, then read the subscription and switch the plan on. */
  async verify(
    organizationId: string,
    body: { razorpay_payment_id?: unknown; razorpay_subscription_id?: unknown; razorpay_signature?: unknown },
  ) {
    this.requireConfigured();
    const paymentId = String(body.razorpay_payment_id ?? '');
    const subscriptionId = String(body.razorpay_subscription_id ?? '');
    const signature = String(body.razorpay_signature ?? '');
    if (!isValidSubscriptionPayment(paymentId, subscriptionId, signature, razorpayEnv().keySecret)) {
      throw new BadRequestException('Payment could not be verified');
    }
    const billing = parseOrgBilling((await this.orgSettings(organizationId)).billing);
    if (billing?.pendingChange?.subscriptionId === subscriptionId) {
      const sub = await this.wrap(() =>
        razorpayRequest<RazorpaySubscription>('GET', `/subscriptions/${subscriptionId}`),
      );
      await this.applyPendingChange(organizationId, billing, sub, paymentId);
      return this.status(organizationId);
    }
    if (!billing || billing.subscriptionId !== subscriptionId) {
      throw new BadRequestException('This payment is not for this workspace');
    }
    await this.sync(organizationId, billing, paymentId);
    return this.status(organizationId);
  }

  /** Reads the subscription from Razorpay again (after a payment link, or if a webhook was missed). */
  async refresh(organizationId: string) {
    this.requireConfigured();
    const billing = parseOrgBilling((await this.orgSettings(organizationId)).billing);
    if (billing) await this.sync(organizationId, billing, null);
    const after = parseOrgBilling((await this.orgSettings(organizationId)).billing);
    if (after?.pendingChange && !after.pendingChange.claimedAt) {
      const sub = await this.wrap(() =>
        razorpayRequest<RazorpaySubscription>('GET', `/subscriptions/${after.pendingChange!.subscriptionId}`),
      );
      await this.applyPendingChange(organizationId, after, sub, null);
    }
    return this.status(organizationId);
  }

  /** Stops renewals; the plan keeps working until the paid period ends. */
  async cancel(organizationId: string) {
    this.requireConfigured();
    let billing = parseOrgBilling((await this.orgSettings(organizationId)).billing);
    if (billing?.pendingChange) {
      // A plan change that was waiting (for payment or for the period to end) is dropped too.
      await razorpayRequest('POST', `/subscriptions/${billing.pendingChange.subscriptionId}/cancel`, {
        cancel_at_cycle_end: 0,
      }).catch((e: any) => this.logger.warn(`Dropping pending change: ${e.message}`));
      billing = { ...billing, pendingChange: null };
      await this.save(organizationId, billing);
      if (!hasLiveSubscription(billing)) return this.status(organizationId);
    }
    if (!billing || !hasLiveSubscription(billing)) {
      throw new BadRequestException('There is no active plan to cancel');
    }
    // Cancelled now in Leadhood; Razorpay is told shortly before renewal (sendDueCancellations),
    // so Resume until then needs no new payment.
    const cancelled: OrgBilling = {
      ...billing,
      cancelAtPeriodEnd: true,
      cancelRequestedAt: new Date().toISOString(),
      razorpayCancelSent: false,
      updatedAt: new Date().toISOString(),
    };
    await this.save(organizationId, cancelled);
    if (this.cancelIsDue(cancelled)) await this.sendCancel(organizationId, cancelled);
    return this.status(organizationId);
  }

  /** Renewal is less than a day away (or unknown): Razorpay must be told now. */
  private cancelIsDue(billing: OrgBilling, now = new Date()): boolean {
    if (!billing.currentPeriodEnd) return true;
    return new Date(billing.currentPeriodEnd).getTime() - now.getTime() < 26 * 60 * 60 * 1000;
  }

  private async sendCancel(organizationId: string, billing: OrgBilling) {
    try {
      await razorpayRequest('POST', `/subscriptions/${billing.subscriptionId}/cancel`, { cancel_at_cycle_end: 1 });
    } catch (e: any) {
      // Already cancelled or finished at Razorpay counts as done.
      if (!/cancel|completed|expired/i.test(e.message)) {
        this.logger.error(`Cancel at Razorpay failed for ${billing.subscriptionId}: ${e.message}`);
        return;
      }
    }
    await this.save(organizationId, { ...billing, razorpayCancelSent: true, updatedAt: new Date().toISOString() });
  }

  /** Hourly: cancels made in Leadhood reach Razorpay about a day before the renewal. */
  async sendDueCancellations() {
    if (!razorpayConfigured()) return;
    try {
      const rows = await this.db
        .select({ id: organizations.id, billing: sql<unknown>`${organizations.settings}->'billing'` })
        .from(organizations)
        .where(
          sql`${organizations.settings}->'billing'->>'cancelAtPeriodEnd' = 'true' AND COALESCE(${organizations.settings}->'billing'->>'razorpayCancelSent', 'false') = 'false'`,
        );
      for (const row of rows) {
        const billing = parseOrgBilling(row.billing);
        if (billing && this.cancelIsDue(billing)) await this.sendCancel(row.id, billing);
      }
    } catch (e: any) {
      this.logger.error(`sendDueCancellations: ${e.message}`);
    }
  }

  /**
   * Undo a cancel while the plan still runs. Before Razorpay was told: nothing to pay. After: a new
   * subscription starts when the paid period ends (the owner approves the mandate, no charge now).
   */
  async resume(organizationId: string, userId: string | null) {
    this.requireConfigured();
    const billing = parseOrgBilling((await this.orgSettings(organizationId)).billing);
    if (!billing?.cancelAtPeriodEnd || !hasPaidPeriod(billing)) {
      throw new BadRequestException('There is no cancelled plan to resume.');
    }
    if (!billing.razorpayCancelSent) {
      await this.save(organizationId, {
        ...billing,
        cancelAtPeriodEnd: false,
        cancelRequestedAt: null,
        updatedAt: new Date().toISOString(),
      });
      return { resumed: true as const, status: await this.status(organizationId) };
    }
    if (billing.plan === 'custom') {
      throw new BadRequestException('To continue this custom plan, contact Leadhood.');
    }
    const checkout = await this.changePlan(organizationId, userId, billing, billing.plan, billing.interval);
    return { resumed: false as const, checkout };
  }

  private async sync(organizationId: string, billing: OrgBilling, paymentId: string | null) {
    const sub = await this.wrap(() =>
      razorpayRequest<RazorpaySubscription>('GET', `/subscriptions/${billing.subscriptionId}`),
    );
    const patch = billingPatchFromRazorpay(sub, billing, { paymentId });
    await this.save(organizationId, patch.billing, patch.subscription);
  }

  /** Tell the invoice module a plan payment went through (GST invoice + email). Never throws. */
  private paymentCaptured(
    organizationId: string,
    sub: RazorpaySubscription,
    payment: { id?: string; amount?: number; email?: string },
    custom: { name?: string } | null,
  ) {
    const custom_ = sub.notes?.plan === 'custom';
    const planId = sub.notes?.plan as BillingPlanId | undefined;
    const name = custom_ ? custom?.name || 'Custom plan' : (planId && BILLING_PLANS[planId]?.name) || 'Leadhood';
    const interval = sub.notes?.interval === 'yearly' ? 'yearly' : 'monthly';
    const day = (s?: number | null) =>
      s ? new Date(s * 1000).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }) : null;
    const from = day(sub.current_start);
    const to = day(sub.current_end);
    const period = from && to ? `, ${from} to ${to}` : '';
    try {
      this.events?.emit('billing.payment.captured', {
        organizationId,
        paymentId: payment.id,
        amountPaise: Number(payment.amount),
        currency: sub.notes?.currency === 'USD' ? 'USD' : 'INR',
        kind: custom_ ? 'custom' : 'plan',
        description: `Leadhood ${name} plan subscription, ${interval}${period}`,
        payerEmail: payment.email ?? null,
      });
    } catch (e: any) {
      this.logger.warn(`Invoice event failed for ${payment.id}: ${e.message}`);
    }
  }

  /** The workspace whose billing (or billing history) holds this Razorpay subscription id. */
  private async orgIdForSubscription(subscriptionId: string): Promise<string | null> {
    const [row] = await this.db
      .select({ id: organizations.id })
      .from(organizations)
      .where(
        sql`${organizations.settings}->'billing'->>'subscriptionId' = ${subscriptionId}
          OR ${organizations.settings}->'billingHistory'->'subscriptionIds' @> jsonb_build_array(${subscriptionId}::text)`,
      )
      .limit(1);
    return row?.id ?? null;
  }

  /** Webhook: subscription.* events (and the payment that came with them). */
  async handleWebhook(payload: any) {
    // One-time payment links (AI credit top-ups) are handled by AiTopupsService; awaited so a
    // failure answers 500 and Razorpay retries.
    if (typeof payload?.event === 'string' && payload.event.startsWith('payment_link.')) {
      await this.events?.emitAsync('razorpay.payment_link', payload);
      return { ok: true, paymentLink: true };
    }
    const sub = payload?.payload?.subscription?.entity as RazorpaySubscription | undefined;
    if (!sub?.id) return { ignored: 'no subscription' };
    let organizationId: string | undefined = sub.notes?.organizationId;
    let settings: Record<string, any> | null = null;
    try {
      if (organizationId) settings = await this.orgSettings(organizationId);
    } catch {
      settings = null;
    }
    if (!settings) {
      // The id in the notes is gone (e.g. a workspace re-created after a server move): the workspace
      // that saved this subscription id owns it.
      const owner = await this.orgIdForSubscription(sub.id);
      if (!owner) return { ignored: organizationId ? 'unknown organization' : 'no organization' };
      organizationId = owner;
      settings = await this.orgSettings(owner);
    }
    if (!organizationId || !settings) return { ignored: 'no organization' };
    const billing = parseOrgBilling(settings.billing);
    const payment = payload?.payload?.payment?.entity as { id?: string; amount?: number; email?: string } | undefined;
    const paymentId = payment?.id ?? null;
    const charged = payload?.event === 'subscription.charged' && !!paymentId && Number(payment?.amount) > 0;
    if (billing?.pendingChange?.subscriptionId === sub.id) {
      await this.applyPendingChange(organizationId, billing, sub, paymentId);
      if (charged) this.paymentCaptured(organizationId, sub, payment!, billing.pendingChange.custom ?? null);
      return { ok: true, change: billing.pendingChange.kind };
    }
    if (!billing || billing.subscriptionId !== sub.id) {
      // An old or abandoned subscription; the org has moved on.
      return { ignored: 'not the current subscription' };
    }
    if (payload?.event === 'subscription.charged' && billing.cancelAtPeriodEnd && paymentId) {
      // Renewed although the owner had cancelled (the cancel did not reach Razorpay in time):
      // give the money back, stop it now, and keep the old end date.
      await this.refunds.refundPayment(organizationId, paymentId, 'Charged after the plan was cancelled');
      await razorpayRequest('POST', `/subscriptions/${sub.id}/cancel`, { cancel_at_cycle_end: 0 }).catch(() => undefined);
      await this.save(organizationId, { ...billing, razorpayCancelSent: true, updatedAt: new Date().toISOString() });
      return { ok: true, refunded: paymentId };
    }
    const patch = billingPatchFromRazorpay(sub, billing, { paymentId });
    await this.save(organizationId, patch.billing, patch.subscription);
    if (payload?.event === 'subscription.charged') {
      const refunded = await this.refunds.refundDuplicates(organizationId, sub.id).catch((e: any) => {
        this.logger.warn(`Double-charge check failed for ${sub.id}: ${e.message}`);
        return [] as string[];
      });
      // A double charge given back gets no invoice.
      if (charged && !(refunded ?? []).includes(paymentId!)) this.paymentCaptured(organizationId, sub, payment!, billing.custom ?? null);
    }
    this.logger.log(`Razorpay ${payload?.event} → org ${organizationId} subscription ${sub.id} (${sub.status})`);
    return { ok: true };
  }

  private async wrap<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof RazorpayError) {
        this.logger.warn(`Razorpay: ${e.message}`);
        throw e.status === 503
          ? new ServiceUnavailableException(e.message)
          : new BadRequestException(`Razorpay: ${e.message}`);
      }
      throw e;
    }
  }
}
