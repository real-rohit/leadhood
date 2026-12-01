import { zonedParts, zonedWallToUtc } from '../../shared/utils/org-timezone.util.js';

export const PLAN_TOPIC_SOURCES = ['new_products', 'tag', 'topics', 'offers'] as const;
export const PLAN_APPROVAL_MODES = ['approve', 'auto'] as const;
export const MAX_VIDEOS_PER_RUN = 3;
export const MAX_MONTHLY_VIDEOS = 60;
export const MAX_PLAN_TOPICS = 50;
export const MAX_TOPIC_CHARS = 200;
export const MAX_TITLE_PREFIX_CHARS = 40;
/** Drafts waiting for a decision; the plan writes no more until some are approved or rejected. */
export const MAX_PENDING_DRAFTS = 9;
/** A slot missed by more than this (worker down, plan saved later) waits for the next day. */
export const CATCH_UP_MS = 3 * 3600 * 1000;

/** 'H:mm' / 'HH:mm' → 'HH:mm'; throws on anything else. */
export function normalizePlanTime(raw: unknown): string {
  const m = String(raw ?? '').trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) {
    throw new Error('time must be HH:mm (24-hour), e.g. 10:30');
  }
  return `${m[1].padStart(2, '0')}:${m[2]}`;
}

/** Unique sorted weekdays (0 = Sunday … 6 = Saturday); throws on anything else. */
export function normalizePlanDays(raw: unknown): number[] {
  if (!Array.isArray(raw)) throw new Error('days must be a list of weekdays 0–6');
  const days = raw.map(Number);
  if (days.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) {
    throw new Error('days must be weekdays 0 (Sunday) to 6 (Saturday)');
  }
  return [...new Set(days)].sort((a, b) => a - b);
}

/** Trimmed, unique (ignoring case) topics, each at most 200 characters, at most 50. */
export function normalizePlanTopics(raw: unknown): string[] {
  if (!Array.isArray(raw)) throw new Error('topics must be a list');
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of raw) {
    const v = String(t ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_TOPIC_CHARS);
    if (!v || seen.has(v.toLowerCase())) continue;
    seen.add(v.toLowerCase());
    out.push(v);
  }
  if (out.length > MAX_PLAN_TOPICS) throw new Error(`Keep the topics to ${MAX_PLAN_TOPICS} or fewer`);
  return out;
}

export interface PlanSchedule {
  days: number[];
  time: string;
  lastRunAt: Date | null;
}

/** UTC instant of the plan's time on the calendar day of `at` in `tz`. */
function slotOn(at: Date, time: string, tz: string): Date {
  const p = zonedParts(at, tz);
  const [h, m] = time.split(':').map(Number);
  return zonedWallToUtc(p.year, p.month, p.day, h, m, tz);
}

/**
 * The slot to run now, or null: today is a plan day, the time has come (by at most
 * CATCH_UP_MS) and no run has happened since that slot.
 */
export function dueSlot(plan: PlanSchedule, now: Date, tz: string): Date | null {
  if (!plan.days.includes(zonedParts(now, tz).weekday)) return null;
  const slot = slotOn(now, plan.time, tz);
  if (now < slot || now.getTime() - slot.getTime() > CATCH_UP_MS) return null;
  if (plan.lastRunAt && plan.lastRunAt >= slot) return null;
  return slot;
}

/** Next slot after `now` (within 8 days) that has not run yet, for the plan screen. */
export function nextRunAt(plan: PlanSchedule, now: Date, tz: string): Date | null {
  if (!plan.days.length) return null;
  for (let i = 0; i < 8; i++) {
    const day = new Date(now.getTime() + i * 24 * 3600 * 1000);
    if (!plan.days.includes(zonedParts(day, tz).weekday)) continue;
    const slot = slotOn(day, plan.time, tz);
    if (slot.getTime() + CATCH_UP_MS < now.getTime()) continue;
    if (plan.lastRunAt && plan.lastRunAt >= slot) continue;
    return slot < now ? now : slot;
  }
  return null;
}

/** Local midnight on the 1st of the month containing `now`, as a UTC instant. */
export function monthStartUtc(now: Date, tz: string): Date {
  const p = zonedParts(now, tz);
  return zonedWallToUtc(p.year, p.month, 1, 0, 0, tz);
}

/** The next `count` topics from the cursor, wrapping around, and the cursor after them. */
export function nextTopics(topics: string[], cursor: number, count: number): { picked: string[]; cursor: number } {
  if (!topics.length || count <= 0) return { picked: [], cursor: 0 };
  const n = Math.min(count, topics.length);
  const start = ((Math.trunc(cursor) % topics.length) + topics.length) % topics.length;
  const picked = Array.from({ length: n }, (_, i) => topics[(start + i) % topics.length]);
  return { picked, cursor: (start + n) % topics.length };
}

/** How many drafts a run may write: the run size, less what the month and the queue allow. */
export function draftsAllowed(opts: {
  videosPerRun: number;
  monthlyMaxVideos: number;
  madeThisMonth: number;
  pending: number;
}): number {
  if (opts.pending >= MAX_PENDING_DRAFTS) return 0;
  const room = opts.monthlyMaxVideos - opts.madeThisMonth - opts.pending;
  return Math.max(0, Math.min(opts.videosPerRun, room, MAX_PENDING_DRAFTS - opts.pending));
}

/** Video title from the plan's prefix and the AI title (max 120 characters). */
export function planTitle(prefix: string | null | undefined, title: string): string {
  const p = (prefix || '').trim();
  const t = title.trim();
  return (p && !t.toLowerCase().startsWith(p.toLowerCase()) ? `${p} ${t}` : t).slice(0, 120);
}

/** What an offer video should say, from the offer exactly as the owner wrote it. */
export function offerIdea(offer: { title: string; details?: string | null; occasion?: string | null }): string {
  return [
    `Announce this offer: ${offer.title}.`,
    offer.details?.trim() ? `Terms exactly as written: ${offer.details.trim()}.` : '',
    offer.occasion?.trim() ? `Occasion: ${offer.occasion.trim()}.` : '',
  ]
    .filter(Boolean)
    .join(' ')
    .slice(0, 600);
}

/** `%`, `_` and `\` matched literally inside an ILIKE pattern. */
export function likeEscape(s: string): string {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}
