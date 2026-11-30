/**
 * The Team app's shared filters: one agent and one day range for the People and Calls tabs.
 * Days are picker dates (local midnight) that stand for the org's report days; the API gets
 * [start of the first day, start of the day after the last day) in the org time zone.
 */
import dayjs from 'dayjs';
import { pickerDateToIso, reportingTimeZone, startOfDayAsPickerDate } from '@/utils/reporting-timezone';

export type TeamTab = 'people' | 'calls';

export type TeamFilterState = {
  /** null = every agent. */
  agentId: string | null;
  from: Date;
  to: Date;
};

export type QuickRange = 'today' | 'yesterday' | '7d' | '30d';

export const QUICK_RANGES: QuickRange[] = ['today', 'yesterday', '7d', '30d'];

export function pickerDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0);
}

export function quickRange(r: QuickRange, tz: string = reportingTimeZone()): { from: Date; to: Date } {
  if (r === 'yesterday') {
    const d = startOfDayAsPickerDate(1, tz);
    return { from: d, to: d };
  }
  const today = startOfDayAsPickerDate(0, tz);
  if (r === '7d') return { from: startOfDayAsPickerDate(6, tz), to: today };
  if (r === '30d') return { from: startOfDayAsPickerDate(29, tz), to: today };
  return { from: today, to: today };
}

/** Which quick range the days match, if any. */
export function activeQuickRange(from: Date, to: Date, tz: string = reportingTimeZone()): QuickRange | null {
  for (const r of QUICK_RANGES) {
    const q = quickRange(r, tz);
    if (dayjs(q.from).isSame(from, 'day') && dayjs(q.to).isSame(to, 'day')) return r;
  }
  return null;
}

/** API range: start of `from` to start of the day after `to`, in the org time zone. */
export function rangeIso(from: Date, to: Date, tz: string = reportingTimeZone()): { from: string; to: string } {
  const a = pickerDay(from);
  const b = pickerDay(to);
  const [start, end] = a.getTime() <= b.getTime() ? [a, b] : [b, a];
  const after = new Date(end);
  after.setDate(after.getDate() + 1);
  return { from: pickerDateToIso(start, tz)!, to: pickerDateToIso(after, tz)! };
}

/** YYYY-MM-DD of a picker day (the Call Report API takes day keys). */
export function dayKey(d: Date): string {
  return dayjs(d).format('YYYY-MM-DD');
}

export function parseDayKey(s: string | null | undefined): Date | null {
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d, 0, 0, 0, 0);
}

export function rangeLabel(from: Date, to: Date): string {
  return dayjs(from).isSame(to, 'day')
    ? dayjs(from).format('D MMM YYYY')
    : `${dayjs(from).format('D MMM')} – ${dayjs(to).format('D MMM YYYY')}`;
}
