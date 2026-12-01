import {
  AI_CREDITS,
  BILLING_PLANS,
  DEFAULT_BILLING_PLANS,
  applyAiCreditsSetting,
  applyBillingPlanSetting,
  chargeMinor,
  chargePaise,
  parseBillingPlanSetting,
  planLossError,
  publicPlans,
} from './billing-plans.js';
import { DEFAULT_AI_CREDITS, parseAiCreditsSettings } from '../ai/utils/ai-credits.util.js';
import { planLimitsFromSettings } from './plan-limits.service.js';

describe('billing plan setting', () => {
  afterEach(() => applyBillingPlanSetting(null));

  it('uses the shipped plans when nothing is saved', () => {
    applyBillingPlanSetting(null);
    expect(BILLING_PLANS.growth).toEqual(DEFAULT_BILLING_PLANS.growth);
  });

  it('feeds saved prices to charges, the website list and limits', () => {
    applyBillingPlanSetting({ growth: { monthly: 7999, users: 12 } });
    expect(BILLING_PLANS.growth).toMatchObject({ name: 'Growth', monthly: 7999, yearly: 69990, users: 12, whatsappNumbers: 3 });
    expect(chargePaise('growth', 'monthly')).toBe(Math.round(7999 * 100 * 1.18));
    expect(publicPlans().find((p) => p.id === 'growth')?.monthly.price).toBe(7999);
    const limits = planLimitsFromSettings({
      subscription: { plan: 'growth', status: 'active' },
      billing: { provider: 'razorpay', subscriptionId: 'sub_1', plan: 'growth', interval: 'monthly', status: 'active' },
    });
    expect(limits.users).toBe(12);
    // Trials run at Growth size.
    expect(planLimitsFromSettings({ subscription: { plan: 'trial', status: 'trial' } }).users).toBe(12);
  });

  it('fills missing fields from the current plans and rejects bad numbers', () => {
    const next = parseBillingPlanSetting({ starter: { yearly: 31000 } }, { ...DEFAULT_BILLING_PLANS });
    expect(next.starter).toEqual({ monthly: 2999, yearly: 31000, monthlyUsd: 100, yearlyUsd: 1000, users: 3, whatsappNumbers: 1 });
    // A setting saved before US dollar prices keeps the shipped USD numbers.
    expect(parseBillingPlanSetting({ growth: { monthly: 7999 } }).growth).toMatchObject({ monthlyUsd: 229, yearlyUsd: 2290 });
    expect(() => parseBillingPlanSetting({ starter: { monthlyUsd: 0 } })).toThrow('Starter: monthlyUsd');
    expect(() => parseBillingPlanSetting({ business: { users: 0 } })).toThrow('Business: users must be a whole number');
    expect(() => parseBillingPlanSetting({ starter: { monthly: 2999.5 } })).toThrow('Starter: monthly');
  });

  it('falls back to the shipped plans when the saved setting is broken', () => {
    applyBillingPlanSetting({ starter: { monthly: -5 } });
    expect(BILLING_PLANS.starter).toEqual(DEFAULT_BILLING_PLANS.starter);
  });
});

describe('public plans with AI credits', () => {
  afterEach(() => applyAiCreditsSetting(null));

  it('shows the shipped credits, trial credits and top-up packs when nothing is saved', () => {
    applyAiCreditsSetting(null);
    const rows = publicPlans();
    expect(Array.isArray(rows)).toBe(true);
    expect(rows.map((p) => [p.id, p.aiCredits])).toEqual([
      ['starter', 3000],
      ['growth', 7000],
      ['business', 15000],
    ]);
    const business = rows.find((p) => p.id === 'business')!;
    expect(business).toMatchObject({ trialCredits: 1000, topupAllowed: true, topupValidityDays: 365 });
    expect(business.topupPacks).toEqual([
      { price: 2000, priceInr: 2000, credits: 3000 },
      { price: 5000, priceInr: 5000, credits: 7500 },
      { price: 10000, priceInr: 10000, credits: 15000 },
    ]);
    expect(business).toMatchObject({ currency: 'INR', gstAdded: true });
    expect(rows.find((p) => p.id === 'starter')?.topupAllowed).toBe(false);
    // Old fields stay for the existing callers.
    expect(rows[0]).toMatchObject({ name: 'Starter', users: 3, whatsappNumbers: 1, monthly: { price: 2999 } });
  });

  it('follows the saved aiCredits setting and ignores a broken one', () => {
    applyAiCreditsSetting({
      planCredits: { growth: 8000, trial: 500 },
      topupPacks: [{ id: 'x', priceInr: 1000, credits: 1400 }],
    });
    expect(AI_CREDITS.value.planCredits.growth).toBe(8000);
    const growth = publicPlans().find((p) => p.id === 'growth')!;
    expect(growth).toMatchObject({ aiCredits: 8000, trialCredits: 500, topupPacks: [{ priceInr: 1000, credits: 1400 }] });
    // The pack id is internal and not sent to the website.
    expect(growth.topupPacks[0]).not.toHaveProperty('id');

    applyAiCreditsSetting({ planCredits: { growth: -1 } });
    expect(publicPlans().find((p) => p.id === 'growth')?.aiCredits).toBe(7000);
  });
});

describe('US dollar price list (workspaces outside India)', () => {
  afterEach(() => {
    applyBillingPlanSetting(null);
    applyAiCreditsSetting(null);
  });

  it('sells Starter at $100 with 10,000 credits and adds no GST', () => {
    const rows = publicPlans(undefined, 'USD');
    const starter = rows.find((p) => p.id === 'starter')!;
    expect(starter).toMatchObject({ currency: 'USD', gstAdded: false, aiCredits: 10000, trialCredits: 1000 });
    expect(starter.monthly).toEqual({ price: 100, withGst: 100 });
    expect(starter.yearly).toEqual({ price: 1000, withGst: 1000 });
    expect(rows.map((p) => [p.id, p.monthly.price, p.aiCredits])).toEqual([
      ['starter', 100, 10000],
      ['growth', 229, 23000],
      ['business', 499, 50000],
    ]);
    expect(starter.topupPacks).toEqual([
      { price: 25, credits: 2500 },
      { price: 60, credits: 6000 },
      { price: 120, credits: 12000 },
    ]);
    // Razorpay gets US cents, with no tax on top; rupees still get 18% GST.
    expect(chargeMinor('starter', 'monthly', 'USD')).toBe(10000);
    expect(chargeMinor('business', 'yearly', 'USD')).toBe(499000);
    expect(chargeMinor('starter', 'monthly', 'INR')).toBe(chargePaise('starter', 'monthly'));
  });

  it('keeps the India price list unchanged', () => {
    expect(publicPlans().find((p) => p.id === 'starter')).toMatchObject({ currency: 'INR', aiCredits: 3000, monthly: { price: 2999 } });
  });

  it('charges a customer abroad more per month than one in India, after AI cost', () => {
    const c = DEFAULT_AI_CREDITS;
    const costPerCreditUsd = 1 / (c.margin * c.creditsPerRupee * c.usdInr);
    for (const id of ['starter', 'growth', 'business'] as const) {
      const india = DEFAULT_BILLING_PLANS[id].monthly / c.usdInr - c.planCredits[id] * costPerCreditUsd;
      const abroad = DEFAULT_BILLING_PLANS[id].monthlyUsd * 0.95 - c.planCreditsUsd[id] * costPerCreditUsd;
      expect(abroad).toBeGreaterThan(india * 2);
    }
  });

  it('never lets a plan sell its credits at a loss', () => {
    expect(planLossError(DEFAULT_BILLING_PLANS, DEFAULT_AI_CREDITS)).toBeNull();
    // 10,000 credits cost $37.88; a $50 plan would spend 80% of what it brings in on AI.
    const cheap = parseBillingPlanSetting({ starter: { monthlyUsd: 50, yearlyUsd: 500 } });
    expect(planLossError(cheap, DEFAULT_AI_CREDITS)).toMatch(/Starter \(USD\).*Raise the price or lower the credits/);
    // The same guard when credits are raised instead (both currencies).
    const generousUsd = parseAiCreditsSettings({ planCreditsUsd: { growth: 60000 } });
    expect(planLossError(DEFAULT_BILLING_PLANS, generousUsd)).toMatch(/Growth \(USD\)/);
    const generousInr = parseAiCreditsSettings({ planCredits: { starter: 9000 } });
    expect(planLossError(DEFAULT_BILLING_PLANS, generousInr)).toMatch(/Starter \(INR\)/);
    // A yearly price that is too low for 12 months of credits is caught too.
    const yearly = parseBillingPlanSetting({ starter: { yearlyUsd: 500 } });
    expect(planLossError(yearly, DEFAULT_AI_CREDITS)).toMatch(/Starter \(USD\)/);
  });
});
