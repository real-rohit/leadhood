import { followupBucket } from './followup-bucket.util';
import { resolveFollowupPolicy } from './resolve-followup-policy.util';

const now = new Date('2026-09-28T12:00:00Z');
const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000).toISOString();
const policy = { hotWithinDays: 7, coldAfterDays: 30 };

describe('follow-up buckets (§10bh)', () => {
  it('hot: customer wrote within 7 days, or a buying-signal score of 30+', () => {
    expect(followupBucket({ lastCustomerAt: daysAgo(2), leadCreatedAt: daysAgo(40) }, policy, now)).toBe('hot');
    expect(followupBucket({ lastCustomerAt: daysAgo(20), buyingSignalScore: 30 }, policy, now)).toBe('hot');
  });

  it('warm: not recent, not hot, not yet cold — including new leads that never wrote', () => {
    expect(followupBucket({ lastCustomerAt: daysAgo(10) }, policy, now)).toBe('warm');
    expect(followupBucket({ lastCustomerAt: null, leadCreatedAt: daysAgo(3) }, policy, now)).toBe('warm');
  });

  it('cold: no customer message for 30+ days (never wrote → since the lead came in), even with a high score', () => {
    expect(followupBucket({ lastCustomerAt: daysAgo(31) }, policy, now)).toBe('cold');
    expect(followupBucket({ lastCustomerAt: null, leadCreatedAt: daysAgo(45) }, policy, now)).toBe('cold');
    expect(followupBucket({ lastCustomerAt: daysAgo(60), buyingSignalScore: 90 }, policy, now)).toBe('cold');
  });

  it('policy defaults 7 / 30, and cold always comes after hot', () => {
    expect(resolveFollowupPolicy({})).toMatchObject({ bucketsEnabled: true, hotWithinDays: 7, coldAfterDays: 30 });
    expect(
      resolveFollowupPolicy({ aiSettings: { followupPolicy: { hotWithinDays: 14, coldAfterDays: 10 } } }),
    ).toMatchObject({ hotWithinDays: 14, coldAfterDays: 15 });
  });
});
