import { notifyInstantFor, weekEndKeyFor, weekNoFor, weekStartFor, weekStartKeyFor } from './ai-tuneup.rotation.util.js';

const IST = 'Asia/Kolkata';

describe('ai-tuneup rotation util', () => {
  it('week starts on Monday 00:00 org time around the Sunday/Monday midnight in IST', () => {
    // Sunday 2026-11-01 23:30 IST = 18:00 UTC → still the week of Monday 2026-10-26.
    expect(weekStartKeyFor(new Date('2026-11-01T18:00:00.000Z'), IST)).toBe('2026-10-26');
    // Monday 2026-11-02 00:30 IST = Sunday 19:00 UTC → new week.
    expect(weekStartKeyFor(new Date('2026-11-01T19:00:00.000Z'), IST)).toBe('2026-11-02');
    // Monday 00:00 IST is 18:30 UTC the day before.
    expect(weekStartFor(new Date('2026-11-04T10:00:00.000Z'), IST).toISOString()).toBe('2026-11-01T18:30:00.000Z');
    expect(weekEndKeyFor('2026-11-02')).toBe('2026-11-08');
  });

  it('a Sunday in UTC can already be Monday in a zone east of UTC', () => {
    // 2026-11-01 20:00 UTC is Monday 07:00 in Auckland (UTC+13 in November).
    expect(weekStartKeyFor(new Date('2026-11-01T20:00:00.000Z'), 'Pacific/Auckland')).toBe('2026-11-02');
    expect(weekStartKeyFor(new Date('2026-11-01T20:00:00.000Z'), 'America/Los_Angeles')).toBe('2026-10-26');
  });

  it('weekNoFor rotates 1..4 from the anchor, first run is week 1, across a year boundary', () => {
    expect(weekNoFor('2026-11-02', null)).toBe(1);
    expect(weekNoFor('2026-11-02', '2026-11-02')).toBe(1);
    expect(weekNoFor('2026-11-09', '2026-11-02')).toBe(2);
    expect(weekNoFor('2026-11-16', '2026-11-02')).toBe(3);
    expect(weekNoFor('2026-11-23', '2026-11-02')).toBe(4);
    expect(weekNoFor('2026-11-30', '2026-11-02')).toBe(1);
    // Anchor 2026-12-14 → 2026-12-21 (2), 12-28 (3), 2027-01-04 (4), 2027-01-11 (1).
    expect(weekNoFor('2027-01-04', '2026-12-14')).toBe(4);
    expect(weekNoFor('2027-01-11', '2026-12-14')).toBe(1);
    // A week before the anchor (clock skew) still yields a valid slot.
    expect([1, 2, 3, 4]).toContain(weekNoFor('2026-10-26', '2026-11-02'));
    expect(weekNoFor('garbage', '2026-11-02')).toBe(1);
  });

  it('notifyInstantFor gives weekday/hour in org time', () => {
    // Monday 09:00 IST = 03:30 UTC.
    expect(notifyInstantFor('2026-11-02', 1, 9, IST).toISOString()).toBe('2026-11-02T03:30:00.000Z');
    // Wednesday 18:00 IST.
    expect(notifyInstantFor('2026-11-02', 3, 18, IST).toISOString()).toBe('2026-11-04T12:30:00.000Z');
  });
});
