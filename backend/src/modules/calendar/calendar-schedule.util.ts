/**
 * Pure helpers for the calendar: repeating schedules turned into dated slots, the day's load and
 * clash warnings, and free slots inside work hours. No database.
 */
import {
  addDaysToKey,
  parseNaiveInZone,
  zonedDateKey,
  zonedParts,
} from '../../shared/utils/org-timezone.util.js';
import type { CalendarItem, CalendarWarning, FreeSlot } from './calendar.types.js';
import { WORK_TYPES } from './calendar.types.js';

const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
/** A long range never expands into more than this many days. */
const MAX_DAYS = 62;

/** Every org day key (YYYY-MM-DD) that touches from..to. */
export function dayKeysBetween(from: Date, to: Date, timeZone: string): string[] {
  const out: string[] = [];
  const last = zonedDateKey(to, timeZone);
  for (let d = zonedDateKey(from, timeZone); d <= last && out.length < MAX_DAYS; d = addDaysToKey(d, 1)) out.push(d);
  return out;
}

function weekdayOfKey(day: string): number {
  return new Date(`${day}T00:00:00Z`).getUTCDay();
}

/** AI employee duties ("HH:MM" on weekdays mon…sun, org time) as dated slots inside from..to. */
export function expandDuties<D extends { id: string; at: string; days: string[]; on: boolean }>(
  duties: readonly D[] | null | undefined,
  from: Date,
  to: Date,
  timeZone: string,
): Array<{ duty: D; at: Date; day: string }> {
  const out: Array<{ duty: D; at: Date; day: string }> = [];
  const days = dayKeysBetween(from, to, timeZone);
  for (const duty of duties ?? []) {
    if (!duty?.on || !HHMM.test(duty.at || '')) continue;
    for (const day of days) {
      if (!(duty.days ?? []).includes(WEEKDAYS[weekdayOfKey(day)])) continue;
      const at = parseNaiveInZone(`${day}T${duty.at}`, timeZone);
      if (!at || at < from || at > to) continue;
      out.push({ duty, at, day });
    }
  }
  return out;
}

/** The days a plan entry falls on inside the given day keys (same rule as the Plan board). */
export function planEntryDays(
  entry: { date: string; endDate?: string | null; kind: string; repeat?: { every: string; weekdays?: number[]; until?: string | null } | null },
  days: string[],
): string[] {
  if (!days.length) return [];
  const from = days[0];
  const to = days[days.length - 1];
  if (!entry.repeat) {
    if (entry.kind === 'checklist' && entry.endDate) return entry.date <= to && entry.endDate >= from ? [entry.date < from ? from : entry.date] : [];
    return entry.date >= from && entry.date <= to ? [entry.date] : [];
  }
  const until = entry.repeat.until || null;
  return days.filter(
    (d) =>
      d >= entry.date &&
      (!until || d <= until) &&
      (entry.repeat!.every === 'daily' || (entry.repeat!.weekdays ?? []).includes(weekdayOfKey(d))),
  );
}

/** One slot a day at a fixed org hour (Veda's Morning Edition, wrap-up, nightly prep). */
export function dailyAtHour(hour: number, minute: number, from: Date, to: Date, timeZone: string): Array<{ at: Date; day: string }> {
  const hh = String(Math.max(0, Math.min(23, Math.floor(hour)))).padStart(2, '0');
  const mm = String(Math.max(0, Math.min(59, Math.floor(minute)))).padStart(2, '0');
  const out: Array<{ at: Date; day: string }> = [];
  for (const day of dayKeysBetween(from, to, timeZone)) {
    const at = parseNaiveInZone(`${day}T${hh}:${mm}`, timeZone);
    if (at && at >= from && at <= to) out.push({ at, day });
  }
  return out;
}

export function hourMinuteIn(at: Date, timeZone: string): { hour: number; minute: number } {
  const p = zonedParts(at, timeZone);
  return { hour: p.hour, minute: p.minute };
}

/**
 * A due time that only means "by this day": midnight, 23:59, or exactly the end of the work day
 * (what task tools set when no time was picked). Such items go in the all-day lane.
 */
export function isDateOnlyDue(at: Date, timeZone: string, workEnd: string): boolean {
  const { hour, minute } = hourMinuteIn(at, timeZone);
  const mins = hour * 60 + minute;
  if (mins === 23 * 60 + 59) return true;
  if (at.getUTCSeconds() !== 0 || at.getUTCMilliseconds() !== 0) return false;
  const m = /^(\d{1,2}):(\d{2})$/.exec(workEnd || '');
  const end = m ? Number(m[1]) * 60 + Number(m[2]) : -1;
  return mins === 0 || mins === end;
}

/** Minutes a work item holds in the day, for clash and free-slot maths. */
export function busyMinutes(item: Pick<CalendarItem, 'type' | 'startAt' | 'endAt' | 'allDay'>): number {
  if (item.allDay) return 0;
  if (item.endAt) return Math.max(5, Math.round((Date.parse(item.endAt) - Date.parse(item.startAt)) / 60_000));
  if (item.type === 'visit') return 60;
  if (item.type === 'plan') return 30;
  if (item.type === 'followup' || item.type === 'task' || item.type === 'delegation') return 15;
  return 0;
}

/**
 * Warnings for the members' days:
 * - overload: more open work items (follow-ups, visits, tasks, delegations) than their daily cap
 *   from Task load settings (member cap first, then the org cap). No cap set = no overload warning.
 * - clash: two visits of the same person that overlap.
 */
export function calendarWarnings(
  items: CalendarItem[],
  timeZone: string,
  capFor: (userId: string) => number | null,
): CalendarWarning[] {
  const byDay = new Map<string, CalendarItem[]>();
  for (const it of items) {
    if (it.owner.kind !== 'member' || !it.owner.id || it.done || !WORK_TYPES.includes(it.type)) continue;
    const k = `${it.owner.id}|${zonedDateKey(new Date(it.startAt), timeZone)}`;
    const list = byDay.get(k) ?? [];
    list.push(it);
    byDay.set(k, list);
  }
  const out: CalendarWarning[] = [];
  for (const [k, list] of byDay) {
    const [ownerId, day] = k.split('|');
    const ownerName = list[0].owner.name;
    const cap = capFor(ownerId);
    if (cap && cap > 0 && list.length > cap) {
      out.push({ kind: 'overload', ownerId, ownerName, day, count: list.length, cap, itemKeys: list.map((i) => i.key) });
    }
    const visits = list.filter((i) => i.type === 'visit' && !i.allDay).sort((a, b) => a.startAt.localeCompare(b.startAt));
    const clash = new Set<string>();
    for (let i = 0; i < visits.length; i++) {
      const end = Date.parse(visits[i].startAt) + busyMinutes(visits[i]) * 60_000;
      for (let j = i + 1; j < visits.length && Date.parse(visits[j].startAt) < end; j++) {
        clash.add(visits[i].key);
        clash.add(visits[j].key);
      }
    }
    if (clash.size) out.push({ kind: 'clash', ownerId, ownerName, day, count: clash.size, cap: null, itemKeys: [...clash] });
  }
  return out.sort((a, b) => a.day.localeCompare(b.day) || a.ownerName.localeCompare(b.ownerName));
}

/**
 * Free time of `minutes` or more inside work hours on one org day, around the person's timed items.
 * Times before `notBefore` (now) are not offered.
 */
export function freeSlots(input: {
  day: string;
  timeZone: string;
  workStart: string;
  workEnd: string;
  minutes: number;
  busy: Array<Pick<CalendarItem, 'type' | 'startAt' | 'endAt' | 'allDay'>>;
  notBefore?: Date;
  limit?: number;
}): FreeSlot[] {
  const start = parseNaiveInZone(`${input.day}T${HHMM.test(input.workStart) ? input.workStart : '10:00'}`, input.timeZone);
  const end = parseNaiveInZone(`${input.day}T${HHMM.test(input.workEnd) ? input.workEnd : '19:00'}`, input.timeZone);
  if (!start || !end || end <= start) return [];
  const need = Math.max(5, Math.min(600, Math.round(input.minutes || 30))) * 60_000;
  const blocks = input.busy
    .map((b) => {
      const s = Date.parse(b.startAt);
      return [s, s + busyMinutes(b) * 60_000] as const;
    })
    .filter(([s, e]) => e > s)
    .sort((a, b) => a[0] - b[0]);
  let cursor = Math.max(start.getTime(), input.notBefore ? roundUp(input.notBefore.getTime()) : 0);
  const out: FreeSlot[] = [];
  const push = (s: number, e: number) => {
    if (e - s >= need) out.push({ startAt: new Date(s).toISOString(), endAt: new Date(e).toISOString(), minutes: Math.round((e - s) / 60_000) });
  };
  for (const [s, e] of blocks) {
    if (e <= cursor) continue;
    if (s > cursor) push(cursor, Math.min(s, end.getTime()));
    cursor = Math.max(cursor, e);
    if (cursor >= end.getTime()) break;
  }
  if (cursor < end.getTime()) push(cursor, end.getTime());
  return out.slice(0, input.limit ?? 6);
}

/** Next quarter hour. */
function roundUp(ms: number): number {
  const q = 15 * 60_000;
  return Math.ceil(ms / q) * q;
}
