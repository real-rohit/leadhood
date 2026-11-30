/**
 * Leadhood plans sold online (website pricing section, Settings → Plan & Billing).
 * India: prices in rupees before GST; Razorpay charges the amount with GST.
 * Outside India: prices in US dollars, charged as they are (export of services, no GST added).
 * Bigger teams than Business get a custom-priced plan from the System Console.
 */
// Pure util with no imports: safe to load from billing without pulling in the AI module.
import {
  DEFAULT_AI_CREDITS,
  USD_PAYMENT_COST_SHARE,
  creditsCostUsd,
  loadAiCreditsSettings,
  type AiCreditsSettings,
} from '../ai/utils/ai-credits.util.js';
import { formatMoney, type BillingCurrency } from './billing-currency.util.js';

export type BillingPlanId = 'starter' | 'growth' | 'business';
export type BillingInterval = 'monthly' | 'yearly';

export const GST_RATE = 0.18;

export type BillingPlanNumbers = {
  /** Rupees before GST. */
  monthly: number;
  yearly: number;
  /** US dollars (workspaces outside India), no GST added. */
  monthlyUsd: number;
  yearlyUsd: number;
  users: number;
  whatsappNumbers: number;
};
export type BillingPlan = { name: string } & BillingPlanNumbers;

export const BILLING_PLAN_IDS: BillingPlanId[] = ['starter', 'growth', 'business'];

/** platform_settings key: super admin's prices and limits per plan (System Console → Plans). */
export const BILLING_PLANS_SETTING_KEY = 'billingPlans';

/** Shipped prices and limits; a saved plan setting replaces them. */
export const DEFAULT_BILLING_PLANS: Readonly<Record<BillingPlanId, Readonly<BillingPlan>>> = {
  // AI is not unlimited: each plan includes monthly AI credits (AI_CREDITS below, from the
  // platform `aiCredits` setting; docs/billing/ai-credits-plan.md).
  // USD (owner 2026-11-24): Starter starts at $100 a month; yearly = 10 months, like India.
  starter: { name: 'Starter', monthly: 2999, yearly: 29990, monthlyUsd: 100, yearlyUsd: 1000, users: 3, whatsappNumbers: 1 },
  growth: { name: 'Growth', monthly: 6999, yearly: 69990, monthlyUsd: 229, yearlyUsd: 2290, users: 10, whatsappNumbers: 3 },
  business: { name: 'Business', monthly: 14999, yearly: 149990, monthlyUsd: 499, yearlyUsd: 4990, users: 25, whatsappNumbers: 5 },
};

/**
 * Plans in use: the defaults with the saved setting on top. BillingPlansService fills it at boot
 * and after every save, so the sync callers (limits, charges) always read the current numbers.
 */
export const BILLING_PLANS: Record<BillingPlanId, BillingPlan> = {
  starter: { ...DEFAULT_BILLING_PLANS.starter },
  growth: { ...DEFAULT_BILLING_PLANS.growth },
  business: { ...DEFAULT_BILLING_PLANS.business },
};

const PLAN_NUMBER_LIMITS: Record<keyof BillingPlanNumbers, [number, number]> = {
  monthly: [1, 10_000_000],
  yearly: [1, 100_000_000],
  monthlyUsd: [1, 100_000],
  yearlyUsd: [1, 1_000_000],
  users: [1, 10_000],
  whatsappNumbers: [1, 1_000],
};

/**
 * Checks a plan setting (saved or sent by a super admin). Returns the full numbers per plan,
 * filling what is missing from `base`; throws an Error with a readable message on bad input.
 */
export function parseBillingPlanSetting(
  raw: unknown,
  base: Record<BillingPlanId, BillingPlanNumbers> = DEFAULT_BILLING_PLANS,
): Record<BillingPlanId, BillingPlanNumbers> {
  const input = raw && typeof raw === 'object' ? (raw as Record<string, any>) : {};
  const out = {} as Record<BillingPlanId, BillingPlanNumbers>;
  for (const id of BILLING_PLAN_IDS) {
    const given = input[id] && typeof input[id] === 'object' ? input[id] : {};
    const plan = {} as BillingPlanNumbers;
    for (const field of Object.keys(PLAN_NUMBER_LIMITS) as (keyof BillingPlanNumbers)[]) {
      const value = given[field] ?? base[id][field];
      const [min, max] = PLAN_NUMBER_LIMITS[field];
      if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
        throw new Error(`${DEFAULT_BILLING_PLANS[id].name}: ${field} must be a whole number from ${min} to ${max}.`);
      }
      plan[field] = value;
    }
    out[id] = plan;
  }
  return out;
}

/** Puts a saved plan setting into BILLING_PLANS (bad or empty setting = shipped defaults). */
export function applyBillingPlanSetting(raw: unknown): void {
  let parsed: Record<BillingPlanId, BillingPlanNumbers>;
  try {
    parsed = parseBillingPlanSetting(raw);
  } catch {
    parsed = parseBillingPlanSetting(null);
  }
  for (const id of BILLING_PLAN_IDS) {
    BILLING_PLANS[id] = { name: DEFAULT_BILLING_PLANS[id].name, ...parsed[id] };
  }
}

/** Razorpay keeps a subscription alive for this many billing cycles (≈ 10 years). */
export const TOTAL_CYCLES: Record<BillingInterval, number> = { monthly: 120, yearly: 10 };

export function isBillingPlanId(v: unknown): v is BillingPlanId {
  return (BILLING_PLAN_IDS as unknown[]).includes(v);
}

export function isBillingInterval(v: unknown): v is BillingInterval {
  return v === 'monthly' || v === 'yearly';
}

/** Price with GST, in paise (what Razorpay charges in India). */
export function chargePaise(plan: BillingPlanId, interval: BillingInterval): number {
  return Math.round(BILLING_PLANS[plan][interval] * 100 * (1 + GST_RATE));
}

/** List price in the currency's main unit (rupees before GST, or US dollars). */
export function planPrice(plan: BillingPlanId, interval: BillingInterval, currency: BillingCurrency = 'INR'): number {
  const p = BILLING_PLANS[plan];
  if (currency === 'USD') return interval === 'yearly' ? p.yearlyUsd : p.monthlyUsd;
  return p[interval];
}

/** What Razorpay charges, in the currency's smallest unit: paise with GST, or US cents (no GST). */
export function chargeMinor(plan: BillingPlanId, interval: BillingInterval, currency: BillingCurrency = 'INR'): number {
  if (currency === 'USD') return Math.round(planPrice(plan, interval, 'USD') * 100);
  return chargePaise(plan, interval);
}

/** A plan's AI credits may cost Leadhood at most this share of what the plan brings in each month. */
export const MAX_AI_COST_SHARE = 0.6;

/**
 * The "never sell at a loss" check for plans: the real AI cost of a plan's monthly credits must
 * stay under MAX_AI_COST_SHARE of its monthly price (yearly price ÷ 12 too), in both currencies.
 * USD prices first lose USD_PAYMENT_COST_SHARE to the foreign-card fee. Returns a readable error,
 * or null when every plan is safe. Run when prices or credits are saved.
 */
export function planLossError(
  plans: Record<BillingPlanId, BillingPlanNumbers>,
  credits: AiCreditsSettings,
): string | null {
  const usdInr = credits.usdInr;
  for (const id of BILLING_PLAN_IDS) {
    const name = DEFAULT_BILLING_PLANS[id].name;
    const rows: Array<[BillingCurrency, number, number]> = [
      ['INR', credits.planCredits[id], Math.min(plans[id].monthly, plans[id].yearly / 12)],
      [
        'USD',
        credits.planCreditsUsd?.[id] ?? DEFAULT_AI_CREDITS.planCreditsUsd[id],
        Math.min(plans[id].monthlyUsd, plans[id].yearlyUsd / 12) * (1 - USD_PAYMENT_COST_SHARE),
      ],
    ];
    for (const [currency, planCredits, monthlyIncome] of rows) {
      const costUsd = creditsCostUsd(planCredits, credits);
      const cost = currency === 'USD' ? costUsd : costUsd * usdInr;
      if (cost > monthlyIncome * MAX_AI_COST_SHARE + 1e-9) {
        return `${name} (${currency}): ${planCredits.toLocaleString('en-IN')} credits a month cost Leadhood ${formatMoney(Math.ceil(cost), currency)}, more than ${Math.round(MAX_AI_COST_SHARE * 100)}% of the ${formatMoney(Math.floor(monthlyIncome), currency)} the plan brings in each month. Raise the price or lower the credits.`;
      }
    }
  }
  return null;
}

/**
 * AI credits in use (System Console → AI platform → Credits). BillingPlansService fills it from the
 * saved `aiCredits` platform setting at boot and on every reload, so the plan list shows the
 * credits a super admin set.
 */
export const AI_CREDITS: { value: AiCreditsSettings } = { value: { ...DEFAULT_AI_CREDITS } };

/** Puts a saved `aiCredits` setting into AI_CREDITS (bad or empty setting = shipped defaults). */
export function applyAiCreditsSetting(raw: unknown): void {
  AI_CREDITS.value = loadAiCreditsSettings(raw);
}

/**
 * Plans as the web page and MCP show them, in one currency. Every row carries the same trial
 * credits and packs. `withGst` is the amount charged: with 18% GST in rupees, the plain price in
 * US dollars (no tax is added outside India).
 */
export function publicPlans(credits: AiCreditsSettings = AI_CREDITS.value, currency: BillingCurrency = 'INR') {
  const usd = currency === 'USD';
  const topupPacks = usd
    ? (credits.topupPacksUsd ?? DEFAULT_AI_CREDITS.topupPacksUsd).map((p) => ({ price: p.priceUsd, credits: p.credits }))
    : credits.topupPacks.map((p) => ({ price: p.priceInr, priceInr: p.priceInr, credits: p.credits }));
  return BILLING_PLAN_IDS.map((id) => {
    const p = BILLING_PLANS[id];
    return {
      id,
      name: p.name,
      users: p.users,
      whatsappNumbers: p.whatsappNumbers,
      currency,
      /** false = the price is the amount charged (US dollars). */
      gstAdded: !usd,
      monthly: { price: planPrice(id, 'monthly', currency), withGst: chargeMinor(id, 'monthly', currency) / 100 },
      yearly: { price: planPrice(id, 'yearly', currency), withGst: chargeMinor(id, 'yearly', currency) / 100 },
      /** AI credits each month (yearly plans get the same each month). */
      aiCredits: usd ? (credits.planCreditsUsd?.[id] ?? DEFAULT_AI_CREDITS.planCreditsUsd[id]) : credits.planCredits[id],
      /** Credits a new workspace gets once for its trial. */
      trialCredits: credits.planCredits.trial,
      /** Whether this plan may buy top-up packs (smaller plans upgrade first). */
      topupAllowed: credits.topupPlans.includes(id),
      /** Top-up packs on sale (price in this currency → credits), used after the plan credits. */
      topupPacks,
      topupValidityDays: credits.topupValidityDays,
    };
  });
}
