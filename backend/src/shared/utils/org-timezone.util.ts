/**
 * One place for "which timezone does this org live in" and wall-clock ↔ UTC math.
 * The server runs in UTC, so never use Date#setHours / getDay / CURRENT_DATE for a business day —
 * use these helpers with the org's timezone instead.
 *
 * Org timezone = settings.timezone (onboarding) → settings.businessHours.timezone → DEFAULT_ORG_TIMEZONE.
 * The default stays Asia/Kolkata so existing orgs (all Indian, most never set it) behave exactly as before;
 * a new org picks its own during onboarding.
 */
import { eq, sql, type SQL } from 'drizzle-orm';
import { organizations } from '../../core/database/schema/organizations.js';

export const DEFAULT_ORG_TIMEZONE = 'Asia/Kolkata';

const ALIASES: Record<string, string> = { 'Asia/Calcutta': 'Asia/Kolkata' };

export function isValidTimeZone(tz: unknown): tz is string {
  if (typeof tz !== 'string' || !tz.trim()) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz.trim() });
    return true;
  } catch {
    return false;
  }
}

/** Valid IANA zone (aliases folded) or null. */
export function normalizeTimeZone(tz: unknown): string | null {
  if (!isValidTimeZone(tz)) return null;
  const t = tz.trim();
  return ALIASES[t] ?? t;
}

export function resolveOrgTimezone(settings: Record<string, any> | null | undefined): string {
  return (
    normalizeTimeZone(settings?.timezone) ??
    normalizeTimeZone(settings?.businessHours?.timezone) ??
    DEFAULT_ORG_TIMEZONE
  );
}

/** Explicit zone if valid, else the org's. */
export function pickTimezone(
  explicit: unknown,
  settings: Record<string, any> | null | undefined,
): string {
  return normalizeTimeZone(explicit) ?? resolveOrgTimezone(settings);
}

type Db = { select: (...args: any[]) => any };
const cache = new Map<string, { tz: string; at: number }>();
const CACHE_MS = 60_000;

/** Call after an org's timezone changes so the next read is fresh. */
export function clearOrgTimezoneCache(organizationId: string): void {
  cache.delete(organizationId);
}

/** Org timezone from the DB, cached for a minute. */
export async function loadOrgTimezone(db: Db, organizationId: string): Promise<string> {
  const hit = cache.get(organizationId);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.tz;
  const [org] = await db
    .select({ settings: organizations.settings })
    .from(organizations)
    .where(eq(organizations.id, organizationId))
    .limit(1);
  const tz = resolveOrgTimezone((org?.settings as Record<string, any>) || {});
  cache.set(organizationId, { tz, at: Date.now() });
  return tz;
}

export interface ZonedParts {
  year: number;
  month: number; // 1-12
  day: number;
  hour: number;
  minute: number;
  second: number;
  weekday: number; // 0 = Sunday
}

export function zonedParts(at: Date, timeZone: string): ZonedParts {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    weekday: 'short',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  }).formatToParts(at);
  const get = (t: string) => parts.find((p) => p.type === t)?.value || '0';
  return {
    year: Number(get('year')),
    month: Number(get('month')),
    day: Number(get('day')),
    hour: Number(get('hour')) % 24,
    minute: Number(get('minute')),
    second: Number(get('second')),
    weekday: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(get('weekday')),
  };
}

/** Offset of `timeZone` from UTC at `at`, in ms (IST → +19800000). */
export function timeZoneOffsetMs(at: Date, timeZone: string): number {
  const p = zonedParts(at, timeZone);
  const wall = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return wall - Math.floor(at.getTime() / 1000) * 1000;
}

/** UTC instant at which the clock in `timeZone` reads the given wall time (DST-safe). */
export function zonedWallToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string,
  second = 0,
): Date {
  const wall = Date.UTC(year, month - 1, day, hour, minute, second);
  let utc = wall - timeZoneOffsetMs(new Date(wall), timeZone);
  utc = wall - timeZoneOffsetMs(new Date(utc), timeZone);
  return new Date(utc);
}

/** 'YYYY-MM-DD' of `at` in `timeZone`. */
export function zonedDateKey(at: Date, timeZone: string): string {
  const p = zonedParts(at, timeZone);
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

/** 'YYYY-MM-DD' + n calendar days. */
export function addDaysToKey(key: string, days: number): string {
  const d = new Date(`${key}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** UTC instant of local midnight starting the calendar day `key` in `timeZone`. */
export function zonedKeyStart(key: string, timeZone: string): Date {
  const [y, m, d] = key.split('-').map(Number);
  return zonedWallToUtc(y, m, d, 0, 0, timeZone);
}

/** Local midnight of the day containing `at` (+ `addDays`) in `timeZone`, as a UTC instant. */
export function zonedDayStart(at: Date, timeZone: string, addDays = 0): Date {
  return zonedKeyStart(addDaysToKey(zonedDateKey(at, timeZone), addDays), timeZone);
}

/** [start, end) of the local calendar day containing `at`. */
export function zonedDayBounds(at: Date, timeZone: string): { start: Date; end: Date } {
  return { start: zonedDayStart(at, timeZone), end: zonedDayStart(at, timeZone, 1) };
}

/** Parse a wall-clock string with no offset ('YYYY-MM-DDTHH:mm[:ss]' or 'YYYY-MM-DD HH:mm[:ss]') in `timeZone`. */
export function parseNaiveInZone(raw: string, timeZone: string): Date | null {
  const m = raw.trim().match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?$/);
  if (!m) return null;
  const d = zonedWallToUtc(+m[1], +m[2], +m[3], +m[4], +m[5], timeZone, m[6] ? +m[6] : 0);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * The zone as an inline SQL string literal. Use it where the same expression appears in SELECT and
 * GROUP BY — a bound parameter there becomes $1 vs $2 and Postgres rejects the grouping.
 * Only valid IANA names get through (letters, digits, '/', '_', '+', '-').
 */
export function sqlTzLiteral(timeZone: string): SQL {
  const tz = normalizeTimeZone(timeZone) ?? DEFAULT_ORG_TIMEZONE;
  if (!/^[A-Za-z0-9_/+-]+$/.test(tz)) return sql.raw(`'${DEFAULT_ORG_TIMEZONE}'`);
  return sql.raw(`'${tz}'`);
}

/**
 * A report range boundary from the client: 'YYYY-MM-DD' (or an ISO instant) → the start of that
 * calendar day, or for `end` the last millisecond of it, in `timeZone`. Null when unparsable.
 */
export function rangeBoundary(raw: string | undefined | null, timeZone: string, edge: 'start' | 'end'): Date | null {
  if (!raw || !raw.trim()) return null;
  const s = raw.trim();
  const key = /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
  let dayKey = key;
  if (!dayKey) {
    const d = new Date(s);
    if (Number.isNaN(d.getTime())) return null;
    dayKey = zonedDateKey(d, timeZone);
  }
  return edge === 'start'
    ? zonedKeyStart(dayKey, timeZone)
    : new Date(zonedKeyStart(addDaysToKey(dayKey, 1), timeZone).getTime() - 1);
}
