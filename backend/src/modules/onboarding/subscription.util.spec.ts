import {
  applyAdminSubscriptionChange,
  buildOnboardingSummary,
  buildTrialSettings,
  isSubscriptionLocked,
  resolveSubscription,
  SIGNUP_TRIAL_DAYS,
} from './subscription.util';

const now = new Date('2026-11-01T10:00:00.000Z');
const day = 24 * 60 * 60 * 1000;

describe('applyAdminSubscriptionChange', () => {
  it('gives a trial from today to a locked sign-up', () => {
    const next = applyAdminSubscriptionChange(
      { plan: 'trial', status: 'pending_payment', trialEndsAt: null },
      { trialDays: 14 },
      now,
    );
    expect(next).toMatchObject({ plan: 'trial', status: 'trial' });
    expect(next.trialEndsAt).toBe(
      new Date(now.getTime() + 14 * day).toISOString(),
    );
  });

  it('extends a running trial from its current end', () => {
    const end = new Date(now.getTime() + 3 * day).toISOString();
    const next = applyAdminSubscriptionChange(
      { plan: 'trial', status: 'trial', trialEndsAt: end },
      { trialDays: 7 },
      now,
    );
    expect(next.trialEndsAt).toBe(
      new Date(now.getTime() + 10 * day).toISOString(),
    );
  });

  it('restarts an ended trial from today', () => {
    const end = new Date(now.getTime() - 5 * day).toISOString();
    const next = applyAdminSubscriptionChange(
      { plan: 'trial', status: 'trial', trialEndsAt: end },
      { trialDays: 7 },
      now,
    );
    expect(next.trialEndsAt).toBe(
      new Date(now.getTime() + 7 * day).toISOString(),
    );
  });

  it('activates a plan by hand and clears the trial and old paid-until', () => {
    const next = applyAdminSubscriptionChange(
      {
        plan: 'growth',
        status: 'expired',
        trialEndsAt: null,
        paidUntil: '2026-09-01T00:00:00.000Z',
      },
      { status: 'active', plan: 'business' },
      now,
    );
    expect(next).toMatchObject({
      plan: 'business',
      status: 'active',
      trialEndsAt: null,
      paidUntil: null,
    });
  });

  it('keeps paid-until when only notes change on an active plan', () => {
    const prev = {
      plan: 'growth',
      status: 'active',
      trialEndsAt: null,
      paidUntil: '2026-12-01T00:00:00.000Z',
    };
    const next = applyAdminSubscriptionChange(
      prev,
      { notes: 'Paid by bank transfer' },
      now,
    );
    expect(next).toEqual({ ...prev, notes: 'Paid by bank transfer' });
  });

  it('refuses to activate the trial plan or a trial with no days', () => {
    expect(() =>
      applyAdminSubscriptionChange(
        { plan: 'trial', status: 'pending_payment' },
        { status: 'active' },
        now,
      ),
    ).toThrow('Pick a paid plan to activate.');
    expect(() =>
      applyAdminSubscriptionChange(
        { plan: 'trial', status: 'pending_payment' },
        { status: 'trial' },
        now,
      ),
    ).toThrow('Pick how many days of trial to give.');
  });

  it('locks without touching the plan', () => {
    const next = applyAdminSubscriptionChange(
      { plan: 'growth', status: 'active' },
      { status: 'suspended' },
      now,
    );
    expect(next).toMatchObject({ plan: 'growth', status: 'suspended' });
  });

  it('ends a running trial now when the status changes to expired', () => {
    const end = new Date(now.getTime() + 5 * day).toISOString();
    const next = applyAdminSubscriptionChange(
      { plan: 'trial', status: 'trial', trialEndsAt: end },
      { status: 'expired' },
      now,
    );
    expect(next).toMatchObject({ plan: 'trial', status: 'expired' });
    expect(next.trialEndsAt).toBe(now.toISOString());
    const sub = resolveSubscription({ subscription: next }, now);
    expect(sub.status).toBe('expired');
    expect(sub.daysRemaining).toBe(0);
    expect(isSubscriptionLocked(sub)).toBe(true);
  });

  it('ends a trial still waiting for WhatsApp when expired by hand', () => {
    const next = applyAdminSubscriptionChange(
      {
        plan: 'trial',
        status: 'trial',
        trialEndsAt: null,
        trialStartsOnWhatsApp: true,
        trialDays: 7,
      },
      { status: 'expired' },
      now,
    );
    expect(next).toMatchObject({
      status: 'expired',
      trialEndsAt: now.toISOString(),
      trialStartsOnWhatsApp: false,
    });
  });

  it('keeps a trial end that already passed when expired', () => {
    const end = new Date(now.getTime() - 2 * day).toISOString();
    const next = applyAdminSubscriptionChange(
      { plan: 'trial', status: 'trial', trialEndsAt: end },
      { status: 'expired' },
      now,
    );
    expect(next.trialEndsAt).toBe(end);
  });

  it('does not add a trial end when an active plan is expired', () => {
    const next = applyAdminSubscriptionChange(
      { plan: 'growth', status: 'active', trialEndsAt: null },
      { status: 'expired' },
      now,
    );
    expect(next).toMatchObject({
      plan: 'growth',
      status: 'expired',
      trialEndsAt: null,
    });
  });
});

describe('sign-up trial', () => {
  it('opens for 24 hours, then locks', () => {
    const settings = buildTrialSettings({ trialDays: SIGNUP_TRIAL_DAYS });
    const start = Date.now();
    const during = resolveSubscription(
      settings,
      new Date(start + 23 * 3600_000),
    );
    expect(during.status).toBe('trial');
    expect(isSubscriptionLocked(during)).toBe(false);
    const after = resolveSubscription(
      settings,
      new Date(start + 25 * 3600_000),
    );
    expect(after.status).toBe('expired');
    expect(isSubscriptionLocked(after)).toBe(true);
  });
});

describe('Your Business form after sign-up (needsBusinessBrief)', () => {
  const base = {
    orgOnboarding: {},
    userOnboarding: {},
    orgCompleteComputed: false,
    subscription: resolveSubscription({}),
  } as const;
  const summary = (
    role: string,
    signupBrief?: { required?: boolean; submittedAt?: string } | null,
  ) => buildOnboardingSummary({ ...base, role, signupBrief });

  it('asks a new sign-up owner until the form is submitted', () => {
    expect(summary('owner', { required: true }).needsBusinessBrief).toBe(true);
    expect(summary('admin', { required: true }).needsBusinessBrief).toBe(true);
    expect(
      summary('owner', { required: true, submittedAt: '2026-11-16T10:00:00Z' })
        .needsBusinessBrief,
    ).toBe(false);
  });

  it('never asks existing organizations or team members', () => {
    expect(summary('owner', undefined).needsBusinessBrief).toBe(false);
    expect(summary('owner', null).needsBusinessBrief).toBe(false);
    expect(summary('owner', {}).needsBusinessBrief).toBe(false);
    expect(summary('agent', { required: true }).needsBusinessBrief).toBe(false);
  });
});
