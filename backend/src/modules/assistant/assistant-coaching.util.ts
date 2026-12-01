/**
 * Weekly coaching digest (spec §3.10, owner decision: private to the member, opt-in share) —
 * pure parts: week ranges and the rule-made lines + one tip. Zero LLM. assistant-coaching.service.spec.ts.
 */
import { tr } from '../task-engine/i18n/translate.js';
import { addDaysToKey } from '../../shared/utils/org-timezone.util.js';
import { isoWeekKey } from './assistant-edition.util.js';
import type { AssistantBlock, AssistantLanguage } from './assistant.types.js';

export type CoachingStats = {
  calls: number;
  callsPrev: number;
  /** Calls of 20 s or more. */
  connected: number;
  /** Average minutes to the member's first reply after a customer wrote; null = too few. */
  avgFirstReplyMin: number | null;
  replies: number;
  followupsDue: number;
  followupsOnTime: number;
  /** Org-local hour with the best pick-up rate over 4 weeks (≥ 3 calls), null = not enough calls. */
  bestHour: number | null;
};

export type CoachingBlock = Extract<AssistantBlock, { type: 'coaching' }>;

/** Monday (org day) of an ISO week key "2026-W45". */
export function weekStartDay(week: string): string {
  const m = /^(\d{4})-W(\d{2})$/.exec(week);
  if (!m) throw new Error('Bad week key');
  const year = Number(m[1]);
  const w = Number(m[2]);
  // ISO week 1 holds January 4th.
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const monday = new Date(jan4.getTime() - ((jan4.getUTCDay() || 7) - 1) * 86_400_000 + (w - 1) * 7 * 86_400_000);
  return monday.toISOString().slice(0, 10);
}

/** The last full ISO week before the org day `day`. */
export const lastFullWeek = (day: string) => isoWeekKey(addDaysToKey(day, -7));

export function weekRange(week: string): { startDay: string; endDay: string; prevStartDay: string } {
  const startDay = weekStartDay(week);
  return { startDay, endDay: addDaysToKey(startDay, 7), prevStartDay: addDaysToKey(startDay, -7) };
}

const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : 0);
const hh = (h: number) => `${String(h).padStart(2, '0')}:00`;

/**
 * Lines for the digest, in a fixed order, each only when there is enough data; then at most one
 * tip for the weakest habit (pick-up rate < 40 % with a better hour → call then; first reply > 30 min
 * → reply faster; follow-ups on time < 70 % → close them the same day).
 */
export function coachingLines(s: CoachingStats, lang: AssistantLanguage): { lines: string[]; tip: string | null; enough: boolean } {
  const enough = s.calls >= 3 || s.replies >= 3 || s.followupsDue >= 3;
  if (!enough) return { lines: [], tip: null, enough: false };
  const lines: string[] = [];
  if (s.calls || s.callsPrev) {
    const change = s.callsPrev ? `${s.calls >= s.callsPrev ? '+' : ''}${pct(s.calls - s.callsPrev, s.callsPrev)}%` : '—';
    lines.push(tr(lang, 'assistant.coaching.calls', { n: s.calls, change }));
  }
  const connectPct = pct(s.connected, s.calls);
  if (s.calls >= 5) lines.push(tr(lang, 'assistant.coaching.connect', { pct: connectPct }));
  if (s.avgFirstReplyMin !== null && s.replies >= 3) lines.push(tr(lang, 'assistant.coaching.reply', { min: Math.round(s.avgFirstReplyMin) }));
  const onTime = pct(s.followupsOnTime, s.followupsDue);
  if (s.followupsDue >= 3) lines.push(tr(lang, 'assistant.coaching.followups', { pct: onTime }));
  if (s.bestHour !== null) lines.push(tr(lang, 'assistant.coaching.bestHour', { hour: hh(s.bestHour) }));

  let tip: string | null = null;
  if (s.calls >= 5 && connectPct < 40 && s.bestHour !== null) tip = tr(lang, 'assistant.coaching.tip.connect', { hour: hh(s.bestHour) });
  else if (s.avgFirstReplyMin !== null && s.replies >= 3 && s.avgFirstReplyMin > 30) {
    tip = tr(lang, 'assistant.coaching.tip.reply', { min: Math.round(s.avgFirstReplyMin) });
  } else if (s.followupsDue >= 3 && onTime < 70) tip = tr(lang, 'assistant.coaching.tip.followups');
  return { lines, tip, enough: true };
}

/** The private `coaching` block (lines + tip); null when the week has too little to say. */
export function coachingBlock(week: string, s: CoachingStats, lang: AssistantLanguage): CoachingBlock | null {
  const { lines, tip, enough } = coachingLines(s, lang);
  if (!enough || !lines.length) return null;
  return { type: 'coaching', period: week, lines: tip ? [...lines, tip] : lines, private: true };
}
