/** Returns true if `timeZone` is a valid IANA zone for Intl. */
export function isValidTimeZone(timeZone: string): boolean {
  try {
    Intl.DateTimeFormat('en-US', { timeZone }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

/**
 * Offset (ms) to add to a UTC instant to get the wall-clock reading in `timeZone`
 * expressed as if it were UTC (i.e. formatToParts → Date.UTC).
 */
function getTimeZoneOffsetMs(utcInstant: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(utcInstant);

  const map: Record<string, string> = {};
  for (const p of parts) {
    if (p.type !== 'literal') map[p.type] = p.value;
  }

  const hour = map.hour === '24' ? 0 : Number(map.hour);
  const asUtc = Date.UTC(
    Number(map.year),
    Number(map.month) - 1,
    Number(map.day),
    hour,
    Number(map.minute),
    Number(map.second),
  );
  return asUtc - utcInstant.getTime();
}

/**
 * Convert a calendar date + local wall time in `timeZone` to a UTC Date.
 * Example: zonedLocalToUtc('2026-08-03', '00:00:00', 'Asia/Kolkata')
 */
export function zonedLocalToUtc(
  date: string,
  time: string,
  timeZone: string,
): Date {
  const asUtc = new Date(`${date}T${time}Z`);
  if (Number.isNaN(asUtc.getTime())) {
    return asUtc;
  }

  const offset = getTimeZoneOffsetMs(asUtc, timeZone);
  let result = new Date(asUtc.getTime() - offset);

  // DST / transition: recompute offset at the resolved instant once
  const offset2 = getTimeZoneOffsetMs(result, timeZone);
  if (offset2 !== offset) {
    result = new Date(asUtc.getTime() - offset2);
  }
  return result;
}

function addCalendarDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Inclusive local-day bounds in the given IANA timezone. */
export function localDayBounds(
  from: string,
  to: string,
  timeZone: string,
): { start: Date; end: Date } {
  const start = zonedLocalToUtc(from, '00:00:00', timeZone);
  // Prefer next-day midnight − 1ms to avoid fractional-second / DST quirks
  const nextMidnight = zonedLocalToUtc(
    addCalendarDays(to, 1),
    '00:00:00',
    timeZone,
  );
  return {
    start,
    end: new Date(nextMidnight.getTime() - 1),
  };
}
