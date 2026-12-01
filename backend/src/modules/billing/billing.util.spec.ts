import { createHmac } from 'node:crypto';
import { chargePaise, publicPlans } from './billing-plans.js';
import { billingPatchFromRazorpay, hasLiveSubscription, type OrgBilling } from './billing.util.js';
import { isValidRazorpayWebhook, isValidSubscriptionPayment } from './razorpay.client.js';
import { resolveSubscription } from '../onboarding/subscription.util.js';

const base: OrgBilling = {
  provider: 'razorpay',
  subscriptionId: 'sub_1',
  plan: 'growth',
  interval: 'monthly',
  status: 'created',
  currentPeriodEnd: null,
  cancelAtPeriodEnd: false,
  shortUrl: null,
  updatedAt: '2026-10-31T00:00:00.000Z',
};
const now = new Date('2026-10-31T10:00:00.000Z');
const day = 24 * 60 * 60 * 1000;

describe('billing plans', () => {
  it('charges the website price plus 18% GST, in paise', () => {
    expect(chargePaise('starter', 'monthly')).toBe(353882);
    expect(chargePaise('growth', 'yearly')).toBe(8258820);
    expect(publicPlans().find((p) => p.id === 'growth')?.monthly).toEqual({ price: 6999, withGst: 8258.82 });
  });

  it('has no money-back helpers any more', () => {
    const u = jest.requireActual('./billing.util.js');
    expect(u.inMoneyBackWindow).toBeUndefined();
    expect(u.moneyBackEligible).toBeUndefined();
    expect(u.refundPlan).toBeUndefined();
  });

  it('charges a US dollar custom plan as it is and a rupee one with GST', () => {
    const u = jest.requireActual('./billing.util.js');
    const plan = { name: 'X', price: 750, interval: 'monthly', users: null, whatsappNumbers: null };
    expect(u.customChargePaise({ ...plan, currency: 'USD' })).toBe(75000);
    expect(u.customChargePaise({ ...plan, currency: 'INR' })).toBe(88500);
    expect(u.customChargePaise(plan)).toBe(88500);
  });

  it('compares plans inside the currency the workspace pays in', () => {
    const u = jest.requireActual('./billing.util.js');
    const from = { plan: 'starter', interval: 'monthly', currency: 'USD' };
    expect(u.changeKind(from, { plan: 'growth', interval: 'monthly', currency: 'USD' })).toBe('upgrade');
    expect(u.changeKind({ ...from, plan: 'business' }, { plan: 'growth', interval: 'monthly', currency: 'USD' })).toBe('downgrade');
    expect(u.changeKind(from, { plan: 'starter', interval: 'yearly', currency: 'USD' })).toBe('upgrade');
  });
});

describe('Razorpay signatures', () => {
  it('accepts only the HMAC of the exact webhook body', () => {
    const body = '{"event":"subscription.charged"}';
    const sig = createHmac('sha256', 'whsec').update(body).digest('hex');
    expect(isValidRazorpayWebhook(Buffer.from(body), sig, 'whsec')).toBe(true);
    expect(isValidRazorpayWebhook(Buffer.from(body + ' '), sig, 'whsec')).toBe(false);
    expect(isValidRazorpayWebhook(Buffer.from(body), sig, '')).toBe(false);
    expect(isValidRazorpayWebhook(Buffer.from(body), 'zz', 'whsec')).toBe(false);
  });

  it('checks the checkout signature over payment_id|subscription_id', () => {
    const sig = createHmac('sha256', 'secret').update('pay_1|sub_1').digest('hex');
    expect(isValidSubscriptionPayment('pay_1', 'sub_1', sig, 'secret')).toBe(true);
    expect(isValidSubscriptionPayment('pay_1', 'sub_2', sig, 'secret')).toBe(false);
  });
});

describe('billingPatchFromRazorpay', () => {
  it('switches the plan on until the end of the paid period', () => {
    const end = Math.floor((now.getTime() + 30 * day) / 1000);
    const patch = billingPatchFromRazorpay({ id: 'sub_1', plan_id: 'plan_1', status: 'active', current_end: end }, base, {
      paymentId: 'pay_1',
      now,
    });
    expect(patch.subscription).toEqual({
      plan: 'growth',
      status: 'active',
      trialEndsAt: null,
      paidUntil: new Date(end * 1000).toISOString(),
    });
    expect(patch.billing).toMatchObject({ status: 'active', lastPaymentId: 'pay_1', cancelAtPeriodEnd: false });
  });

  it('gives two days while the first charge of an authenticated mandate is on its way', () => {
    const patch = billingPatchFromRazorpay({ id: 'sub_1', plan_id: 'p', status: 'authenticated' }, base, { now });
    expect(patch.subscription?.paidUntil).toBe(new Date(now.getTime() + 2 * day).toISOString());
  });

  it('keeps access after a cancel and only marks the subscription as ending', () => {
    const live = { ...base, status: 'active', currentPeriodEnd: '2026-11-30T00:00:00.000Z' };
    const patch = billingPatchFromRazorpay({ id: 'sub_1', plan_id: 'p', status: 'cancelled' }, live, { now });
    expect(patch.subscription).toBeUndefined();
    expect(patch.billing).toMatchObject({ status: 'cancelled', cancelAtPeriodEnd: true });
    expect(hasLiveSubscription(patch.billing)).toBe(false);
  });

  it('locks when every renewal retry failed', () => {
    const patch = billingPatchFromRazorpay({ id: 'sub_1', plan_id: 'p', status: 'halted' }, base, { now });
    expect(patch.subscription?.status).toBe('expired');
  });

  it('does not touch access while a renewal is being retried', () => {
    const patch = billingPatchFromRazorpay({ id: 'sub_1', plan_id: 'p', status: 'pending' }, { ...base, status: 'active' }, { now });
    expect(patch.subscription).toBeUndefined();
    expect(hasLiveSubscription(patch.billing)).toBe(true);
  });
});

describe('resolveSubscription with paidUntil', () => {
  it('stays active through the grace days, then expires', () => {
    const inGrace = new Date(Date.now() - 2 * day).toISOString();
    const past = new Date(Date.now() - 4 * day).toISOString();
    expect(resolveSubscription({ subscription: { plan: 'growth', status: 'active', paidUntil: inGrace } }).status).toBe('active');
    expect(resolveSubscription({ subscription: { plan: 'growth', status: 'active', paidUntil: past } }).status).toBe('expired');
    expect(resolveSubscription({ subscription: { plan: 'custom', status: 'active' } }).status).toBe('active');
  });
});

describe('plan changes', () => {
  const { changeKind, proRataRefundPaise, hasPaidPeriod } = jest.requireActual('./billing.util.js');
  it('treats bigger plans and monthly → yearly as upgrades, the rest as scheduled', () => {
    expect(changeKind({ plan: 'starter', interval: 'monthly' }, { plan: 'growth', interval: 'monthly' })).toBe('upgrade');
    expect(changeKind({ plan: 'growth', interval: 'monthly' }, { plan: 'growth', interval: 'yearly' })).toBe('upgrade');
    expect(changeKind({ plan: 'starter', interval: 'yearly' }, { plan: 'growth', interval: 'monthly' })).toBe('upgrade');
    expect(changeKind({ plan: 'growth', interval: 'yearly' }, { plan: 'growth', interval: 'monthly' })).toBe('downgrade');
    expect(changeKind({ plan: 'growth', interval: 'monthly' }, { plan: 'starter', interval: 'monthly' })).toBe('downgrade');
    expect(changeKind({ plan: 'growth', interval: 'monthly' }, { plan: 'growth', interval: 'monthly' })).toBe('same');
  });

  it('refunds the unused share of the period', () => {
    const start = '2026-10-01T00:00:00.000Z';
    const end = '2026-10-31T00:00:00.000Z';
    expect(proRataRefundPaise(300000, start, end, new Date('2026-10-16T00:00:00.000Z'))).toBe(150000);
    expect(proRataRefundPaise(300000, start, end, new Date('2026-11-02T00:00:00.000Z'))).toBe(0);
    expect(proRataRefundPaise(300000, null, end)).toBe(0);
  });

  it('knows when paid days are left, even after a cancel', () => {
    const future = new Date(Date.now() + 5 * day).toISOString();
    expect(hasPaidPeriod({ ...base, status: 'cancelled', currentPeriodEnd: future })).toBe(true);
    expect(hasPaidPeriod({ ...base, status: 'halted', currentPeriodEnd: future })).toBe(false);
    expect(hasPaidPeriod({ ...base, status: 'active', currentPeriodEnd: new Date(Date.now() - day).toISOString() })).toBe(false);
  });
});

describe('plan limits', () => {
  const { planLimitsFromSettings } = jest.requireActual('./plan-limits.service.js');
  it('limits Starter/Growth and trials, not custom workspaces', () => {
    const online = { provider: 'razorpay', subscriptionId: 'sub_1' };
    expect(planLimitsFromSettings({ subscription: { plan: 'starter', status: 'active' }, billing: online })).toMatchObject({ users: 3, whatsappNumbers: 1 });
    // Set by hand in the System Console: no limits.
    expect(planLimitsFromSettings({ subscription: { plan: 'starter', status: 'active' } })).toMatchObject({ users: null, whatsappNumbers: null });
    expect(planLimitsFromSettings({ subscription: { plan: 'trial', status: 'trial', trialEndsAt: new Date(Date.now() + day).toISOString() } })).toMatchObject({ users: 10, whatsappNumbers: 3 });
    expect(planLimitsFromSettings({})).toMatchObject({ users: null, whatsappNumbers: null });
    expect(planLimitsFromSettings({ subscription: { plan: 'custom', status: 'active' } })).toMatchObject({ users: null });
  });
});

describe('business and custom plans', () => {
  const { changeKind } = jest.requireActual('./billing.util.js');
  const { planLimitsFromSettings } = jest.requireActual('./plan-limits.service.js');
  it('ranks Business above Growth and compares custom plans by price', () => {
    expect(changeKind({ plan: 'growth', interval: 'monthly' }, { plan: 'business', interval: 'monthly' })).toBe('upgrade');
    const custom = { name: 'Big', price: 30000, interval: 'monthly', users: 60, whatsappNumbers: null };
    expect(changeKind({ plan: 'business', interval: 'monthly' }, { plan: 'custom', interval: 'monthly', custom })).toBe('upgrade');
    expect(changeKind({ plan: 'custom', interval: 'monthly', custom }, { plan: 'growth', interval: 'monthly' })).toBe('downgrade');
  });

  it('takes limits from a paid custom plan', () => {
    const billing = { provider: 'razorpay', subscriptionId: 'sub_1', plan: 'custom', custom: { name: 'Big', price: 30000, interval: 'monthly', users: 60, whatsappNumbers: null } };
    expect(planLimitsFromSettings({ subscription: { plan: 'custom', status: 'active' }, billing })).toMatchObject({ users: 60, whatsappNumbers: null });
    expect(planLimitsFromSettings({ subscription: { plan: 'business', status: 'active' }, billing: { provider: 'razorpay', subscriptionId: 's' } })).toMatchObject({ users: 25, whatsappNumbers: 5 });
  });
});

describe('website sign-up without a trial', () => {
  const { buildAwaitingPaymentSettings, isSubscriptionLocked } = jest.requireActual('../onboarding/subscription.util.js');
  it('locks a new workspace until its first payment', () => {
    const sub = resolveSubscription(buildAwaitingPaymentSettings());
    expect(sub.status).toBe('pending_payment');
    expect(isSubscriptionLocked(sub)).toBe(true);
  });
});

describe('automatic refunds (plans are not refundable: only wrong charges go back)', () => {
  const u = jest.requireActual('./billing.util.js');
  const pay = (id: string, daysAgo: number, amount = 353882, refunded = 0, billingStart: number | null = 1, sub = 'sub_1') => ({
    paymentId: id,
    paidAt: Math.floor((Date.now() - daysAgo * day) / 1000),
    amount,
    refunded,
    billingStart,
    subscriptionId: sub,
  });

  it('finds a second charge for the same period', () => {
    const d = u.duplicateCharges([pay('p1', 3, 100, 0, 1000), pay('p2', 2, 100, 0, 1000), pay('p3', 1, 100, 0, 2000)]);
    expect(d.map((x: { paymentId: string }) => x.paymentId)).toEqual(['p2']);
  });
});
