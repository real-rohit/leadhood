import {
  calendarWarnings,
  dailyAtHour,
  dayKeysBetween,
  expandDuties,
  freeSlots,
  isDateOnlyDue,
  planEntryDays,
} from './calendar-schedule.util.js';
import type { CalendarItem } from './calendar.types.js';

const TZ = 'Asia/Kolkata';
// 2026-11-16 is a Monday.
const from = new Date('2026-11-15T18:30:00Z'); // Mon 00:00 IST
const to = new Date('2026-11-22T18:29:59Z'); // Sun 23:59 IST

function item(p: Partial<CalendarItem> & Pick<CalendarItem, 'key' | 'type' | 'startAt'>): CalendarItem {
  return {
    id: p.key,
    subtype: null,
    title: '',
    detail: null,
    endAt: null,
    allDay: false,
    owner: { kind: 'member', id: 'u1', name: 'Asha' },
    leadId: null,
    leadName: null,
    link: null,
    status: 'scheduled',
    done: false,
    overdue: false,
    canMove: true,
    canComplete: true,
    recurring: false,
    dueAt: p.startAt,
    ...p,
  };
}

describe('calendar schedule helpers', () => {
  it('lists the org days of a range', () => {
    expect(dayKeysBetween(from, to, TZ)).toEqual([
      '2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20', '2026-11-21', '2026-11-22',
    ]);
  });

  it('expands duties on their weekdays at their org time', () => {
    const out = expandDuties([{ id: 'd1', at: '09:30', days: ['mon', 'wed'], on: true }, { id: 'off', at: '10:00', days: ['mon'], on: false }], from, to, TZ);
    expect(out.map((o) => o.day)).toEqual(['2026-11-16', '2026-11-18']);
    expect(out[0].at.toISOString()).toBe('2026-11-16T04:00:00.000Z');
  });

  it('expands plan entries like the Plan board (once, daily, weekly with until)', () => {
    const days = dayKeysBetween(from, to, TZ);
    expect(planEntryDays({ date: '2026-11-18', kind: 'task' }, days)).toEqual(['2026-11-18']);
    expect(planEntryDays({ date: '2026-11-01', kind: 'task', repeat: { every: 'daily', until: '2026-11-17' } }, days)).toEqual(['2026-11-16', '2026-11-17']);
    expect(planEntryDays({ date: '2026-11-01', kind: 'form', repeat: { every: 'weekly', weekdays: [5] } }, days)).toEqual(['2026-11-20']);
  });

  it('makes one slot a day for Veda schedules', () => {
    const out = dailyAtHour(9, 0, from, to, TZ);
    expect(out).toHaveLength(7);
    expect(out[0].at.toISOString()).toBe('2026-11-16T03:30:00.000Z');
  });

  it('warns when a day has more work than the Task load cap, and on clashing visits', () => {
    const items = [
      item({ key: 'task:1', type: 'task', startAt: '2026-11-16T05:00:00.000Z' }),
      item({ key: 'task:2', type: 'task', startAt: '2026-11-16T06:00:00.000Z' }),
      item({ key: 'visit:3', type: 'visit', startAt: '2026-11-16T07:00:00.000Z', endAt: '2026-11-16T08:00:00.000Z' }),
      item({ key: 'visit:4', type: 'visit', startAt: '2026-11-16T07:30:00.000Z', endAt: '2026-11-16T08:30:00.000Z' }),
      item({ key: 'task:5', type: 'task', startAt: '2026-11-17T05:00:00.000Z', done: true }),
      item({ key: 'veda:x', type: 'veda', startAt: '2026-11-16T03:30:00.000Z', owner: { kind: 'veda', id: null, name: 'Veda' } }),
    ];
    const w = calendarWarnings(items, TZ, () => 3);
    expect(w.map((x) => [x.kind, x.day, x.count])).toEqual([
      ['overload', '2026-11-16', 4],
      ['clash', '2026-11-16', 2],
    ]);
    expect(calendarWarnings(items, TZ, () => null).map((x) => x.kind)).toEqual(['clash']);
  });

  it('finds free slots inside work hours around busy items', () => {
    const slots = freeSlots({
      day: '2026-11-16',
      timeZone: TZ,
      workStart: '10:00',
      workEnd: '13:00',
      minutes: 30,
      busy: [
        item({ key: 'visit:1', type: 'visit', startAt: '2026-11-16T05:00:00.000Z', endAt: '2026-11-16T06:00:00.000Z' }), // 10:30–11:30
        item({ key: 'task:2', type: 'task', startAt: '2026-11-16T06:30:00.000Z' }), // 12:00–12:15
      ],
    });
    expect(slots.map((s) => [s.startAt, s.minutes])).toEqual([
      ['2026-11-16T04:30:00.000Z', 30],
      ['2026-11-16T06:00:00.000Z', 30],
      ['2026-11-16T06:45:00.000Z', 45],
    ]);
  });

  it('treats midnight, 23:59 and the exact work-day end as date-only', () => {
    const tz = 'Asia/Kolkata';
    expect(isDateOnlyDue(new Date('2026-11-18T13:30:00.000Z'), tz, '19:00')).toBe(true); // 19:00 IST
    expect(isDateOnlyDue(new Date('2026-11-17T18:30:00.000Z'), tz, '19:00')).toBe(true); // 00:00 IST
    expect(isDateOnlyDue(new Date('2026-11-18T18:29:59.000Z'), tz, '19:00')).toBe(true); // 23:59:59 IST
    expect(isDateOnlyDue(new Date('2026-11-18T13:30:42.000Z'), tz, '19:00')).toBe(false); // 19:00:42
    expect(isDateOnlyDue(new Date('2026-11-18T05:30:00.000Z'), tz, '19:00')).toBe(false); // 11:00
  });
});
