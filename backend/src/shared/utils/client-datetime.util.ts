import { parseNaiveInZone, rangeBoundary } from './org-timezone.util.js';
import { currentOrgTimezone } from './request-timezone.context.js';

const HAS_EXPLICIT_TZ = /[zZ]$|[+-]\d{2}:?\d{2}$/;

/**
 * Parse a client datetime.
 *
 * Browsers send `<input type="datetime-local">` as `YYYY-MM-DDTHH:mm` with no offset, and Dart's
 * `DateTime.toIso8601String()` on a local DateTime omits it too. Node on a UTC server would read
 * those as UTC, so a naive string is the org's wall clock (`timeZone`, default: the request's org
 * timezone — IST when unknown).
 */
export function parseClientDateTime(
  raw: string | Date | null | undefined,
  timeZone: string = currentOrgTimezone(),
): Date | null {
  if (raw instanceof Date) {
    return Number.isNaN(raw.getTime()) ? null : raw;
  }
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  if (HAS_EXPLICIT_TZ.test(trimmed)) {
    const parsed = new Date(trimmed);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  const naive = parseNaiveInZone(trimmed, timeZone);
  if (naive) return naive;

  const fallback = new Date(trimmed);
  return Number.isNaN(fallback.getTime()) ? null : fallback;
}

/**
 * A filter boundary from the client: a bare 'YYYY-MM-DD' is that whole org day (start, or its last
 * millisecond for `end`); anything else is parsed like `parseClientDateTime`.
 */
export function parseClientBoundary(
  raw: string | null | undefined,
  edge: 'start' | 'end',
  timeZone: string = currentOrgTimezone(),
): Date | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw.trim())) return rangeBoundary(raw, timeZone, edge);
  return parseClientDateTime(raw, timeZone);
}
