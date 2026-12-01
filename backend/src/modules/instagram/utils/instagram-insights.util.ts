/**
 * Pure helpers for the Instagram insights sync: Meta's day boundaries,
 * which metrics each post type supports, and summing a date range.
 */

export const INSTAGRAM_INSIGHTS_QUEUE = 'instagram-insights';

/** Meta reports account insights per US Pacific day. */
export const META_INSIGHTS_TZ = 'America/Los_Angeles';

/** First sync backfills this many days; later syncs re-read the last few (late numbers settle). */
export const IG_BACKFILL_DAYS = 28;
export const IG_RESYNC_DAYS = 3;
/** Posts newer than this get their insights refreshed every sync. */
export const IG_MEDIA_REFRESH_DAYS = 90;
export const IG_MEDIA_FIRST_SYNC_LIMIT = 100;

export const IG_ACCOUNT_METRICS = [
  'reach',
  'views',
  'accounts_engaged',
  'total_interactions',
  'likes',
  'comments',
  'shares',
  'saves',
  'replies',
  'profile_links_taps',
] as const;

const REEL_METRICS = [
  'views',
  'reach',
  'likes',
  'comments',
  'shares',
  'saved',
  'total_interactions',
  'ig_reels_avg_watch_time',
];
const FEED_METRICS = [
  'views',
  'reach',
  'likes',
  'comments',
  'shares',
  'saved',
  'total_interactions',
  'follows',
  'profile_visits',
];

export function mediaMetricsFor(productType?: string | null): string[] {
  return (productType || '').toUpperCase() === 'REELS'
    ? REEL_METRICS
    : FEED_METRICS;
}

/** Offset (minutes) of `tz` from UTC at instant `at`. */
function tzOffsetMinutes(at: Date, tz: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(at);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour'),
    get('minute'),
    get('second'),
  );
  return Math.round((asUtc - at.getTime()) / 60000);
}

/** UTC instant of midnight starting `day` (YYYY-MM-DD) in Meta's timezone. */
export function metaDayStart(day: string, tz = META_INSIGHTS_TZ): Date {
  const [y, m, d] = day.split('-').map(Number);
  const guess = new Date(Date.UTC(y, m - 1, d, 0, 0, 0));
  const offset = tzOffsetMinutes(guess, tz);
  const start = new Date(guess.getTime() - offset * 60000);
  // DST edge: re-check with the offset at the computed instant.
  const offset2 = tzOffsetMinutes(start, tz);
  return offset2 === offset
    ? start
    : new Date(guess.getTime() - offset2 * 60000);
}

/** Meta day (YYYY-MM-DD) that contains instant `at`. */
export function metaDayOf(at: Date, tz = META_INSIGHTS_TZ): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(at);
}

export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** Days to sync, oldest first, ending with today's (partial) Meta day. */
export function daysToSync(now: Date, hasHistory: boolean): string[] {
  const today = metaDayOf(now);
  const count = hasHistory ? IG_RESYNC_DAYS : IG_BACKFILL_DAYS;
  const days: string[] = [];
  for (let i = count - 1; i >= 0; i -= 1) days.push(addDays(today, -i));
  return days;
}

/** A daily time-series value ends at the next midnight; the day it covers is the one before. */
export function dayForEndTime(endTime: string): string | null {
  const end = new Date(endTime);
  if (Number.isNaN(end.getTime())) return null;
  return metaDayOf(new Date(end.getTime() - 60 * 60 * 1000));
}

type InsightRow = {
  name?: string;
  total_value?: { value?: unknown };
  values?: Array<{ value?: unknown; end_time?: string }>;
};

function toInt(v: unknown): number | null {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n) : null;
}

/** `{ metric: value }` from an /insights response (total_value or the last value). */
export function parseInsightTotals(
  data: InsightRow[] | undefined,
): Record<string, number | null> {
  const out: Record<string, number | null> = {};
  for (const row of data || []) {
    if (!row?.name) continue;
    if (row.total_value && 'value' in row.total_value) {
      out[row.name] = toInt(row.total_value.value);
    } else if (row.values?.length) {
      out[row.name] = toInt(row.values[row.values.length - 1]?.value);
    }
  }
  return out;
}

/** `{ day: value }` from a period=day time series. */
export function parseDailySeries(
  row: InsightRow | undefined,
): Record<string, number | null> {
  const out: Record<string, number | null> = {};
  for (const v of row?.values || []) {
    const day = v.end_time ? dayForEndTime(v.end_time) : null;
    if (day) out[day] = toInt(v.value);
  }
  return out;
}

/** Meta says which metric it rejected; used to drop it and retry the rest. */
export function rejectedMetric(
  message: string,
  requested: readonly string[],
): string | null {
  const msg = (message || '').toLowerCase();
  if (
    !/metric|not supported|unsupported|invalid parameter|following values/.test(
      msg,
    )
  ) {
    return null;
  }
  // "(#100) metric[2] must be one of the following values: …" — the index names the bad one.
  const idx = msg.match(/metric\[(\d+)\]/);
  if (idx && requested[Number(idx[1])]) return requested[Number(idx[1])];
  // Otherwise the bad one is the requested metric missing from the allowed list.
  const allowed = msg.split('following values:')[1];
  if (allowed) {
    const names = new Set(allowed.split(/[^a-z_]+/).filter(Boolean));
    const missing = requested.find((m) => !names.has(m.toLowerCase()));
    if (missing) return missing;
  }
  const sorted = [...requested].sort((a, b) => b.length - a.length);
  return sorted.find((m) => msg.includes(m.toLowerCase())) || null;
}

const SUM_KEYS = [
  'followerGain',
  'views',
  'totalInteractions',
  'likes',
  'comments',
  'shares',
  'saves',
  'replies',
  'profileLinksTaps',
] as const;

export type DailyRow = {
  day: string;
  followersCount: number | null;
  followerGain: number | null;
  reach: number | null;
  views: number | null;
  accountsEngaged: number | null;
  totalInteractions: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  saves: number | null;
  replies: number | null;
  profileLinksTaps: number | null;
};

/** Range totals. Reach / accounts engaged are unique people per day, so only daily average and peak are given. */
export function summarizeDaily(rows: DailyRow[]) {
  const totals = {} as Record<(typeof SUM_KEYS)[number], number>;
  for (const key of SUM_KEYS) {
    totals[key] = rows.reduce((acc, r) => acc + (r[key] ?? 0), 0);
  }
  const reachDays = rows.filter((r) => r.reach != null);
  const avgDailyReach = reachDays.length
    ? Math.round(
        reachDays.reduce((acc, r) => acc + (r.reach ?? 0), 0) /
          reachDays.length,
      )
    : null;
  const peak = reachDays.reduce<DailyRow | null>(
    (best, r) => (!best || (r.reach ?? 0) > (best.reach ?? 0) ? r : best),
    null,
  );
  const withFollowers = rows.filter((r) => r.followersCount != null);
  return {
    ...totals,
    avgDailyReach,
    peakReachDay: peak ? { day: peak.day, reach: peak.reach } : null,
    followersLatest: withFollowers.length
      ? withFollowers[withFollowers.length - 1].followersCount
      : null,
    days: rows.length,
  };
}

/** Interactions per person reached, as a percentage (null when reach is unknown). */
export function engagementRate(
  interactions: number | null | undefined,
  reach: number | null | undefined,
): number | null {
  if (!reach || interactions == null) return null;
  return Math.round((interactions / reach) * 10000) / 100;
}
