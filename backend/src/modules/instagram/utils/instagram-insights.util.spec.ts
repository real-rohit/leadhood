import {
  addDays,
  dayForEndTime,
  daysToSync,
  engagementRate,
  mediaMetricsFor,
  metaDayOf,
  metaDayStart,
  parseDailySeries,
  parseInsightTotals,
  rejectedMetric,
  summarizeDaily,
} from './instagram-insights.util.js';

describe('instagram-insights.util', () => {
  it('finds Pacific midnight in summer and winter time', () => {
    expect(metaDayStart('2026-10-21').toISOString()).toBe(
      '2026-10-21T07:00:00.000Z',
    );
    expect(metaDayStart('2026-12-01').toISOString()).toBe(
      '2026-12-01T08:00:00.000Z',
    );
  });

  it('maps an instant to its Meta day', () => {
    // 3:30 PM IST on 22 Oct is 3 AM Pacific on 22 Oct.
    expect(metaDayOf(new Date('2026-10-22T10:00:00Z'))).toBe('2026-10-22');
    // 5 AM UTC is still the previous Pacific day.
    expect(metaDayOf(new Date('2026-10-22T05:00:00Z'))).toBe('2026-10-21');
  });

  it('labels a daily value by the day it covers, not its end time', () => {
    // Real response from 2026-10-22: reach 19172 ended at 2026-10-21T07:00.
    expect(dayForEndTime('2026-10-21T07:00:00+0000')).toBe('2026-10-20');
    expect(dayForEndTime('2026-12-02T08:00:00+0000')).toBe('2026-12-01');
  });

  it('backfills 28 days first, then re-reads the last 3', () => {
    const now = new Date('2026-10-22T10:00:00Z');
    const first = daysToSync(now, false);
    expect(first).toHaveLength(28);
    expect(first[first.length - 1]).toBe('2026-10-22');
    expect(first[0]).toBe(addDays('2026-10-22', -27));
    expect(daysToSync(now, true)).toEqual([
      '2026-10-20',
      '2026-10-21',
      '2026-10-22',
    ]);
  });

  it('parses total_value and time-series responses', () => {
    expect(
      parseInsightTotals([
        { name: 'reach', total_value: { value: 1988 } },
        { name: 'likes', values: [{ value: 3 }, { value: 7 }] },
        { name: 'bad', total_value: { value: 'x' } },
      ]),
    ).toEqual({ reach: 1988, likes: 7, bad: null });

    expect(
      parseDailySeries({
        name: 'follower_count',
        values: [
          { value: 12, end_time: '2026-10-21T07:00:00+0000' },
          { value: -2, end_time: '2026-10-22T07:00:00+0000' },
        ],
      }),
    ).toEqual({ '2026-10-20': 12, '2026-10-21': -2 });
  });

  it('picks per-type post metrics', () => {
    expect(mediaMetricsFor('REELS')).toContain('ig_reels_avg_watch_time');
    expect(mediaMetricsFor('FEED')).toContain('profile_visits');
    expect(mediaMetricsFor('FEED')).not.toContain('ig_reels_avg_watch_time');
  });

  it('spots which metric Meta rejected', () => {
    const req = ['reach', 'total_interactions', 'profile_links_taps'];
    expect(
      rejectedMetric(
        '(#100) metric[2] must be one of the following values: reach, total_interactions. profile_links_taps is not supported',
        req,
      ),
    ).toBe('profile_links_taps');
    expect(
      rejectedMetric(
        'The value must be one of the following values: reach, profile_links_taps',
        req,
      ),
    ).toBe('total_interactions');
    expect(
      rejectedMetric('Unsupported metric: profile_links_taps', req),
    ).toBe('profile_links_taps');
    expect(rejectedMetric('Error validating access token', req)).toBeNull();
  });

  it('sums additive numbers and averages reach', () => {
    const row = (day: string, reach: number | null, likes: number | null) => ({
      day,
      followersCount: null,
      followerGain: 1,
      reach,
      views: 10,
      accountsEngaged: null,
      totalInteractions: 5,
      likes,
      comments: null,
      shares: null,
      saves: null,
      replies: null,
      profileLinksTaps: null,
    });
    const s = summarizeDaily([
      row('2026-10-20', 100, 2),
      row('2026-10-21', 300, null),
      { ...row('2026-10-22', null, 1), followersCount: 5400 },
    ]);
    expect(s.views).toBe(30);
    expect(s.likes).toBe(3);
    expect(s.followerGain).toBe(3);
    expect(s.avgDailyReach).toBe(200);
    expect(s.peakReachDay).toEqual({ day: '2026-10-21', reach: 300 });
    expect(s.followersLatest).toBe(5400);
  });

  it('computes engagement rate as a percentage', () => {
    expect(engagementRate(50, 1000)).toBe(5);
    expect(engagementRate(1, 3)).toBe(33.33);
    expect(engagementRate(5, 0)).toBeNull();
  });
});
