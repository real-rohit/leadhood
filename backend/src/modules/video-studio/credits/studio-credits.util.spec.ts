import {
  chargedCredits,
  estimateGapPct,
  expiringPacks,
  normalizeIdempotencyKey,
  percentile,
  progressStage,
  queuePosition,
  refundLines,
} from './studio-credits.util.js';
import { STUDIO_RATE_LIMITED, StudioRateLimitGuard, studioRateKey } from './studio-rate-limit.guard.js';

describe('studio credits util', () => {
  it('keeps a usable idempotency key and replaces a bad one', () => {
    expect(normalizeIdempotencyKey('abc-123:x', () => 'n')).toBe('abc-123:x');
    expect(normalizeIdempotencyKey('  k1  ', () => 'n')).toBe('k1');
    expect(normalizeIdempotencyKey('', () => 'n')).toBe('auto:n');
    expect(normalizeIdempotencyKey('bad key with spaces', () => 'n')).toBe('auto:n');
    expect(normalizeIdempotencyKey('x'.repeat(121), () => 'n')).toBe('auto:n');
    expect(normalizeIdempotencyKey(42, () => 'n')).toBe('auto:n');
  });

  it('refunds only positive metered charges, per account, minus what was refunded', () => {
    const lines = [
      { billedBy: 'platform', credits: 4 },
      { billedBy: 'platform', credits: 1.5 },
      { billedBy: 'byok', credits: 9 },
      { billedBy: 'exempt', credits: 2 },
      { billedBy: 'platform', credits: -3 },
      { billedBy: 'onboarding', credits: 7 },
    ];
    expect(refundLines(lines)).toEqual([
      { billedBy: 'platform', credits: 5.5 },
      { billedBy: 'exempt', credits: 2 },
    ]);
    expect(refundLines(lines, 5.5)).toEqual([{ billedBy: 'exempt', credits: 2 }]);
    expect(refundLines(lines, 100)).toEqual([]);
    expect(chargedCredits(lines)).toBe(23.5);
  });

  it('gives the place in line (BullMQ lists waiting jobs newest first)', () => {
    const waiting = ['j3', 'j2', 'j1'];
    expect(queuePosition(waiting, 'j1')).toBe(1);
    expect(queuePosition(waiting, 'j3')).toBe(3);
    expect(queuePosition(waiting, 'jX')).toBeNull();
    expect(queuePosition(waiting, null)).toBeNull();
  });

  it('names the render phase and the edit step', () => {
    expect(progressStage('rendering', 'render', 1)).toBe('preparing');
    expect(progressStage('rendering', 'render', 50)).toBe('rendering');
    expect(progressStage('rendering', 'render', 95)).toBe('saving');
    expect(progressStage('processing', 'broll', 61)).toBe('broll');
    expect(progressStage('editing', null, 100)).toBeNull();
  });

  it('percentile and estimate gap', () => {
    expect(percentile([], 0.5)).toBeNull();
    expect(percentile([5, 1, 3], 0.5)).toBe(3);
    expect(percentile([1, 2, 3, 4], 0.9)).toBe(4);
    expect(estimateGapPct(10, 12)).toBe(20);
    expect(estimateGapPct(0, 12)).toBeNull();
  });

  it('lists packs that expire in the next 30 days, soonest first', () => {
    const now = new Date('2026-11-19T00:00:00Z');
    const out = expiringPacks(
      [
        { creditsLeft: 50, expiresAt: '2026-12-10T00:00:00Z' },
        { creditsLeft: 20, expiresAt: '2026-11-25T00:00:00Z' },
        { creditsLeft: 10, expiresAt: '2027-03-01T00:00:00Z' },
        { creditsLeft: 0, expiresAt: '2026-11-21T00:00:00Z' },
        { creditsLeft: 5, expiresAt: '2026-11-01T00:00:00Z' },
        { creditsLeft: 5, expiresAt: null },
      ],
      now,
    );
    expect(out).toEqual([
      { credits: 20, expiresAt: '2026-11-25T00:00:00.000Z' },
      { credits: 50, expiresAt: '2026-12-10T00:00:00.000Z' },
    ]);
  });
});

describe('StudioRateLimitGuard', () => {
  const ctxFor = (orgId: string | undefined) =>
    ({
      getHandler: () => () => undefined,
      switchToHttp: () => ({ getRequest: () => ({ user: orgId ? { organizationId: orgId } : undefined }) }),
    }) as never;

  function guard(bucket: 'paid' | 'agent' | undefined, store: Map<string, number>, fail = false) {
    const reflector = { get: () => bucket };
    const redis = {
      getClient: () => ({
        incr: async (k: string) => {
          if (fail) throw new Error('down');
          store.set(k, (store.get(k) ?? 0) + 1);
          return store.get(k);
        },
        expire: async () => 1,
      }),
    };
    return new StudioRateLimitGuard(reflector as never, redis as never);
  }

  it('lets 30 paid starts per org through in a window, then answers 429', async () => {
    const store = new Map<string, number>();
    const g = guard('paid', store);
    for (let i = 0; i < 30; i++) await expect(g.canActivate(ctxFor('org-1'))).resolves.toBe(true);
    await expect(g.canActivate(ctxFor('org-1'))).rejects.toMatchObject({ status: 429, response: { message: STUDIO_RATE_LIMITED } });
    // Another org has its own counter.
    await expect(g.canActivate(ctxFor('org-2'))).resolves.toBe(true);
  });

  it('passes routes without a bucket, calls without an org and a Redis outage', async () => {
    await expect(guard(undefined, new Map()).canActivate(ctxFor('o'))).resolves.toBe(true);
    await expect(guard('agent', new Map()).canActivate(ctxFor(undefined))).resolves.toBe(true);
    await expect(guard('agent', new Map(), true).canActivate(ctxFor('o'))).resolves.toBe(true);
  });

  it('uses fixed windows per bucket', () => {
    const t = 1_700_000_000_000;
    expect(studioRateKey('o', 'paid', t)).toBe(studioRateKey('o', 'paid', t + 1000));
    expect(studioRateKey('o', 'paid', t)).not.toBe(studioRateKey('o', 'agent', t));
  });
});
