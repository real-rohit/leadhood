import {
  answerText,
  conditionMatches,
  durationHours,
  equalShares,
  findField,
  hoursPerUnit,
  itemKeyOf,
  parseAnswerInstant,
  repeatSlotCount,
} from './ops-costing-booking.util.js';

const IST = 'Asia/Kolkata';

describe('ops costing booking util', () => {
  it('reads web (UTC Z), app (no offset) and picker datetimes', () => {
    const web = parseAnswerInstant('2026-10-19T03:30:00.000Z', IST)!;
    const app = parseAnswerInstant('2026-10-19T09:00:00.000', IST)!;
    const appMicros = parseAnswerInstant('2026-10-19T09:00:00.123456', IST)!;
    const picker = parseAnswerInstant('2026-10-19 09:00', IST)!;
    const offset = parseAnswerInstant('2026-10-19T09:00:00+05:30', IST)!;
    for (const d of [app, appMicros, picker, offset])
      expect(d.getTime()).toBe(web.getTime());
    expect(parseAnswerInstant('2026-10-19', IST)!.toISOString()).toBe(
      '2026-10-18T18:30:00.000Z',
    );
    expect(parseAnswerInstant('', IST)).toBeNull();
    expect(parseAnswerInstant('later', IST)).toBeNull();
    expect(parseAnswerInstant(12, IST)).toBeNull();
  });

  it('measures hours, across midnight, with gaps', () => {
    expect(
      durationHours(
        '2026-10-19T23:00:00.000',
        '2026-10-20T01:30:00.000',
        IST,
        null,
      ),
    ).toEqual({ ok: true, hours: 2.5 });
    expect(
      durationHours(
        '2026-10-19T03:30:00.000Z',
        '2026-10-19T11:00:00.000',
        IST,
        null,
      ),
    ).toEqual({ ok: true, hours: 2 });
    expect(durationHours('2026-10-19T03:30:00.000Z', null, IST, null)).toEqual({
      ok: false,
      reason: 'missing_time',
    });
    expect(
      durationHours('2026-10-19 10:00', '2026-10-19 09:00', IST, null),
    ).toEqual({ ok: false, reason: 'stop_before_start' });
    expect(
      durationHours('2026-10-19 10:00', '2026-10-19 10:00', IST, null),
    ).toEqual({ ok: false, reason: 'stop_before_start' });
    expect(
      durationHours('2026-10-19 08:00', '2026-10-20 10:00', IST, 12),
    ).toEqual({ ok: false, reason: 'duration_too_long' });
    expect(
      durationHours('2026-10-19 08:00', '2026-10-19 20:00', IST, 12),
    ).toEqual({ ok: true, hours: 12 });
  });

  it('knows time units; an org time unit counts too', () => {
    expect(hoursPerUnit('Hour')).toBe(1);
    expect(hoursPerUnit('mins')).toBeCloseTo(1 / 60);
    expect(hoursPerUnit('days')).toBe(24);
    expect(hoursPerUnit('kg')).toBeNull();
    expect(
      hoursPerUnit('shift', [
        { code: 'shift', label: 'Shift', family: 'time', factor: 8 },
      ]),
    ).toBe(8);
    expect(
      hoursPerUnit('shift', [
        { code: 'shift', label: 'Shift', family: 'count', factor: 8 },
      ]),
    ).toBeNull();
  });

  it('equal split adds up exactly', () => {
    const s = equalShares(1, 1000, 3);
    expect(s.map((x) => x.amount)).toEqual([333.33, 333.33, 333.34]);
    expect(s.reduce((a, x) => a + x.quantity, 0)).toBeCloseTo(1, 4);
    const t = equalShares(2.5, 333.3333, 7);
    expect(
      Math.round(t.reduce((a, x) => a + (x.amount as number), 0) * 100) / 100,
    ).toBe(833.33);
    expect(equalShares(1, null, 2).every((x) => x.amount === null)).toBe(true);
    expect(equalShares(1, 10, 0)).toEqual([]);
  });

  it('answers, item keys and conditions', () => {
    expect(answerText({ label: 'Machine A', value: 'a' })).toBe('Machine A');
    expect(answerText(['x', 'y'])).toBe('x, y');
    expect(itemKeyOf('  B-101   Top ')).toBe('b-101 top');
    expect(itemKeyOf('')).toBeNull();
    expect(conditionMatches('Machine A', 'machine a')).toBe(true);
    expect(conditionMatches('Machine B', 'Machine A')).toBe(false);
    expect(conditionMatches(['Machine A', 'Machine B'], 'Machine B')).toBe(
      true,
    );
    expect(conditionMatches(undefined, 'Machine A')).toBe(false);
    expect(conditionMatches('anything', null)).toBe(true);
  });

  it('finds fields in repeat groups and counts slots', () => {
    const fields: any[] = [
      { key: 'field_2', label: 'N', type: 'integer' },
      {
        key: 'g',
        label: 'G',
        type: 'group',
        repeatFromField: 'field_2',
        fields: [{ key: 'field_3', label: 'B', type: 'lookup' }],
      },
      {
        key: 'plain',
        label: 'P',
        type: 'group',
        fields: [{ key: 'inner', label: 'I', type: 'text' }],
      },
    ];
    expect(findField(fields, 'field_3')?.group?.key).toBe('g');
    expect(findField(fields, 'inner')?.group).toBeNull();
    expect(findField(fields, 'nope')).toBeNull();
    expect(repeatSlotCount(fields[1], { field_2: 3 })).toBe(3);
    expect(repeatSlotCount(fields[1], { field_3_1: 'a', field_3_2: 'b' })).toBe(
      2,
    );
    expect(
      repeatSlotCount({ ...fields[1], repeatMax: 2 }, { field_2: 9 }),
    ).toBe(2);
    expect(
      repeatSlotCount(
        { key: 'm', type: 'group', repeatMode: 'manual', fields: [] } as any,
        { __repeat_m: 4 },
      ),
    ).toBe(4);
  });
});
