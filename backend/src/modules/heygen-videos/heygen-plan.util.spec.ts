import {
  CATCH_UP_MS,
  MAX_PENDING_DRAFTS,
  draftsAllowed,
  dueSlot,
  likeEscape,
  monthStartUtc,
  nextRunAt,
  nextTopics,
  normalizePlanDays,
  normalizePlanTime,
  normalizePlanTopics,
  offerIdea,
  planTitle,
} from './heygen-plan.util.js';

const IST = 'Asia/Kolkata';
// Wednesday 2026-11-04 10:00 IST = 04:30 UTC.
const WED_10_IST = new Date('2026-11-04T04:30:00.000Z');

describe('heygen plan util', () => {
  it('normalizes time, days and topics', () => {
    expect(normalizePlanTime('9:05')).toBe('09:05');
    expect(() => normalizePlanTime('24:00')).toThrow();
    expect(() => normalizePlanTime('10.30')).toThrow();
    expect(normalizePlanDays([5, 1, 1, 3])).toEqual([1, 3, 5]);
    expect(() => normalizePlanDays([7])).toThrow();
    expect(normalizePlanTopics([' Kitchen  tops ', 'kitchen tops', '', 'Flooring'])).toEqual(['Kitchen tops', 'Flooring']);
    expect(() => normalizePlanTopics(Array.from({ length: 51 }, (_, i) => `t${i}`))).toThrow();
  });

  it('runs a slot once, on plan days, within the catch-up window', () => {
    const plan = { days: [3], time: '10:00', lastRunAt: null };
    expect(dueSlot(plan, new Date(WED_10_IST.getTime() - 60_000), IST)).toBeNull();
    expect(dueSlot(plan, WED_10_IST, IST)?.toISOString()).toBe(WED_10_IST.toISOString());
    expect(dueSlot(plan, new Date(WED_10_IST.getTime() + 15 * 60_000), IST)).not.toBeNull();
    expect(dueSlot(plan, new Date(WED_10_IST.getTime() + CATCH_UP_MS + 60_000), IST)).toBeNull();
    expect(dueSlot({ ...plan, lastRunAt: new Date(WED_10_IST.getTime() + 1000) }, new Date(WED_10_IST.getTime() + 60_000), IST)).toBeNull();
    // Ran yesterday: today's slot is still due.
    expect(dueSlot({ ...plan, lastRunAt: new Date(WED_10_IST.getTime() - 86_400_000) }, WED_10_IST, IST)).not.toBeNull();
    expect(dueSlot({ ...plan, days: [4] }, WED_10_IST, IST)).toBeNull();
  });

  it('finds the next run for the plan screen', () => {
    const plan = { days: [3, 5], time: '10:00', lastRunAt: WED_10_IST };
    // Wednesday's slot already ran → Friday 10:00 IST.
    expect(nextRunAt(plan, new Date(WED_10_IST.getTime() + 60_000), IST)?.toISOString()).toBe('2026-11-06T04:30:00.000Z');
    expect(nextRunAt({ ...plan, days: [] }, WED_10_IST, IST)).toBeNull();
  });

  it('starts the month at local midnight on the 1st', () => {
    expect(monthStartUtc(WED_10_IST, IST).toISOString()).toBe('2026-10-31T18:30:00.000Z');
  });

  it('takes topics in turn and wraps around', () => {
    expect(nextTopics(['a', 'b', 'c'], 2, 2)).toEqual({ picked: ['c', 'a'], cursor: 1 });
    expect(nextTopics(['a'], 5, 3)).toEqual({ picked: ['a'], cursor: 0 });
    expect(nextTopics([], 0, 2)).toEqual({ picked: [], cursor: 0 });
  });

  it('never writes past the monthly limit or the waiting queue', () => {
    expect(draftsAllowed({ videosPerRun: 3, monthlyMaxVideos: 8, madeThisMonth: 0, pending: 0 })).toBe(3);
    expect(draftsAllowed({ videosPerRun: 3, monthlyMaxVideos: 8, madeThisMonth: 6, pending: 1 })).toBe(1);
    expect(draftsAllowed({ videosPerRun: 3, monthlyMaxVideos: 8, madeThisMonth: 8, pending: 0 })).toBe(0);
    expect(draftsAllowed({ videosPerRun: 3, monthlyMaxVideos: 60, madeThisMonth: 0, pending: MAX_PENDING_DRAFTS - 1 })).toBe(1);
    expect(draftsAllowed({ videosPerRun: 1, monthlyMaxVideos: 60, madeThisMonth: 0, pending: MAX_PENDING_DRAFTS })).toBe(0);
  });

  it('builds titles, offer ideas and safe LIKE patterns', () => {
    expect(planTitle('New:', 'Makrana White slabs')).toBe('New: Makrana White slabs');
    expect(planTitle('New:', 'new: Makrana')).toBe('new: Makrana');
    expect(planTitle(null, 'x'.repeat(200))).toHaveLength(120);
    expect(offerIdea({ title: 'Diwali offer', details: '10% off Statuario', occasion: 'Diwali' })).toBe(
      'Announce this offer: Diwali offer. Terms exactly as written: 10% off Statuario. Occasion: Diwali.',
    );
    expect(likeEscape('50%_off\\')).toBe('50\\%\\_off\\\\');
  });
});
