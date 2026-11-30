import {
  zonedParts,
  zonedDateKey,
} from '../../../shared/utils/org-timezone.util.js';

const HOUR_MS = 60 * 60 * 1000;
/** Hard stop so a calendar with almost no working days cannot spin forever. */
const MAX_STEPS = 24 * 800;

export interface SlaCalendar {
  timeZone: string;
  /** 0 = Sunday … 6 = Saturday. Empty means every day counts. */
  workingDays: number[];
  holidays: { date: string }[];
}

function isWorkingHour(
  at: Date,
  cal: SlaCalendar,
  holidays: Set<string>,
): boolean {
  if (holidays.has(zonedDateKey(at, cal.timeZone))) return false;
  if (!cal.workingDays.length || cal.workingDays.length === 7) return true;
  return cal.workingDays.includes(zonedParts(at, cal.timeZone).weekday);
}

/**
 * Deadline = base + slaHours, counting only hours that fall on working, non-holiday
 * days in the org timezone. null slaHours = no deadline.
 */
export function computeDueAt(
  base: Date,
  slaHours: number | null,
  cal: SlaCalendar,
): Date | null {
  if (slaHours == null) return null;
  if (slaHours <= 0) return new Date(base);
  const holidays = new Set(cal.holidays.map((h) => h.date));
  const everyDay =
    !holidays.size && (!cal.workingDays.length || cal.workingDays.length === 7);
  if (everyDay) return new Date(base.getTime() + slaHours * HOUR_MS);

  let cursor = base.getTime();
  let remaining = slaHours;
  for (let i = 0; remaining > 0 && i < MAX_STEPS; i += 1) {
    // Each hour belongs to the calendar day it starts on.
    if (isWorkingHour(new Date(cursor), cal, holidays)) remaining -= 1;
    cursor += HOUR_MS;
  }
  return new Date(cursor);
}

/** Whole hours a task is past its deadline (0 when not late or no deadline). */
export function hoursLate(dueAt: Date | null, now: Date = new Date()): number {
  if (!dueAt) return 0;
  return Math.max(0, Math.floor((now.getTime() - dueAt.getTime()) / HOUR_MS));
}
