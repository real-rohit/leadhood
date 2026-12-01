import {
  addDaysToKey,
  zonedDateKey,
  zonedKeyStart,
  zonedParts,
  zonedWallToUtc,
} from '../../shared/utils/org-timezone.util.js';
import type { TuneupWeekday } from './ai-tuneup.types.js';

export const AI_TUNEUP_WEEKS: Record<1 | 2 | 3 | 4, string> = {
  1: 'Money & cache',
  2: 'Mistakes & judge',
  3: 'Conversations',
  4: 'Segments, pipeline, calls',
};

export type TuneupWeekNo = 1 | 2 | 3 | 4;

const DAY_MS = 86_400_000;

/** 'YYYY-MM-DD' of the Monday that starts the org-local week containing `now`. */
export function weekStartKeyFor(now: Date, tz: string): string {
  const p = zonedParts(now, tz);
  // zonedParts.weekday: 0 = Sunday ... 6 = Saturday; Monday-based offset.
  const daysSinceMonday = (p.weekday + 6) % 7;
  return addDaysToKey(zonedDateKey(now, tz), -daysSinceMonday);
}

/** Monday 00:00 org time of the week containing `now`, as a UTC instant. */
export function weekStartFor(now: Date, tz: string): Date {
  return zonedKeyStart(weekStartKeyFor(now, tz), tz);
}

/** 'YYYY-MM-DD' of the Sunday that ends the week starting on `weekStartKey`. */
export function weekEndKeyFor(weekStartKey: string): string {
  return addDaysToKey(weekStartKey, 6);
}

/**
 * Rotation slot 1..4: weeks since the org's first run (anchor) mod 4, plus one. The first run is
 * always week 1; without an anchor every week is week 1.
 */
export function weekNoFor(weekStartKey: string, anchorWeekStart?: string | null): TuneupWeekNo {
  if (!anchorWeekStart) return 1;
  const a = Date.parse(`${anchorWeekStart}T00:00:00.000Z`);
  const w = Date.parse(`${weekStartKey}T00:00:00.000Z`);
  if (Number.isNaN(a) || Number.isNaN(w)) return 1;
  const weeks = Math.round((w - a) / (7 * DAY_MS));
  const slot = ((weeks % 4) + 4) % 4;
  return (slot + 1) as TuneupWeekNo;
}

export function weekLabelFor(weekNo: number): string {
  return AI_TUNEUP_WEEKS[(weekNo as TuneupWeekNo) in AI_TUNEUP_WEEKS ? (weekNo as TuneupWeekNo) : 1];
}

/** UTC instant of `weekday hour:00` (org time) inside the week that starts on `weekStartKey`. */
export function notifyInstantFor(weekStartKey: string, weekday: TuneupWeekday, hour: number, tz: string): Date {
  const key = addDaysToKey(weekStartKey, Math.min(7, Math.max(1, weekday)) - 1);
  const [y, m, d] = key.split('-').map(Number);
  return zonedWallToUtc(y, m, d, Math.min(23, Math.max(0, Math.floor(hour))), 0, tz);
}
