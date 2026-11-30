import { zonedParts } from '../../shared/utils/org-timezone.util.js';
import {
  autoDoneReached,
  cleanScheduleDays,
  occurrenceFor,
  occurrenceMinute,
  parseScheduleTime,
  priorityIntOf,
  priorityLevelOf,
  ruleRestatement,
  statusViewOf,
} from './assistant-directive-schedule.util.js';

const IST = 'Asia/Kolkata';
const at = (iso: string) => zonedParts(new Date(iso), IST);

describe('assistant-directive-schedule.util', () => {
  it('parses HH:mm and rejects junk', () => {
    expect(parseScheduleTime('09:30')).toEqual({ hour: 9, minute: 30 });
    expect(parseScheduleTime('9:05')).toEqual({ hour: 9, minute: 5 });
    expect(parseScheduleTime('24:00')).toBeNull();
    expect(parseScheduleTime('abc')).toBeNull();
    expect(parseScheduleTime(null)).toBeNull();
  });

  it('occurrence minute is max(startHour, scheduleTime)', () => {
    expect(occurrenceMinute({ scheduleTime: '07:30' }, 9)).toEqual({ hour: 9, minute: 0 });
    expect(occurrenceMinute({ scheduleTime: '11:15' }, 9)).toEqual({ hour: 11, minute: 15 });
    expect(occurrenceMinute({ scheduleTime: null }, 10)).toEqual({ hour: 10, minute: 0 });
  });

  it('daily row opens at the occurrence minute on scheduled days, once per org day', () => {
    // 2026-11-03 is a Tuesday (ISO 2). 04:30 UTC = 10:00 IST.
    const row = { schedule: 'daily', scheduleTime: '10:00', scheduleDays: [1, 2, 3, 4, 5], lastOccurrenceDay: '2026-11-02' };
    const before = occurrenceFor(row, at('2026-11-03T04:29:00Z'), IST, 9);
    expect(before.open).toBe(false);
    expect(before.fresh).toBe(false);
    const open = occurrenceFor(row, at('2026-11-03T04:30:00Z'), IST, 9);
    expect(open.day).toBe('2026-11-03');
    expect(open.open).toBe(true);
    expect(open.fresh).toBe(true);
    expect(open.since.toISOString()).toBe('2026-11-03T04:30:00.000Z');
    const alreadyOpened = occurrenceFor({ ...row, lastOccurrenceDay: '2026-11-03' }, at('2026-11-03T06:00:00Z'), IST, 9);
    expect(alreadyOpened.open).toBe(true);
    expect(alreadyOpened.fresh).toBe(false);
    // Sunday (ISO 7) is not in scheduleDays.
    const sunday = occurrenceFor(row, at('2026-11-08T06:00:00Z'), IST, 9);
    expect(sunday.open).toBe(false);
  });

  it('works across midnight in the org zone', () => {
    // 19:00 UTC on 2 Nov = 00:30 IST on 3 Nov.
    const row = { schedule: 'daily', scheduleTime: '00:00', scheduleDays: null, lastOccurrenceDay: '2026-11-02' };
    const o = occurrenceFor(row, at('2026-11-02T19:00:00Z'), IST, 0);
    expect(o.day).toBe('2026-11-03');
    expect(o.open).toBe(true);
    expect(o.fresh).toBe(true);
  });

  it('once / until_done rows are always open and never fresh', () => {
    const o = occurrenceFor({ schedule: 'once' }, at('2026-11-03T04:00:00Z'), IST, 9);
    expect(o.open).toBe(true);
    expect(o.fresh).toBe(false);
  });

  it('cleans schedule days', () => {
    expect(cleanScheduleDays([3, 1, 1, 9, 'x'])).toEqual([1, 3]);
    expect(cleanScheduleDays([1, 2, 3, 4, 5, 6, 7])).toBeNull();
    expect(cleanScheduleDays(null)).toBeNull();
  });

  it('computes the status view', () => {
    const now = new Date('2026-11-03T05:00:00Z');
    expect(statusViewOf({ status: 'active', expiresAt: null }, now)).toBe('active');
    expect(statusViewOf({ status: 'active', expiresAt: '2026-11-01T00:00:00Z' }, now)).toBe('expired');
    expect(statusViewOf({ status: 'archived', expiresAt: '2026-11-01T00:00:00Z' }, now)).toBe('archived');
    expect(statusViewOf({ status: 'snoozed', snoozedUntil: '2026-11-04T00:00:00Z' }, now)).toBe('snoozed');
    expect(statusViewOf({ status: 'snoozed', snoozedUntil: '2026-11-02T00:00:00Z' }, now)).toBe('active');
    expect(statusViewOf({ status: 'bogus' }, now)).toBe('active');
  });

  it('maps priority level and int both ways', () => {
    expect(priorityIntOf('urgent')).toBe(100);
    expect(priorityLevelOf(undefined, 50)).toBe('high');
    expect(priorityLevelOf('urgent', 0)).toBe('urgent');
    expect(priorityLevelOf(null, 10)).toBe('normal');
  });

  it('auto-done only for once / until_done', () => {
    expect(autoDoneReached({ schedule: 'daily', reach: 1, doneMembers: 1, totalLeads: 0, touchedLeads: 0 })).toBe(false);
    expect(autoDoneReached({ schedule: 'once', reach: 2, doneMembers: 2, totalLeads: 0, touchedLeads: 0 })).toBe(true);
    expect(autoDoneReached({ schedule: 'until_done', reach: 2, doneMembers: 1, totalLeads: 3, touchedLeads: 3 })).toBe(true);
    expect(autoDoneReached({ schedule: 'once', reach: 2, doneMembers: 1, totalLeads: 3, touchedLeads: 2 })).toBe(false);
  });

  it('rule restatement names reach, leads and schedule', () => {
    const r = ruleRestatement({ text: 'Call UAE leads', reach: 3, leadCount: 8, schedule: 'daily', scheduleTime: '07:00', startHour: 9 });
    expect(r.text).toBe('For 3 members, 8 leads, daily at 09:00: Call UAE leads');
    expect(r.asks).toEqual([]);
    expect(r.plan.length).toBeGreaterThan(0);
  });
});
