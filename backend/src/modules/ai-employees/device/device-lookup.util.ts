/**
 * Phone lookup rules (WS8 plan §9, owner decision 9): person-started, read-only, fixed sources, no
 * model by default. Pure, so pace, cap, quiet hours and parsing are tested without a database.
 */
import {
  LOOKUP_JITTER_MAX_S,
  LOOKUP_SOURCE_KEYS,
  type LookupSourceKey,
} from './device.constants.js';
import { dayInZone, inQuietHours, minutesInZone, quietWindow } from './device-settings.util.js';

/** The fixed search page of each source (the extension navigates a pinned background tab there). */
export function sourceSearchUrl(source: LookupSourceKey, query: string): string {
  const q = encodeURIComponent(query);
  switch (source) {
    case 'google':
      return `https://www.google.com/search?q=${q}`;
    case 'justdial':
      return `https://www.justdial.com/search?q=${q}`;
    case 'indiamart':
      return `https://dir.indiamart.com/search.mp?ss=${q}`;
  }
}

const fold = (s: unknown) =>
  String(s ?? '')
    .replace(/\s+/g, ' ')
    .trim();

/** "<name> <city> phone" (extra columns in between, each at most 60 chars). */
export function lookupQuery(
  data: Record<string, string>,
  cols: { nameColumn: string; cityColumn?: string | null; extraColumns?: string[] },
): string | null {
  const name = fold(data[cols.nameColumn]).slice(0, 120);
  if (!name) return null;
  const parts = [name];
  for (const c of cols.extraColumns ?? []) {
    const v = fold(data[c]).slice(0, 60);
    if (v) parts.push(v);
  }
  const city = cols.cityColumn ? fold(data[cols.cityColumn]).slice(0, 60) : '';
  if (city) parts.push(city);
  parts.push('phone');
  return parts.join(' ').slice(0, 300);
}

/**
 * An Indian phone as stored: mobile → "+91" + 10 digits; landline with STD code → "0" + digits
 * (10–11 digits). null for anything else.
 */
export function normalizeIndianPhone(raw: unknown): string | null {
  let d = String(raw ?? '').replace(/[^\d+]/g, '');
  if (d.startsWith('+91')) d = d.slice(3);
  else if (d.startsWith('0091')) d = d.slice(4);
  else if (d.startsWith('91') && d.length === 12) d = d.slice(2);
  d = d.replace(/\D/g, '');
  if (/^[6-9]\d{9}$/.test(d)) return `+91${d}`;
  if (/^0[6-9]\d{9}$/.test(d)) return `+91${d.slice(1)}`;
  if (/^0[1-5]\d{8,9}$/.test(d)) return d;
  return null;
}

/** Text that means the source asked to check it is a person: the job pauses (never solved). */
export function looksLikeChallenge(input: { url?: string | null; text?: string | null }): boolean {
  const url = String(input.url ?? '').toLowerCase();
  if (/\/sorry\/|consent\.google\.|\/captcha|recaptcha|challenge/.test(url)) return true;
  const text = String(input.text ?? '').toLowerCase().slice(0, 5000);
  return /unusual traffic|i'm not a robot|i am not a robot|verify you are human|are you a robot|captcha/.test(text);
}

/** When the next lookup may run: now + min_gap_sec + rand(0..45 s). */
export function nextLookupAt(now: number, minGapSec: number, rand: () => number = Math.random): Date {
  const jitter = Math.floor(Math.max(0, Math.min(1, rand())) * (LOOKUP_JITTER_MAX_S + 1));
  return new Date(now + (Math.max(0, minGapSec) + jitter) * 1000);
}

export type LookupGate =
  | { run: true; dayDate: string; dayDone: number }
  | { run: false; why: 'quiet_hours' | 'daily_cap' | 'wait'; waitSec?: number; dayDate: string; dayDone: number };

/** May the job do one more lookup now? Quiet hours (org time zone), the daily cap (org day), next_at. */
export function lookupGate(input: {
  now: Date;
  timeZone: string;
  quietHours: { from: string; to: string };
  perDay: number;
  dayDate: string | null;
  dayDone: number;
  nextAt: Date | null;
}): LookupGate {
  const today = dayInZone(input.now, input.timeZone);
  const dayDone = input.dayDate === today ? input.dayDone : 0;
  if (inQuietHours(input.now, input.quietHours, input.timeZone))
    return { run: false, why: 'quiet_hours', dayDate: today, dayDone };
  if (dayDone >= input.perDay) return { run: false, why: 'daily_cap', dayDate: today, dayDone };
  if (input.nextAt && input.nextAt.getTime() > input.now.getTime())
    return {
      run: false,
      why: 'wait',
      waitSec: Math.ceil((input.nextAt.getTime() - input.now.getTime()) / 1000),
      dayDate: today,
      dayDone,
    };
  return { run: true, dayDate: today, dayDone };
}

/** The extension asks for the next lookup on a 1-minute alarm, so a row takes a whole number of minutes. */
const LOOKUP_TICK_S = 60;
/** The average of the rand(0..45 s) jitter added to min_gap_sec. */
const LOOKUP_JITTER_AVG_S = Math.floor(LOOKUP_JITTER_MAX_S / 2);

export interface LookupEstimate {
  /** Rows still to look up. */
  rows: number;
  /** Seconds one row takes: (min gap + average jitter) rounded up to the extension's 1-minute tick. */
  secondsPerRow: number;
  rowsPerHour: number;
  /** Rows one day can do: the daily cap, or what fits outside quiet hours when that is less. */
  perDay: number;
  /** Minutes of work when it fits in one day, else null (see days). */
  minutes: number | null;
  days: number;
  /** It is quiet hours now: the job waits until resumesAt. */
  quietNow: boolean;
  /** When quiet hours end (ISO), only when quietNow. */
  resumesAt: string | null;
  quietHours: { from: string; to: string; timeZone: string };
}

/**
 * How long a phone lookup takes: defaults 75 s gap → 120 s a row → 30 rows an hour; quiet 21:00–08:00
 * leaves 13 h, so the 150-a-day cap is what limits a day. Pure (shown before Start and on each job).
 */
export function estimateLookup(input: {
  rows: number;
  minGapSec: number;
  perDay: number;
  quietHours: { from: string; to: string };
  timeZone?: string;
  now?: Date;
}): LookupEstimate {
  const timeZone = input.timeZone || 'Asia/Kolkata';
  const now = input.now ?? new Date();
  const rows = Math.max(0, Math.floor(Number(input.rows) || 0));
  const secondsPerRow = Math.max(
    LOOKUP_TICK_S,
    Math.ceil((Math.max(0, input.minGapSec) + LOOKUP_JITTER_AVG_S) / LOOKUP_TICK_S) * LOOKUP_TICK_S,
  );
  const quiet = quietWindow(input.quietHours);
  const activeSeconds = (1440 - quiet.minutes) * 60;
  const perDay = Math.max(1, Math.min(Math.max(1, Math.floor(input.perDay) || 1), Math.floor(activeSeconds / secondsPerRow)));
  const days = rows ? Math.ceil(rows / perDay) : 0;
  const quietNow = inQuietHours(now, input.quietHours, timeZone);
  let resumesAt: string | null = null;
  if (quietNow) {
    const wait = (quiet.to - minutesInZone(now, timeZone) + 1440) % 1440 || 1440;
    const at = new Date(now.getTime() + wait * 60_000);
    at.setUTCSeconds(0, 0);
    resumesAt = at.toISOString();
  }
  const hm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  return {
    rows,
    secondsPerRow,
    rowsPerHour: Math.floor(3600 / secondsPerRow),
    perDay,
    minutes: days <= 1 ? Math.ceil((rows * secondsPerRow) / 60) : null,
    days,
    quietNow,
    resumesAt,
    quietHours: { from: hm(quiet.from), to: hm(quiet.to), timeZone },
  };
}

export const cleanSources = (v: unknown): LookupSourceKey[] => {
  const list = (Array.isArray(v) ? v : [])
    .map((s) => String(s).trim().toLowerCase())
    .filter((s): s is LookupSourceKey => (LOOKUP_SOURCE_KEYS as readonly string[]).includes(s));
  return list.length ? [...new Set(list)] : [...LOOKUP_SOURCE_KEYS];
};

/** The values merged into a row after one lookup (the phone keeps its source page). */
export function lookupMergeValues(input: {
  phone: string | null;
  source: LookupSourceKey;
  sourceUrl: string | null;
  at: Date;
}): Record<string, string> {
  const at = input.at.toISOString();
  if (!input.phone) return { phone_lookup: 'not_found', phone_checked_at: at, phone_source: input.source };
  return {
    phone: input.phone,
    phone_source: input.source,
    phone_source_url: input.sourceUrl ?? '',
    phone_checked_at: at,
    phone_lookup: 'found',
  };
}

/** A source page address the extension reports: must be http(s) and on one of the lookup source hosts. */
export function cleanSourceUrl(v: unknown, allowedHosts: readonly string[]): string | null {
  const s = String(v ?? '').trim();
  if (!s) return null;
  try {
    const u = new URL(s);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    const host = u.hostname.toLowerCase();
    if (!allowedHosts.some((h) => host === h || host.endsWith(`.${h}`))) return null;
    u.hash = '';
    return u.toString().slice(0, 1000);
  } catch {
    return null;
  }
}
