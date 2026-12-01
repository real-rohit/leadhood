import {
  DEFAULT_ORG_TIMEZONE,
  zonedDateKey,
  zonedDayStart,
  zonedParts,
} from '../../../shared/utils/org-timezone.util.js';

/**
 * Resolve relative date tokens from AI output to ISO strings. Days are the org's calendar days
 * (`timeZone`) — the server runs in UTC.
 */
export function resolveFilterDateValue(
  value: string | number | boolean | string[] | undefined,
  timeZone: string = DEFAULT_ORG_TIMEZONE,
  now: Date = new Date(),
): string | number | boolean | string[] | undefined {
  if (
    value === undefined ||
    Array.isArray(value) ||
    typeof value === 'boolean'
  ) {
    return value;
  }
  if (typeof value === 'number') return value;

  const raw = value.trim();
  const upper = raw.toUpperCase();
  const dayStart = (addDays: number) => zonedDayStart(now, timeZone, addDays).toISOString();

  if (upper === 'TODAY' || upper === 'AAJ') return dayStart(0);
  if (upper === 'YESTERDAY' || upper === 'KAL') return dayStart(-1);

  const daysAgoMatch = raw.match(/^(\d+)\s*days?\s*ago$/i);
  if (daysAgoMatch) return dayStart(-parseInt(daysAgoMatch[1], 10));

  if (/^last\s*week$/i.test(raw)) return dayStart(-7);

  if (/^this\s*week$/i.test(raw)) return dayStart(-zonedParts(now, timeZone).weekday);

  return value;
}

export function getFilterDateContext(
  timeZone: string = DEFAULT_ORG_TIMEZONE,
  now: Date = new Date(),
): {
  todayIso: string;
  todayLabel: string;
  yesterdayIso: string;
} {
  return {
    todayIso: zonedDayStart(now, timeZone).toISOString(),
    todayLabel: zonedDateKey(now, timeZone),
    yesterdayIso: zonedDayStart(now, timeZone, -1).toISOString(),
  };
}
