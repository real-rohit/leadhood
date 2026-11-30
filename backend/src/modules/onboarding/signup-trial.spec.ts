import {
  buildWaitingTrialSettings,
  clampSignupTrialDays,
  formatTrialRemaining,
  isSubscriptionLocked,
  isWaitingTrial,
  resolveSubscription,
  startWaitingTrial,
} from './subscription.util';
import { SignupTrialService } from './signup-trial.service';

const now = new Date('2026-11-17T10:00:00.000Z');
const day = 24 * 60 * 60 * 1000;

/** A drizzle-like chain: every call returns the chain; awaiting it gives the next queued result. */
function fakeDb(results: unknown[]) {
  const calls: Array<{ op: string; args: unknown[] }> = [];
  const next = () => (results.length ? results.shift() : []);
  const chain: any = new Proxy(
    {},
    {
      get(_t, prop: string) {
        if (prop === 'then') {
          const value = next();
          return (resolve: (v: unknown) => void) => resolve(value);
        }
        return (...args: unknown[]) => {
          calls.push({ op: prop, args });
          return chain;
        };
      },
    },
  );
  const db: any = {
    select: (...a: unknown[]) => (calls.push({ op: 'select', args: a }), chain),
    update: (...a: unknown[]) => (calls.push({ op: 'update', args: a }), chain),
    insert: (...a: unknown[]) => (calls.push({ op: 'insert', args: a }), chain),
    execute: async () => next(),
  };
  return { db, calls };
}

describe('waiting trial (starts at the first WhatsApp connect)', () => {
  it('a new sign-up waits: trial status, no end, not locked, no countdown', () => {
    const settings = buildWaitingTrialSettings({ trialDays: 7 });
    const sub = resolveSubscription(settings, now);
    expect(sub).toMatchObject({
      plan: 'trial',
      status: 'trial',
      trialEndsAt: null,
      trialStartsOnWhatsApp: true,
      trialStartedAt: null,
      trialDays: 7,
      daysRemaining: null,
      hoursRemaining: null,
    });
    expect(isSubscriptionLocked(sub)).toBe(false);
    expect(formatTrialRemaining(sub)).toBe(
      'Trial starts when you connect WhatsApp or Instagram',
    );
    // Waiting forever never turns into "expired".
    expect(
      resolveSubscription(settings, new Date(now.getTime() + 90 * day)).status,
    ).toBe('trial');
  });

  it('starts at the connect moment with the days given at sign-up', () => {
    const settings = buildWaitingTrialSettings({ trialDays: 7 });
    const connectedAt = new Date(now.getTime() + 3 * day);
    const next = startWaitingTrial(settings.subscription, connectedAt, 14)!;
    expect(next.trialStartedAt).toBe(connectedAt.toISOString());
    expect(next.trialEndsAt).toBe(
      new Date(connectedAt.getTime() + 7 * day).toISOString(),
    );
    const sub = resolveSubscription({ subscription: next }, connectedAt);
    expect(sub.trialStartsOnWhatsApp).toBe(false);
    expect(sub.daysRemaining).toBe(7);
    // 7 days later it expires like any trial.
    expect(
      resolveSubscription(
        { subscription: next },
        new Date(connectedAt.getTime() + 7 * day + 1000),
      ).status,
    ).toBe('expired');
  });

  it('a second connect never moves the end date', () => {
    const first = startWaitingTrial(
      buildWaitingTrialSettings({ trialDays: 7 }).subscription,
      now,
    )!;
    expect(isWaitingTrial({ subscription: first })).toBe(false);
    expect(startWaitingTrial(first, new Date(now.getTime() + day))).toBeNull();
  });

  it('existing orgs are untouched: old 24-hour trials, paid plans, no subscription block', () => {
    const oldTrial = {
      plan: 'trial',
      status: 'trial',
      trialEndsAt: new Date(now.getTime() + 5 * 3600_000).toISOString(),
    };
    const paid = { plan: 'growth', status: 'active', trialEndsAt: null };
    const malformed = { plan: 'trial', status: 'trial', trialEndsAt: null };
    for (const raw of [oldTrial, paid, malformed]) {
      expect(isWaitingTrial({ subscription: raw })).toBe(false);
      expect(startWaitingTrial(raw, now)).toBeNull();
      expect(
        resolveSubscription({ subscription: raw }, now).trialStartsOnWhatsApp,
      ).toBe(false);
    }
    expect(resolveSubscription({}, now)).toMatchObject({
      status: 'active',
      trialStartsOnWhatsApp: false,
      trialDays: null,
    });
    expect(
      resolveSubscription({ subscription: oldTrial }, now).hoursRemaining,
    ).toBe(5);
  });

  it('a waiting org that pays or gets days by hand stops waiting', () => {
    const waiting = buildWaitingTrialSettings({ trialDays: 7 }).subscription;
    expect(
      resolveSubscription(
        { subscription: { ...waiting, status: 'active', plan: 'growth' } },
        now,
      ).trialStartsOnWhatsApp,
    ).toBe(false);
    expect(
      resolveSubscription(
        {
          subscription: {
            ...waiting,
            trialEndsAt: new Date(now.getTime() + day).toISOString(),
          },
        },
        now,
      ).trialStartsOnWhatsApp,
    ).toBe(false);
  });

  it('trial length setting is clamped (default 7, 1-60)', () => {
    expect(clampSignupTrialDays(undefined)).toBe(7);
    expect(clampSignupTrialDays('abc')).toBe(7);
    expect(clampSignupTrialDays(0)).toBe(1);
    expect(clampSignupTrialDays(500)).toBe(60);
    expect(clampSignupTrialDays(10.7)).toBe(10);
    expect(
      buildWaitingTrialSettings({ trialDays: 99 }).subscription.trialDays,
    ).toBe(60);
  });
});

describe('SignupTrialService', () => {
  const waitingSettings = () => ({
    ...buildWaitingTrialSettings({ trialDays: 7 }),
    signupBrief: { required: true },
  });

  it('reads the platform setting (default 7 when unset)', async () => {
    const { db } = fakeDb([[]]);
    const svc = new SignupTrialService({ db } as any);
    await expect(svc.getSettings()).resolves.toEqual({ trialDays: 7, startAfterDays: 3 });
    const { db: db2 } = fakeDb([[{ value: { trialDays: 14 } }]]);
    await expect(
      new SignupTrialService({ db: db2 } as any).getSettings(),
    ).resolves.toEqual({ trialDays: 14, startAfterDays: 3 });
  });

  it('before the connect: no trial start (no connected number)', async () => {
    const events = { emit: jest.fn() };
    const { db, calls } = fakeDb([[] /* no connected WhatsApp */]);
    const svc = new SignupTrialService({ db } as any, events as any);
    await expect(
      svc.startIfConnected('org-1', waitingSettings(), now),
    ).resolves.toBeNull();
    expect(calls.some((c) => c.op === 'update')).toBe(false);
    expect(events.emit).not.toHaveBeenCalled();
  });

  it('after the connect: starts once, writes the end date and emits trial.started', async () => {
    const events = { emit: jest.fn() };
    const settings = waitingSettings();
    const { db, calls } = fakeDb([
      [{ id: 'wa-1' }], // a connected number
      [{ settings }], // org row read again inside start()
      [{ value: { trialDays: 30 } }], // platform setting (only a fallback: the org keeps its 7)
      [{ id: 'org-1' }], // update won
    ]);
    const svc = new SignupTrialService({ db } as any, events as any);
    const started = await svc.startIfConnected('org-1', settings, now);
    expect(started?.subscription).toMatchObject({
      trialDays: 7,
      trialStartedAt: now.toISOString(),
      trialEndsAt: new Date(now.getTime() + 7 * day).toISOString(),
    });
    expect(started?.signupBrief).toEqual({ required: true });
    expect(calls.some((c) => c.op === 'update')).toBe(true);
    expect(events.emit).toHaveBeenCalledWith('trial.started', {
      organizationId: 'org-1',
      trialStartedAt: now.toISOString(),
      trialEndsAt: new Date(now.getTime() + 7 * day).toISOString(),
      trialDays: 7,
    });
  });

  it('a race lost (update matched no row) emits nothing', async () => {
    const events = { emit: jest.fn() };
    const settings = waitingSettings();
    const { db } = fakeDb([
      [{ id: 'wa-1' }],
      [{ settings }],
      [],
      [] /* update matched nothing */,
    ]);
    const svc = new SignupTrialService({ db } as any, events as any);
    await expect(
      svc.startIfConnected('org-1', settings, now),
    ).resolves.toBeNull();
    expect(events.emit).not.toHaveBeenCalled();
  });

  it('existing orgs cost no query and are never changed', async () => {
    const { db, calls } = fakeDb([]);
    const svc = new SignupTrialService({ db } as any);
    const old = {
      subscription: {
        plan: 'trial',
        status: 'trial',
        trialEndsAt: new Date(now.getTime() + day).toISOString(),
      },
    };
    await expect(svc.startIfConnected('org-old', old, now)).resolves.toBeNull();
    await expect(svc.startIfConnected('org-none', {}, now)).resolves.toBeNull();
    await expect(
      svc.startIfConnected(
        'org-paid',
        { subscription: { plan: 'growth', status: 'active' } },
        now,
      ),
    ).resolves.toBeNull();
    expect(calls).toHaveLength(0);
  });

  it('an Instagram-only business: the trial starts when Instagram connects', async () => {
    const settings = waitingSettings();
    const { db } = fakeDb([
      [], // no WhatsApp
      [{ id: 'ig-1' }], // a connected Instagram account
      [{ settings }],
      [], // platform setting (defaults)
      [{ id: 'org-1' }],
    ]);
    const svc = new SignupTrialService({ db } as any);
    const started = await svc.startIfConnected('org-1', settings, now);
    expect(started?.subscription).toMatchObject({ trialStartedAt: now.toISOString() });
  });

  it('no channel: the sweep starts the trial on sign-up + 3 days, not later', async () => {
    const settings = waitingSettings();
    const signedUp = new Date(now.getTime() - 5 * day);
    const { db } = fakeDb([
      [], // setting row (defaults: 3 days)
      [{ id: 'a', connected: false, createdAt: signedUp }],
      [{ settings }],
      [{ id: 'a' }],
    ]);
    const events = { emit: jest.fn() };
    const svc = new SignupTrialService({ db } as any, events as any);
    await expect(svc.sweep(now)).resolves.toBe(1);
    expect(events.emit).toHaveBeenCalledWith('trial.started', expect.objectContaining({
      trialStartedAt: new Date(signedUp.getTime() + 3 * day).toISOString(),
    }));
  });

  it('the sweep starts every waiting org with a connected number', async () => {
    const s1 = waitingSettings();
    const s2 = waitingSettings();
    const { db } = fakeDb([
      [], // setting row (defaults)
      [
        { id: 'a', connected: true, createdAt: now },
        { id: 'b', connected: true, createdAt: now },
      ], // execute(): waiting orgs
      [{ settings: s1 }],
      [{ id: 'a' }],
      [{ settings: s2 }],
      [{ id: 'b' }],
    ]);
    const svc = new SignupTrialService({ db } as any);
    await expect(svc.sweep(now)).resolves.toBe(2);
  });

  it('saves a clamped length (super admin path)', async () => {
    const { db, calls } = fakeDb([
      [],
      [],
      [{ value: { trialDays: 60, startAfterDays: 3 } }],
    ]);
    const svc = new SignupTrialService({ db } as any);
    await expect(svc.setSettings({ trialDays: 120 }, 'admin')).resolves.toEqual(
      { trialDays: 60, startAfterDays: 3 },
    );
    const values = calls.find((c) => c.op === 'values');
    expect(values?.args[0]).toMatchObject({
      key: 'signup_trial',
      value: { trialDays: 60 },
    });
  });
});

describe('trial fallback start (no channel connected)', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { trialFallbackStart } = require('./signup-trial.service.js') as typeof import('./signup-trial.service.js');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { clampTrialStartAfterDays } = require('./subscription.util.js') as typeof import('./subscription.util.js');
  const signedUp = new Date('2026-11-17T10:00:00.000Z');

  it('starts on sign-up + N days once that day has passed', () => {
    const now = new Date('2026-11-20T12:00:00.000Z');
    expect(trialFallbackStart(signedUp, 3, now)?.toISOString()).toBe('2026-11-20T10:00:00.000Z');
  });

  it('does not start before the day', () => {
    expect(trialFallbackStart(signedUp, 3, new Date('2026-11-20T09:59:00.000Z'))).toBeNull();
  });

  it('0 days = only on connect', () => {
    expect(trialFallbackStart(signedUp, 0, new Date('2027-01-01T00:00:00.000Z'))).toBeNull();
  });

  it('setting is clamped to 0-30, default 3', () => {
    expect(clampTrialStartAfterDays(undefined)).toBe(3);
    expect(clampTrialStartAfterDays('')).toBe(3);
    expect(clampTrialStartAfterDays(-4)).toBe(0);
    expect(clampTrialStartAfterDays(99)).toBe(30);
    expect(clampTrialStartAfterDays(5.7)).toBe(5);
  });
});
