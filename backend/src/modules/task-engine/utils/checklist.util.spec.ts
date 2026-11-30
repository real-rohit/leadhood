import {
  fallsOn,
  normalizeFrequency,
  occurrencesBetween,
  occurrencesToEnsure,
  shiftForHoliday,
} from './checklist.util.js';

const allDays = {
  workingDays: [0, 1, 2, 3, 4, 5, 6],
  holidays: [] as string[],
};
const noSunday = { workingDays: [1, 2, 3, 4, 5, 6], holidays: [] as string[] };

describe('normalizeFrequency', () => {
  it('fills the defaults the screen leaves blank', () => {
    expect(
      normalizeFrequency({ kind: 'weekly', time: '10:00' }).weekdays,
    ).toEqual([1]);
    expect(
      normalizeFrequency({ kind: 'fortnightly', time: '10:00' }).monthDays,
    ).toEqual([1, 15]);
    expect(
      normalizeFrequency({ kind: 'quarterly', time: '10:00' }).months,
    ).toEqual([1, 4, 7, 10]);
    expect(normalizeFrequency({ kind: 'daily', time: '10:00' })).toEqual({
      kind: 'daily',
      time: '10:00',
    });
  });

  it('refuses a bad kind or time and drops out-of-range numbers', () => {
    expect(() => normalizeFrequency({ kind: 'hourly', time: '10:00' })).toThrow(
      /checklist.pickFrequency/,
    );
    expect(() => normalizeFrequency({ kind: 'daily', time: '25:00' })).toThrow(
      /checklist.badTime/,
    );
    expect(
      normalizeFrequency({
        kind: 'monthly',
        time: '09:30',
        monthDays: [0, 10, 10, 40],
      }).monthDays,
    ).toEqual([10]);
  });
});

describe('fallsOn', () => {
  it('daily, optionally on chosen weekdays', () => {
    expect(fallsOn({ kind: 'daily', time: '10:00' }, '2026-10-18')).toBe(true);
    expect(
      fallsOn(
        { kind: 'daily', time: '10:00', weekdays: [1, 2, 3, 4, 5, 6] },
        '2026-10-18',
      ),
    ).toBe(false); // Sunday
  });

  it('weekly on Saturday ("Har Shani")', () => {
    const f = { kind: 'weekly' as const, time: '10:00', weekdays: [6] };
    expect(fallsOn(f, '2026-10-17')).toBe(true);
    expect(fallsOn(f, '2026-10-16')).toBe(false);
  });

  it('31st falls on the last day of shorter months, and Feb in a leap year', () => {
    const f = { kind: 'monthly' as const, time: '10:00', monthDays: [31] };
    expect(fallsOn(f, '2026-11-30')).toBe(true);
    expect(fallsOn(f, '2026-11-29')).toBe(false);
    expect(fallsOn(f, '2027-02-28')).toBe(true);
    expect(fallsOn(f, '2028-02-29')).toBe(true);
    expect(fallsOn(f, '2028-02-28')).toBe(false);
  });

  it('quarterly 5 Jan / Apr / Jul / Oct and yearly 1 Mar', () => {
    const q = {
      kind: 'quarterly' as const,
      time: '10:00',
      months: [1, 4, 7, 10],
      monthDays: [5],
    };
    expect(fallsOn(q, '2026-10-05')).toBe(true);
    expect(fallsOn(q, '2026-11-05')).toBe(false);
    const y = {
      kind: 'yearly' as const,
      time: '10:00',
      months: [3],
      monthDays: [1],
    };
    expect(fallsOn(y, '2027-03-01')).toBe(true);
  });
});

describe('holiday rule', () => {
  const cal = { workingDays: [1, 2, 3, 4, 5, 6], holidays: ['2026-10-20'] };

  it('moves to the next or previous working day, or skips', () => {
    expect(shiftForHoliday('2026-10-18', 'next_working_day', cal)).toBe(
      '2026-10-19',
    ); // Sun → Mon
    expect(shiftForHoliday('2026-10-20', 'next_working_day', cal)).toBe(
      '2026-10-21',
    ); // holiday → Wed
    expect(shiftForHoliday('2026-10-18', 'previous_working_day', cal)).toBe(
      '2026-10-17',
    );
    expect(shiftForHoliday('2026-10-18', 'skip', cal)).toBeNull();
    expect(shiftForHoliday('2026-10-19', 'skip', cal)).toBe('2026-10-19');
  });

  it('gives up instead of looping when nothing is a working day', () => {
    expect(
      shiftForHoliday('2026-10-18', 'next_working_day', {
        workingDays: [],
        holidays: [],
      }),
    ).toBeNull();
  });
});

describe('occurrences', () => {
  it('lists a fortnightly checklist ("1 aur 15") over a month', () => {
    const f = normalizeFrequency({ kind: 'fortnightly', time: '10:00' });
    expect(
      occurrencesBetween(f, 'skip', allDays, '2026-10-01', '2026-10-31').map(
        (o) => o.plannedFor,
      ),
    ).toEqual(['2026-10-01', '2026-10-15']);
  });

  it('ensures today plus the next one, never the past', () => {
    const f = normalizeFrequency({ kind: 'daily', time: '10:00' });
    expect(
      occurrencesToEnsure(
        f,
        'next_working_day',
        allDays,
        '2026-10-01',
        '2026-10-15',
      ),
    ).toEqual([
      { plannedFor: '2026-10-15', dueKey: '2026-10-15' },
      { plannedFor: '2026-10-16', dueKey: '2026-10-16' },
    ]);
  });

  it('a holiday-shifted occurrence lands on the working day after it', () => {
    // Sunday's daily item moves to Monday, where Monday's own item also is.
    const f = normalizeFrequency({ kind: 'daily', time: '10:00' });
    const got = occurrencesToEnsure(
      f,
      'next_working_day',
      noSunday,
      '2026-10-01',
      '2026-10-19',
    );
    expect(got.map((o) => `${o.plannedFor}>${o.dueKey}`)).toEqual([
      '2026-10-18>2026-10-19',
      '2026-10-19>2026-10-19',
      '2026-10-20>2026-10-20',
    ]);
  });

  it('starts no earlier than starts_on and finds the next yearly date', () => {
    const f = normalizeFrequency({
      kind: 'yearly',
      time: '10:00',
      months: [3],
      monthDays: [1],
    });
    expect(
      occurrencesToEnsure(f, 'skip', allDays, '2026-11-05', '2026-11-05'),
    ).toEqual([{ plannedFor: '2027-03-01', dueKey: '2027-03-01' }]);
    const d = normalizeFrequency({ kind: 'daily', time: '10:00' });
    expect(
      occurrencesToEnsure(d, 'skip', allDays, '2026-11-05', '2026-10-30'),
    ).toEqual([{ plannedFor: '2026-11-05', dueKey: '2026-11-05' }]);
  });
});
