import dayjs from 'dayjs';
import { useAuthStore } from '@/store/auth.store';
import utc from 'dayjs/plugin/utc';
import timezone from 'dayjs/plugin/timezone';

dayjs.extend(utc);
dayjs.extend(timezone);

/** Fallback when the org timezone is unknown (older sessions) — the backend default. */
export const REPORTING_TIMEZONE = 'Asia/Kolkata';

/**
 * The org's timezone (`/auth/me` → organizationTimezone). Reports, heatmaps and day buckets are
 * computed in it on the backend, so the UI must label and pick dates in it too.
 */
export function reportingTimeZone(): string {
  try {
    return canonicalTimeZone(useAuthStore.getState().userProfile?.organizationTimezone);
  } catch {
    return REPORTING_TIMEZONE;
  }
}

export function canonicalTimeZone(zone?: string | null): string {
  if (!zone) return REPORTING_TIMEZONE;
  return zone === 'Asia/Calcutta' ? 'Asia/Kolkata' : zone;
}

/** Browser TZ, falling back to IST so India CRM data stays aligned. */
export function userTimeZone(): string {
  try {
    return canonicalTimeZone(
      Intl.DateTimeFormat().resolvedOptions().timeZone || REPORTING_TIMEZONE,
    );
  } catch {
    return REPORTING_TIMEZONE;
  }
}

function pad(n: number, width = 2): string {
  return String(n).padStart(width, '0');
}

/**
 * DateTimePicker shows this Date's local Y-M-D H:m as the wall clock.
 * We store a Date whose local components equal the instant in `timeZone`.
 */
export function instantToPickerDate(
  value: Date | string | number,
  timeZone: string = userTimeZone(),
): Date {
  const z = dayjs(value).tz(timeZone);
  return new Date(
    z.year(),
    z.month(),
    z.date(),
    z.hour(),
    z.minute(),
    z.second(),
    z.millisecond(),
  );
}

export function nowAsPickerDate(timeZone: string = userTimeZone()): Date {
  return instantToPickerDate(new Date(), timeZone);
}

export function startOfDayAsPickerDate(
  daysAgo = 0,
  timeZone: string = userTimeZone(),
): Date {
  const z = dayjs().tz(timeZone).subtract(daysAgo, 'day').startOf('day');
  return new Date(z.year(), z.month(), z.date(), 0, 0, 0, 0);
}

/**
 * Interpret the picker's displayed date/time as `timeZone` wall clock
 * and return a real UTC ISO string for the API.
 */
export function pickerDateToIso(
  value: Date | string | null,
  timeZone: string = userTimeZone(),
): string | null {
  if (value == null) return null;
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  const wall = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
  const parsed = dayjs.tz(wall, timeZone);
  if (!parsed.isValid()) return null;
  return parsed.toISOString();
}

export function formatIstDateKey(
  yyyyMmDd: string,
  format: string,
): string {
  const parsed = dayjs.tz(`${yyyyMmDd}T12:00:00`, reportingTimeZone());
  return parsed.isValid() ? parsed.format(format) : yyyyMmDd;
}

export function formatInTimeZone(
  value: Date | string | null | undefined,
  format: string,
  timeZone: string = userTimeZone(),
): string {
  if (value == null) return '';
  const d = dayjs(value).tz(timeZone);
  return d.isValid() ? d.format(format) : '';
}

export function timeZoneShortLabel(timeZone: string = userTimeZone()): string {
  if (timeZone === 'Asia/Kolkata' || timeZone === 'Asia/Calcutta') return 'IST';
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      timeZoneName: 'short',
    }).formatToParts(new Date());
    return parts.find((p) => p.type === 'timeZoneName')?.value || timeZone;
  } catch {
    return timeZone;
  }
}
