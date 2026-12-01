/**
 * G9.3 blog calendar and refresh hints. Days are Indian days (IST), weeks start on Monday.
 */

const IST_MS = 330 * 60_000;
const DAY_MS = 86_400_000;

/** The IST calendar day of a moment, "YYYY-MM-DD". */
export function istDay(at: Date): string {
  return new Date(at.getTime() + IST_MS).toISOString().slice(0, 10);
}

export function addDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS)
    .toISOString()
    .slice(0, 10);
}

/** Monday of the week a day falls in. */
export function weekStart(day: string): string {
  const dow = new Date(`${day}T00:00:00Z`).getUTCDay(); // 0 = Sunday
  return addDays(day, -((dow + 6) % 7));
}

export interface PlanPost {
  id: string;
  title: string;
  state: 'draft' | 'scheduled' | 'published';
  publishedAt: Date | null;
  plannedFor: string | null;
}

export interface CalendarWeek {
  start: string;
  end: string;
  posts: { id: string; title: string; state: PlanPost['state']; day: string }[];
  /** A week from now on with fewer posts than the target. */
  short: boolean;
  current: boolean;
}

/** Weeks around today with the posts that went out or are planned in each. */
export function calendarWeeks(
  posts: PlanPost[],
  now: Date,
  target: number,
  before = 2,
  after = 6,
) {
  const thisWeek = weekStart(istDay(now));
  const weeks: CalendarWeek[] = [];
  for (let i = -before; i < after; i++) {
    const start = addDays(thisWeek, i * 7);
    weeks.push({
      start,
      end: addDays(start, 6),
      posts: [],
      short: false,
      current: i === 0,
    });
  }
  const unplanned: { id: string; title: string }[] = [];
  for (const p of posts) {
    const day =
      p.state !== 'draft' && p.publishedAt
        ? istDay(p.publishedAt)
        : p.plannedFor;
    if (!day) {
      if (p.state === 'draft') unplanned.push({ id: p.id, title: p.title });
      continue;
    }
    const week = weeks.find((w) => day >= w.start && day <= w.end);
    week?.posts.push({ id: p.id, title: p.title, state: p.state, day });
  }
  for (const w of weeks) {
    w.posts.sort((a, b) => a.day.localeCompare(b.day));
    w.short = target > 0 && w.start >= thisWeek && w.posts.length < target;
  }
  return { weeks, unplanned };
}

export type RefreshReason =
  | { kind: 'clicks'; before: number; now: number }
  | { kind: 'product'; product: string; changedAt: string }
  | { kind: 'age'; months: number };

/** Clicks must fall this much (and from at least MIN_CLICKS) to count as falling. */
const CLICK_DROP = 0.4;
const MIN_CLICKS = 10;

/**
 * Why a published post may need refreshing: its Google clicks fell, a product it mentions changed
 * after it was last edited (price, stock, description), or it is over a year old. Editing the
 * post (or marking it up to date) clears what happened before that edit.
 */
export function refreshReasons(
  post: { updatedAt: Date; publishedAt: Date | null; text: string },
  input: {
    clicks?: { now: number; before: number };
    products: { name: string; updatedAt: Date }[];
    now: Date;
  },
): RefreshReason[] {
  const reasons: RefreshReason[] = [];
  const sinceEdit = input.now.getTime() - post.updatedAt.getTime();
  const c = input.clicks;
  if (
    c &&
    c.before >= MIN_CLICKS &&
    c.now <= c.before * (1 - CLICK_DROP) &&
    sinceEdit > 28 * DAY_MS
  ) {
    reasons.push({ kind: 'clicks', before: c.before, now: c.now });
  }
  const text = ` ${post.text.toLowerCase()} `;
  for (const p of input.products) {
    const name = p.name.trim().toLowerCase();
    if (name.length < 4 || p.updatedAt <= post.updatedAt) continue;
    if (!text.includes(name)) continue;
    reasons.push({
      kind: 'product',
      product: p.name.trim(),
      changedAt: p.updatedAt.toISOString(),
    });
    if (reasons.filter((r) => r.kind === 'product').length >= 3) break;
  }
  const months = Math.floor(sinceEdit / (30 * DAY_MS));
  if (post.publishedAt && months >= 12) reasons.push({ kind: 'age', months });
  return reasons;
}

/** The text of a social post made from a blog post. */
export function shareCaption(post: {
  title: string;
  excerpt: string | null;
  url: string;
}): string {
  return [post.title, post.excerpt?.trim() || '', `Read it here: ${post.url}`]
    .filter(Boolean)
    .join('\n\n');
}
