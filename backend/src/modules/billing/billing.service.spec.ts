/**
 * A custom plan Leadhood made for a workspace replaces the plans on sale: status() lists no
 * standard plans and checkout() refuses them while that offer waits for payment.
 * The database returns the organization's settings; Razorpay is never called.
 */
jest.mock('./razorpay.client.js', () => {
  const actual = jest.requireActual('./razorpay.client.js');
  return { ...actual, razorpayRequest: jest.fn(async () => { throw new Error('Razorpay must not be called'); }) };
});

import { BadRequestException } from '@nestjs/common';
import { BillingService } from './billing.service.js';
import { razorpayRequest } from './razorpay.client.js';

const ORG = '22222222-2222-4222-8222-222222222222';
const custom = { name: 'Acme special', price: 4999, interval: 'monthly', users: 12, whatsappNumbers: 3 };

function chain(result: unknown) {
  const proxy: any = new Proxy(
    {},
    {
      get(_t, prop: string) {
        if (prop === 'then') return (res: any, rej: any) => Promise.resolve(result).then(res, rej);
        return () => proxy;
      },
    },
  );
  return proxy;
}

function service(settings: Record<string, unknown>) {
  const db = {
    select: jest.fn(() => chain([{ settings }])),
    update: jest.fn(() => chain([])),
    insert: jest.fn(() => chain([])),
  };
  const planLimits = { usage: jest.fn(async () => ({ users: 1, whatsappNumbers: 0 })) };
  const svc = new BillingService({ db } as any, planLimits as any, {} as any);
  return { svc, db };
}

/** A new custom plan, not paid yet. */
const newCustomOffer = {
  billing: {
    provider: 'razorpay',
    subscriptionId: 'sub_custom',
    plan: 'custom',
    custom,
    interval: 'monthly',
    status: 'created',
    shortUrl: 'https://rzp.io/i/abc',
  },
  subscription: { plan: 'trial', status: 'expired', trialEndsAt: '2026-01-01T00:00:00.000Z' },
};

/** A paying workspace offered a custom plan that will replace its current one. */
const replacingCustomOffer = {
  billing: {
    provider: 'razorpay',
    subscriptionId: 'sub_growth',
    plan: 'growth',
    interval: 'monthly',
    status: 'active',
    pendingChange: { plan: 'custom', custom, interval: 'monthly', subscriptionId: 'sub_custom2' },
  },
  subscription: { plan: 'growth', status: 'active' },
};

describe('BillingService with a custom plan offer waiting', () => {
  const env = { ...process.env };
  beforeEach(() => {
    process.env.RAZORPAY_KEY_ID = 'rzp_test_key';
    process.env.RAZORPAY_KEY_SECRET = 'secret';
    (razorpayRequest as jest.Mock).mockClear();
  });
  afterAll(() => {
    process.env = env;
  });

  it('status() lists the standard plans when no offer waits', async () => {
    const { svc } = service({ subscription: { plan: 'trial', status: 'trial', trialEndsAt: new Date(Date.now() + 3600e3).toISOString() } });
    const out = await svc.status(ORG);
    expect(out.plans.length).toBeGreaterThan(0);
    expect(out.customOffer).toBeNull();
  });

  it('status() returns plans: [] and the offer for a new custom plan', async () => {
    const { svc } = service(newCustomOffer);
    const out = await svc.status(ORG);
    expect(out.plans).toEqual([]);
    expect(out.customOffer).toMatchObject({
      subscriptionId: 'sub_custom',
      plan: custom,
      amountWithGst: 5898.82,
      replacesCurrentPlan: false,
    });
  });

  it('status() returns plans: [] for a custom plan that replaces the current one', async () => {
    const { svc } = service(replacingCustomOffer);
    const out = await svc.status(ORG);
    expect(out.plans).toEqual([]);
    expect(out.customOffer).toMatchObject({ subscriptionId: 'sub_custom2', replacesCurrentPlan: true });
  });

  it('status() lists the plans again once the replacing offer was claimed', async () => {
    const claimed = {
      ...replacingCustomOffer,
      billing: { ...replacingCustomOffer.billing, pendingChange: { ...replacingCustomOffer.billing.pendingChange, claimedAt: '2026-11-01T00:00:00.000Z' } },
    };
    const { svc } = service(claimed);
    const out = await svc.status(ORG);
    expect(out.plans.length).toBeGreaterThan(0);
    expect(out.customOffer).toBeNull();
  });

  it.each([
    ['a new custom plan', newCustomOffer],
    ['a replacing custom plan', replacingCustomOffer],
  ])('checkout() refuses a standard plan while %s waits', async (_label, settings) => {
    const { svc, db } = service(settings);
    await expect(svc.checkout(ORG, 'user-1', 'growth', 'monthly')).rejects.toThrow(BadRequestException);
    await expect(svc.checkout(ORG, 'user-1', 'starter', 'yearly')).rejects.toThrow('Leadhood made a plan for your workspace');
    expect(razorpayRequest).not.toHaveBeenCalled();
    expect(db.update).not.toHaveBeenCalled();
  });
});

describe('BillingService: rupees in India, US dollars everywhere else, no refunds', () => {
  const env = { ...process.env };
  const trial = { plan: 'trial', status: 'trial', trialEndsAt: new Date(Date.now() + 3600e3).toISOString() };
  const calls = () => (razorpayRequest as jest.Mock).mock.calls as Array<[string, string, Record<string, any>]>;

  beforeEach(() => {
    process.env.RAZORPAY_KEY_ID = 'rzp_test_key';
    process.env.RAZORPAY_KEY_SECRET = 'secret';
    (razorpayRequest as jest.Mock).mockReset();
    (razorpayRequest as jest.Mock).mockImplementation(async (_method: string, path: string) =>
      path === '/plans' ? { id: 'plan_new' } : { id: 'sub_new', status: 'created', short_url: 'https://rzp.io/i/new' },
    );
  });
  afterAll(() => {
    process.env = env;
    (razorpayRequest as jest.Mock).mockImplementation(async () => {
      throw new Error('Razorpay must not be called');
    });
  });

  it('status() shows the US dollar price list to a workspace outside India and saves the currency', async () => {
    const { svc, db } = service({ subscription: trial, timezone: 'Asia/Dubai' });
    const out = await svc.status(ORG);
    expect(out.currency).toBe('USD');
    const starter = out.plans.find((p) => p.id === 'starter')!;
    expect(starter).toMatchObject({ currency: 'USD', gstAdded: false, aiCredits: 10000, monthly: { price: 100, withGst: 100 } });
    // Fixed on first sight, so a later timezone change cannot move the price list.
    expect(db.update).toHaveBeenCalledTimes(1);
  });

  it('status() shows rupees in India and never offers a refund', async () => {
    const { svc } = service({ subscription: trial, timezone: 'Asia/Kolkata' });
    const out = await svc.status(ORG);
    expect(out.currency).toBe('INR');
    expect(out.plans.find((p) => p.id === 'starter')).toMatchObject({ currency: 'INR', aiCredits: 3000, monthly: { price: 2999, withGst: 3538.82 } });
    expect(out).not.toHaveProperty('refundEligible');
    expect(out).not.toHaveProperty('refundRequest');
  });

  it('a saved currency wins over the timezone, and an unknown place stays on rupees without saving', async () => {
    const saved = service({ subscription: trial, timezone: 'Europe/London', billingCurrency: 'INR' });
    expect((await saved.svc.status(ORG)).currency).toBe('INR');
    expect(saved.db.update).not.toHaveBeenCalled();
    const unknown = service({ subscription: trial, timezone: 'UTC' });
    expect((await unknown.svc.status(ORG)).currency).toBe('INR');
    expect(unknown.db.update).not.toHaveBeenCalled();
  });

  it('checkout() outside India charges $100 in USD with no GST', async () => {
    const { svc } = service({ subscription: trial, billingCurrency: 'USD' });
    const out = await svc.checkout(ORG, 'user-1', 'starter', 'monthly');
    expect(out).toMatchObject({ currency: 'USD', amountWithGst: 100, subscriptionId: 'sub_new', kind: 'new' });
    const plan = calls().find(([, path]) => path === '/plans')![2];
    expect(plan.item).toMatchObject({ amount: 10000, currency: 'USD', description: 'Starter plan, monthly' });
    const sub = calls().find(([, path]) => path === '/subscriptions')![2];
    expect(sub.notes).toMatchObject({ organizationId: ORG, plan: 'starter', interval: 'monthly', currency: 'USD' });
  });

  it('checkout() in India still charges the rupee price plus 18% GST', async () => {
    const { svc } = service({ subscription: trial, billingCurrency: 'INR' });
    const out = await svc.checkout(ORG, 'user-1', 'starter', 'monthly');
    expect(out).toMatchObject({ currency: 'INR', amountWithGst: 3538.82 });
    const plan = calls().find(([, path]) => path === '/plans')![2];
    expect(plan.item).toMatchObject({ amount: 353882, currency: 'INR', description: 'Starter plan, monthly, includes 18% GST' });
  });

  it('a custom plan can be priced in US dollars (no GST) or rupees (with GST)', async () => {
    const usd = await service({ subscription: trial, billingCurrency: 'INR' }).svc.createCustomPlanLink(ORG, {
      name: 'Acme Global',
      price: 750,
      interval: 'monthly',
      currency: 'USD',
    });
    expect(usd).toMatchObject({ currency: 'USD', amountWithGst: 750 });
    expect(calls().find(([, path]) => path === '/plans')![2].item).toMatchObject({ amount: 75000, currency: 'USD', description: 'Acme Global' });
    (razorpayRequest as jest.Mock).mockClear();
    // No currency given: the workspace's own.
    const inr = await service({ subscription: trial, billingCurrency: 'INR' }).svc.createCustomPlanLink(ORG, {
      name: 'Acme India',
      price: 4999,
      interval: 'monthly',
    });
    expect(inr).toMatchObject({ currency: 'INR', amountWithGst: 5898.82 });
    await expect(
      service({ subscription: trial }).svc.createCustomPlanLink(ORG, { name: 'X', price: 10, interval: 'monthly', currency: 'EUR' }),
    ).rejects.toThrow('currency must be INR or USD');
  });

  it('setCurrency() is refused while a plan in the other currency is running', async () => {
    const live = { provider: 'razorpay', subscriptionId: 'sub_1', plan: 'starter', interval: 'monthly', status: 'active', cancelAtPeriodEnd: false };
    const running = service({ subscription: { plan: 'starter', status: 'active' }, billing: live });
    await expect(running.svc.setCurrency(ORG, 'USD')).rejects.toThrow('running plan in the other currency');
    expect(running.db.update).not.toHaveBeenCalled();
    // Cancelled but still inside the paid period: it can be resumed in rupees, so still refused.
    const paidOut = service({
      subscription: { plan: 'starter', status: 'active' },
      billing: { ...live, status: 'cancelled', cancelAtPeriodEnd: true, currentPeriodEnd: new Date(Date.now() + 5 * 24 * 3600e3).toISOString() },
    });
    await expect(paidOut.svc.setCurrency(ORG, 'USD')).rejects.toThrow('running plan in the other currency');
    await expect(running.svc.setCurrency(ORG, 'EUR')).rejects.toThrow('currency must be INR or USD');
    const free = service({ subscription: trial });
    await free.svc.setCurrency(ORG, 'USD');
    expect(free.db.update).toHaveBeenCalled();
  });

  it('a plan change stays in the currency the workspace already pays in', async () => {
    const paidUntil = new Date(Date.now() + 10 * 24 * 3600e3).toISOString();
    const { svc } = service({
      subscription: { plan: 'starter', status: 'active', paidUntil },
      // Saved currency says INR, but the running subscription is a US dollar one.
      billingCurrency: 'INR',
      billing: {
        provider: 'razorpay',
        subscriptionId: 'sub_usd',
        plan: 'starter',
        interval: 'monthly',
        currency: 'USD',
        status: 'active',
        currentPeriodEnd: paidUntil,
        cancelAtPeriodEnd: false,
      },
    });
    // The page shows the list the change will be charged in.
    const shown = await svc.status(ORG);
    expect(shown.currency).toBe('USD');
    expect(shown.plans.find((p) => p.id === 'growth')?.monthly).toEqual({ price: 229, withGst: 229 });
    const out = await svc.checkout(ORG, 'user-1', 'growth', 'monthly');
    expect(out).toMatchObject({ currency: 'USD', amountWithGst: 229, kind: 'upgrade' });
    expect(calls().find(([, path]) => path === '/plans')![2].item).toMatchObject({ amount: 22900, currency: 'USD' });
  });
});

describe('webhook: subscription notes name a workspace that no longer exists', () => {
  const sub = {
    id: 'sub_moved',
    status: 'active',
    current_start: 1795081100,
    current_end: 1797618600,
    notes: { organizationId: '33333333-3333-4333-8333-333333333333', plan: 'starter', interval: 'monthly' },
  };
  const saved = {
    billing: { provider: 'razorpay', subscriptionId: 'sub_moved', plan: 'starter', interval: 'monthly', status: 'active', currentPeriodEnd: null, cancelAtPeriodEnd: false, shortUrl: null, updatedAt: '2026-11-28T00:00:00.000Z' },
    subscription: { plan: 'starter', status: 'active', paidUntil: '2026-12-18T18:30:00.000Z' },
  };

  it('finds the workspace by its saved subscription id and updates that one', async () => {
    const { svc, db } = service(saved);
    // 1: the old id from the notes (gone), 2: who saved sub_moved, then that workspace's settings.
    db.select
      .mockImplementationOnce(() => chain([]))
      .mockImplementationOnce(() => chain([{ id: ORG }]))
      .mockImplementation(() => chain([{ settings: saved }]));
    const out = await svc.handleWebhook({ event: 'subscription.activated', payload: { subscription: { entity: sub } } });
    expect(out).not.toHaveProperty('ignored');
    expect(db.update).toHaveBeenCalled();
  });

  it('still ignores a subscription no workspace knows', async () => {
    const { svc, db } = service(saved);
    db.select.mockImplementationOnce(() => chain([])).mockImplementationOnce(() => chain([]));
    await expect(svc.handleWebhook({ event: 'subscription.activated', payload: { subscription: { entity: sub } } })).resolves.toEqual({
      ignored: 'unknown organization',
    });
    expect(db.update).not.toHaveBeenCalled();
  });
});
