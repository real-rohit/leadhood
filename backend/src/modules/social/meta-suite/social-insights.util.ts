/** One published post with its numbers, from either network, in one shape for the dashboard. */
export interface InsightPost {
  channel: 'facebook' | 'instagram';
  accountName: string;
  id: string;
  caption: string;
  type: string | null;
  permalink: string | null;
  thumbnailUrl: string | null;
  postedAt: string | null;
  reach: number | null;
  views: number | null;
  likes: number;
  comments: number;
  shares: number;
  saves: number;
  /** likes + comments + shares + saves */
  engagement: number;
}

export interface BestTimeSlot {
  /** 0 = Sunday … 6 = Saturday, in the business's timezone. */
  weekday: number;
  /** 0–23, in the business's timezone. */
  hour: number;
  posts: number;
  avgEngagement: number;
}

export interface BestTimes {
  /** Posts the answer is based on. Under MIN_POSTS_FOR_BEST_TIME there is no answer yet. */
  basedOnPosts: number;
  enough: boolean;
  slots: BestTimeSlot[];
  /** Average engagement per post for each weekday (index 0 = Sunday); null = no posts that day. */
  byWeekday: (number | null)[];
  /** Average engagement per post for each hour (index 0–23); null = no posts in that hour. */
  byHour: (number | null)[];
}

export const MIN_POSTS_FOR_BEST_TIME = 6;

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** Weekday + hour of a moment in a timezone (falls back to UTC for an unknown zone). */
export function localWeekdayHour(at: Date, timeZone: string): { weekday: number; hour: number } {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      weekday: 'short',
      hour: 'numeric',
      hourCycle: 'h23',
    }).formatToParts(at);
    const weekday = WEEKDAYS.indexOf(parts.find((p) => p.type === 'weekday')?.value ?? '');
    const hour = Number(parts.find((p) => p.type === 'hour')?.value);
    if (weekday >= 0 && Number.isFinite(hour)) return { weekday, hour: hour % 24 };
  } catch {
    // unknown timezone
  }
  return { weekday: at.getUTCDay(), hour: at.getUTCHours() };
}

const avg = (list: number[]): number | null =>
  list.length ? Math.round((list.reduce((a, b) => a + b, 0) / list.length) * 10) / 10 : null;

/**
 * When this business's own posts did best. A slot with one lucky post should not beat a slot that
 * worked four times, so the average is shrunk toward the overall average by how few posts it has.
 */
export function bestTimes(posts: InsightPost[], timeZone: string, top = 3): BestTimes {
  const dated = posts.filter((p) => p.postedAt && !Number.isNaN(new Date(p.postedAt).getTime()));
  const byWeekday: number[][] = Array.from({ length: 7 }, () => []);
  const byHour: number[][] = Array.from({ length: 24 }, () => []);
  const slots = new Map<string, { weekday: number; hour: number; values: number[] }>();
  for (const p of dated) {
    const { weekday, hour } = localWeekdayHour(new Date(p.postedAt as string), timeZone);
    byWeekday[weekday].push(p.engagement);
    byHour[hour].push(p.engagement);
    const key = `${weekday}:${hour}`;
    const slot = slots.get(key) ?? { weekday, hour, values: [] };
    slot.values.push(p.engagement);
    slots.set(key, slot);
  }
  const overall = avg(dated.map((p) => p.engagement)) ?? 0;
  const PRIOR = 2; // pretend every slot already has two average posts
  const ranked = [...slots.values()]
    .map((s) => {
      const sum = s.values.reduce((a, b) => a + b, 0);
      return {
        weekday: s.weekday,
        hour: s.hour,
        posts: s.values.length,
        avgEngagement: avg(s.values) ?? 0,
        score: (sum + overall * PRIOR) / (s.values.length + PRIOR),
      };
    })
    .sort((a, b) => b.score - a.score || b.posts - a.posts)
    .slice(0, top)
    .map(({ score: _score, ...slot }) => slot);
  const enough = dated.length >= MIN_POSTS_FOR_BEST_TIME;
  return {
    basedOnPosts: dated.length,
    enough,
    slots: enough ? ranked : [],
    byWeekday: byWeekday.map(avg),
    byHour: byHour.map(avg),
  };
}

/** Best posts first: engagement, then reach. */
export function topPosts(posts: InsightPost[], limit = 10): InsightPost[] {
  return [...posts]
    .sort((a, b) => b.engagement - a.engagement || (b.reach ?? 0) - (a.reach ?? 0))
    .slice(0, limit);
}

/** Meta's daily insight values → { 'YYYY-MM-DD': number }. end_time is the END of the (US Pacific) day measured. */
export function dailyValues(
  values: { value?: unknown; end_time?: string }[] | undefined,
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const v of values ?? []) {
    if (!v?.end_time) continue;
    const end = new Date(v.end_time);
    if (Number.isNaN(end.getTime())) continue;
    // end_time is midnight US Pacific after the day measured; 12 hours back is safely inside that day.
    const day = new Date(end.getTime() - 12 * 3600_000).toISOString().slice(0, 10);
    const n = typeof v.value === 'number' ? v.value : Number(v.value);
    out[day] = Number.isFinite(n) ? n : 0;
  }
  return out;
}

export const sumValues = (map: Record<string, number>): number =>
  Object.values(map).reduce((a, b) => a + b, 0);

/** Hashtags used across captions, most used first ("#granite" → "granite"). */
export function hashtagCounts(captions: string[], limit = 15): { tag: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const c of captions) {
    const seen = new Set<string>();
    for (const m of (c || '').matchAll(/#([\p{L}\p{N}_]{2,60})/gu)) {
      const tag = m[1].toLowerCase();
      if (seen.has(tag)) continue;
      seen.add(tag);
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
  }
  return [...counts.entries()]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))
    .slice(0, limit);
}

/** "#Granite Slabs " → "graniteslabs"; null when nothing usable is left. */
export function cleanHashtag(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const tag = raw.trim().replace(/^#+/, '').replace(/\s+/g, '').toLowerCase();
  return /^[\p{L}\p{N}_]{2,60}$/u.test(tag) ? tag : null;
}
