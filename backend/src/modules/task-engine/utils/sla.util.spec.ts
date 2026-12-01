import { computeDueAt, hoursLate } from './sla.util.js';

const IST = 'Asia/Kolkata';
const allDays = {
  timeZone: IST,
  workingDays: [0, 1, 2, 3, 4, 5, 6],
  holidays: [],
};

describe('computeDueAt', () => {
  it('adds plain hours when every day is a working day', () => {
    const base = new Date('2026-09-22T05:00:00.000Z');
    expect(computeDueAt(base, 240, allDays)?.toISOString()).toBe(
      '2026-10-02T05:00:00.000Z',
    );
  });

  it('returns null when the step has no deadline', () => {
    expect(computeDueAt(new Date(), null, allDays)).toBeNull();
  });

  it('pushes the deadline past a holiday by a full day', () => {
    // Block arrives Mon 2 Nov 10:30 IST; Tenex 2 days; Wed 4 Nov is a holiday.
    const base = new Date('2026-11-02T05:00:00.000Z');
    const due = computeDueAt(base, 48, {
      ...allDays,
      holidays: [{ date: '2026-11-04' }],
    });
    expect(due?.toISOString()).toBe('2026-11-05T05:00:00.000Z');
  });

  it('skips non-working weekdays in the org timezone', () => {
    // Sat 10 Oct 2026 10:30 IST + 24h with Sunday off → Mon 12 Oct 10:30 IST.
    const base = new Date('2026-10-10T05:00:00.000Z');
    const due = computeDueAt(base, 24, {
      ...allDays,
      workingDays: [1, 2, 3, 4, 5, 6],
    });
    expect(due?.toISOString()).toBe('2026-10-12T05:00:00.000Z');
  });

  it('matches the spec story: Vacuum done 3 Oct → Cutting due 13 Oct', () => {
    const vacuumDone = new Date('2026-10-03T06:00:00.000Z');
    expect(computeDueAt(vacuumDone, 240, allDays)?.toISOString()).toBe(
      '2026-10-13T06:00:00.000Z',
    );
  });
});

describe('hoursLate', () => {
  it('counts whole hours past the deadline', () => {
    const due = new Date('2026-10-13T06:00:00.000Z');
    expect(hoursLate(due, new Date('2026-10-14T07:30:00.000Z'))).toBe(25);
    expect(hoursLate(due, new Date('2026-10-12T07:30:00.000Z'))).toBe(0);
    expect(hoursLate(null)).toBe(0);
  });
});
