import type {
  ChecklistFrequency,
  ChecklistFrequencyKind,
  ChecklistHolidayRule,
} from '../../../core/database/schema/task_engine.js';
import { addDaysToKey } from '../../../shared/utils/org-timezone.util.js';

/**
 * Checklist Master dates (docs/task-engine-phase2-plan.md S2). Pure, on org-local
 * date keys ("YYYY-MM-DD"), so timezones only matter where the caller turns a key
 * and the checklist's time into an instant.
 */

export const FREQUENCY_KINDS: ChecklistFrequencyKind[] = [
  'daily',
  'weekly',
  'fortnightly',
  'monthly',
  'quarterly',
  'yearly',
];

export const HOLIDAY_RULES: ChecklistHolidayRule[] = [
  'next_working_day',
  'previous_working_day',
  'skip',
];

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
/** Never move a date more than this far looking for a working day. */
const MAX_SHIFT_DAYS = 14;

export interface WorkCalendar {
  /** 0 = Sunday … 6 = Saturday. */
  workingDays: number[];
  holidays: string[];
}

function parts(key: string) {
  const [y, m, d] = key.split('-').map(Number);
  return { y, m, d, weekday: new Date(Date.UTC(y, m - 1, d)).getUTCDay() };
}

function lastDayOfMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

function ints(list: unknown, min: number, max: number): number[] {
  if (!Array.isArray(list)) return [];
  return [
    ...new Set(
      list
        .map(Number)
        .filter((n) => Number.isInteger(n) && n >= min && n <= max),
    ),
  ].sort((a, b) => a - b);
}

/**
 * Clean an owner-entered frequency, filling the blanks the screen leaves:
 * weekly → Monday, fortnightly → 1 and 15, monthly → the 1st, quarterly →
 * Jan / Apr / Jul / Oct, yearly → January. Throws a readable message.
 */
export function normalizeFrequency(raw: unknown): ChecklistFrequency {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<
    string,
    unknown
  >;
  const kind = src.kind as ChecklistFrequencyKind;
  if (!FREQUENCY_KINDS.includes(kind))
    throw new Error('checklist.pickFrequency');
  const time = typeof src.time === 'string' ? src.time.trim() : '';
  if (!HHMM.test(time)) throw new Error('checklist.badTime');
  const weekdays = ints(src.weekdays, 0, 6);
  const monthDays = ints(src.monthDays, 1, 31);
  const months = ints(src.months, 1, 12);
  switch (kind) {
    case 'daily':
      return { kind, time, ...(weekdays.length ? { weekdays } : {}) };
    case 'weekly':
      return { kind, time, weekdays: weekdays.length ? weekdays : [1] };
    case 'fortnightly':
      return { kind, time, monthDays: monthDays.length ? monthDays : [1, 15] };
    case 'monthly':
      return { kind, time, monthDays: monthDays.length ? monthDays : [1] };
    case 'quarterly':
      return {
        kind,
        time,
        months: months.length ? months : [1, 4, 7, 10],
        monthDays: monthDays.length ? monthDays : [1],
      };
    case 'yearly':
      return {
        kind,
        time,
        months: months.length ? months : [1],
        monthDays: monthDays.length ? monthDays : [1],
      };
  }
}

/** Does this checklist fall on `key` (before any holiday shift)? */
export function fallsOn(freq: ChecklistFrequency, key: string): boolean {
  const { y, m, d, weekday } = parts(key);
  const last = lastDayOfMonth(y, m);
  // "31" in a 30-day month is its last day, so nothing is silently dropped.
  const dayMatch = (days: number[] | undefined) =>
    (days ?? []).some((md) => Math.min(md, last) === d);
  switch (freq.kind) {
    case 'daily':
      return freq.weekdays?.length ? freq.weekdays.includes(weekday) : true;
    case 'weekly':
      return (freq.weekdays ?? [1]).includes(weekday);
    case 'fortnightly':
    case 'monthly':
      return dayMatch(freq.monthDays);
    case 'quarterly':
    case 'yearly':
      return (freq.months ?? []).includes(m) && dayMatch(freq.monthDays);
  }
}

export function isWorkingDay(key: string, cal: WorkCalendar): boolean {
  return (
    cal.workingDays.includes(parts(key).weekday) && !cal.holidays.includes(key)
  );
}

/** Where a nominal date lands after the holiday rule; null = skipped. */
export function shiftForHoliday(
  key: string,
  rule: ChecklistHolidayRule,
  cal: WorkCalendar,
): string | null {
  if (isWorkingDay(key, cal)) return key;
  if (rule === 'skip') return null;
  const step = rule === 'previous_working_day' ? -1 : 1;
  let at = key;
  for (let i = 0; i < MAX_SHIFT_DAYS; i++) {
    at = addDaysToKey(at, step);
    if (isWorkingDay(at, cal)) return at;
  }
  return null;
}

export interface Occurrence {
  /** The calendar day it is for — unique per checklist. */
  plannedFor: string;
  /** The day it is due, after the holiday rule. */
  dueKey: string;
}

/** Occurrences with a nominal date in [fromKey, toKey], holiday rule applied. */
export function occurrencesBetween(
  freq: ChecklistFrequency,
  rule: ChecklistHolidayRule,
  cal: WorkCalendar,
  fromKey: string,
  toKey: string,
): Occurrence[] {
  const out: Occurrence[] = [];
  for (let key = fromKey; key <= toKey; key = addDaysToKey(key, 1)) {
    if (!fallsOn(freq, key)) continue;
    const dueKey = shiftForHoliday(key, rule, cal);
    if (dueKey) out.push({ plannedFor: key, dueKey });
  }
  return out;
}

/**
 * What should exist on `todayKey`: every occurrence due today, plus the next
 * one after today (so "Aane wale" always shows what comes next). Looks back far
 * enough to catch a date pushed forward onto today by a holiday.
 */
export function occurrencesToEnsure(
  freq: ChecklistFrequency,
  rule: ChecklistHolidayRule,
  cal: WorkCalendar,
  startsOn: string,
  todayKey: string,
): Occurrence[] {
  const from = [startsOn, addDaysToKey(todayKey, -MAX_SHIFT_DAYS)].sort()[1];
  // A year and a bit covers yearly checklists.
  const all = occurrencesBetween(
    freq,
    rule,
    cal,
    from,
    addDaysToKey(todayKey, 400),
  ).filter((o) => o.dueKey >= todayKey && o.plannedFor >= startsOn);
  const today = all.filter((o) => o.dueKey === todayKey);
  const next = all.find((o) => o.dueKey > todayKey);
  return next ? [...today, next] : today;
}
