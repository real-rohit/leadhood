/**
 * Pure helpers for screen-view tracking (App usage): clean a batch from the browser and shape
 * the owner's summary. No database here, so jest can test them directly.
 */

export const MAX_BATCH_ROWS = 50;
export const MAX_SECONDS = 14_400;
export const SHELLS = ['classic', 'desktop'] as const;
export type Shell = (typeof SHELLS)[number];

/** Rows older than this are dropped (a tab left closed for days, a wrong clock). */
const MAX_AGE_MS = 7 * 24 * 3600 * 1000;
const MAX_FUTURE_MS = 5 * 60 * 1000;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SEGMENT_RE = /^(\[id\]|[a-z0-9][a-z0-9_-]{0,59})$/i;

/** Ids: uuids, plain numbers, long hex, long tokens that mix letters and digits. */
function looksLikeId(segment: string): boolean {
  if (UUID_RE.test(segment)) return true;
  if (/^\d+$/.test(segment)) return true;
  if (/^[0-9a-f]{16,}$/i.test(segment)) return true;
  return (
    segment.length >= 20 &&
    /\d/.test(segment) &&
    /[a-z]/i.test(segment) &&
    !segment.includes('-')
  );
}

/**
 * Pathname → route pattern: drops the query / hash, turns id-like segments into `[id]`.
 * Returns null for anything outside /dashboard or that does not look like a route.
 */
export function toRoutePattern(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const path = input.split(/[?#]/)[0].trim();
  if (!path.startsWith('/dashboard')) return null;
  const segments = path.split('/').filter(Boolean);
  if (segments[0] !== 'dashboard' || segments.length > 8) return null;
  const out: string[] = [];
  for (const raw of segments) {
    let seg: string;
    try {
      seg = decodeURIComponent(raw);
    } catch {
      return null;
    }
    if (looksLikeId(seg)) seg = '[id]';
    if (!SEGMENT_RE.test(seg)) return null;
    out.push(seg);
  }
  const pattern = '/' + out.join('/');
  return pattern.length <= 200 ? pattern : null;
}

export type CleanScreenView = {
  routePattern: string;
  shell: Shell;
  startedAt: Date;
  seconds: number;
};

/**
 * Validate one batch: at most 50 rows, known shell, sane start time, seconds clamped to
 * 0..14400. Bad rows are dropped (never the whole batch), so one odd row loses nothing else.
 */
export function cleanScreenViews(raw: unknown, now = Date.now()): CleanScreenView[] {
  const list: unknown[] = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object' && Array.isArray((raw as { views?: unknown }).views)
      ? (raw as { views: unknown[] }).views
      : [];
  const out: CleanScreenView[] = [];
  for (const item of list.slice(0, MAX_BATCH_ROWS)) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const routePattern = toRoutePattern(r.route ?? r.routePattern);
    if (!routePattern) continue;
    const shell: Shell | null =
      r.shell === 'desktop' ? 'desktop' : r.shell === 'classic' ? 'classic' : null;
    if (!shell) continue;
    const started =
      typeof r.startedAt === 'number' || typeof r.startedAt === 'string'
        ? new Date(r.startedAt)
        : null;
    if (!started || Number.isNaN(started.getTime())) continue;
    const t = started.getTime();
    if (t < now - MAX_AGE_MS || t > now + MAX_FUTURE_MS) continue;
    const secondsRaw = Number(r.seconds);
    const seconds = Number.isFinite(secondsRaw)
      ? Math.min(MAX_SECONDS, Math.max(0, Math.round(secondsRaw)))
      : 0;
    out.push({ routePattern, shell, startedAt: started, seconds });
  }
  return out;
}

// ── summary ──

type Num = number | string | null;
export type RouteAggRow = {
  route: string;
  opens: Num;
  total_seconds: Num;
  median_seconds: Num;
  members: Num;
  desktop_opens: Num;
  desktop_seconds: Num;
  last_seen: Date | string | null;
};
export type DailyAggRow = { route: string; day: string | Date; opens: Num };
export type MemberAggRow = {
  user_id: string;
  name: string | null;
  role: string | null;
  opens: Num;
  total_seconds: Num;
  screens: Num;
  desktop_opens: Num;
  last_seen: Date | string | null;
};
export type LastSeenRow = { route: string; last_seen: Date | string | null };

const n = (v: unknown) => Number(v ?? 0) || 0;
const iso = (v: Date | string | null | undefined) => (v ? new Date(v).toISOString() : null);
const dayKey = (v: string | Date) =>
  v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10);

/** Every YYYY-MM-DD from `from` to `to` (inclusive). */
export function dayRange(from: string, to: string): string[] {
  const days: string[] = [];
  const end = Date.parse(`${to}T00:00:00Z`);
  for (
    let t = Date.parse(`${from}T00:00:00Z`);
    t <= end && days.length < 400;
    t += 86_400_000
  ) {
    days.push(new Date(t).toISOString().slice(0, 10));
  }
  return days;
}

export function buildUsageSummary(input: {
  from: string;
  to: string;
  routes: RouteAggRow[];
  daily: DailyAggRow[];
  members: MemberAggRow[];
  lastSeenAllTime: LastSeenRow[];
}) {
  const days = dayRange(input.from, input.to);
  const daily = new Map<string, Map<string, number>>();
  for (const d of input.daily) {
    const m = daily.get(d.route) ?? new Map<string, number>();
    m.set(dayKey(d.day), n(d.opens));
    daily.set(d.route, m);
  }
  const screens = input.routes
    .map((r) => {
      const opens = n(r.opens);
      const desktopOpens = n(r.desktop_opens);
      const perDay = daily.get(r.route);
      return {
        route: r.route,
        opens,
        totalSeconds: n(r.total_seconds),
        medianSeconds: Math.round(n(r.median_seconds)),
        members: n(r.members),
        desktopOpens,
        classicOpens: opens - desktopOpens,
        desktopShare: opens ? Math.round((desktopOpens / opens) * 100) : 0,
        desktopSeconds: n(r.desktop_seconds),
        lastSeenAt: iso(r.last_seen),
        daily: days.map((day) => perDay?.get(day) ?? 0),
      };
    })
    .sort((a, b) => b.opens - a.opens || b.totalSeconds - a.totalSeconds);
  const seen = new Set(screens.map((s) => s.route));
  // Opened before the range but not inside it: still show when it was last opened.
  const notInRange = input.lastSeenAllTime
    .filter((r) => !seen.has(r.route))
    .map((r) => ({ route: r.route, lastSeenAt: iso(r.last_seen) }))
    .sort((a, b) => String(b.lastSeenAt).localeCompare(String(a.lastSeenAt)));
  const members = input.members
    .map((m) => ({
      userId: m.user_id,
      name: m.name ?? '',
      role: m.role ?? '',
      opens: n(m.opens),
      totalSeconds: n(m.total_seconds),
      screens: n(m.screens),
      desktopOpens: n(m.desktop_opens),
      lastSeenAt: iso(m.last_seen),
    }))
    .sort((a, b) => b.totalSeconds - a.totalSeconds);
  const totals = screens.reduce(
    (acc, s) => ({
      opens: acc.opens + s.opens,
      totalSeconds: acc.totalSeconds + s.totalSeconds,
      desktopOpens: acc.desktopOpens + s.desktopOpens,
    }),
    { opens: 0, totalSeconds: 0, desktopOpens: 0 },
  );
  return {
    from: input.from,
    to: input.to,
    days,
    totals: {
      ...totals,
      screens: screens.length,
      members: members.length,
      desktopShare: totals.opens ? Math.round((totals.desktopOpens / totals.opens) * 100) : 0,
    },
    screens,
    notInRange,
    members,
  };
}

export type UsageSummary = ReturnType<typeof buildUsageSummary>;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** IST calendar date of a timestamp (ms). */
export function istDate(t: number): string {
  return new Date(t + 330 * 60_000).toISOString().slice(0, 10);
}

/** from/to as IST dates: default the last 14 days, at most 180 days back from `to`. */
export function resolveRange(from?: unknown, to?: unknown, now = Date.now()) {
  const today = istDate(now);
  const toDay = typeof to === 'string' && DATE_RE.test(to) && to <= today ? to : today;
  const toMs = Date.parse(`${toDay}T00:00:00Z`);
  const fallbackFrom = new Date(toMs - 13 * 86_400_000).toISOString().slice(0, 10);
  const minFrom = new Date(toMs - 179 * 86_400_000).toISOString().slice(0, 10);
  let fromDay =
    typeof from === 'string' && DATE_RE.test(from) && from <= toDay ? from : fallbackFrom;
  if (fromDay < minFrom) fromDay = minFrom;
  return { from: fromDay, to: toDay };
}
