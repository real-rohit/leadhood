/**
 * schedule_followup: "Friday 11", "kal shaam", "after 3 days", "agle hafte", "2026-11-07 15:00" → a
 * wall time in the org zone. Rules only; null when nothing readable. Default hour 11:00.
 */
import { addDaysToKey, zonedDateKey, zonedWallToUtc } from '../../shared/utils/org-timezone.util.js';

const WEEKDAYS: Array<[RegExp, number]> = [
  [/(?<![\p{L}])(?:sunday|sun|ravivar|ravi|रविवार|इतवार)(?![\p{L}])/iu, 0],
  [/(?<![\p{L}])(?:monday|mon|somvar|somwar|सोमवार)(?![\p{L}])/iu, 1],
  [/(?<![\p{L}])(?:tuesday|tue|tues|mangalvar|mangal|मंगलवार|मंगल)(?![\p{L}])/iu, 2],
  [/(?<![\p{L}])(?:wednesday|wed|budhvar|budh|बुधवार|बुध)(?![\p{L}])/iu, 3],
  [/(?<![\p{L}])(?:thursday|thu|thurs|guruvar|guru|brihaspativar|गुरुवार|गुरु)(?![\p{L}])/iu, 4],
  [/(?<![\p{L}])(?:friday|fri|shukravar|shukra|शुक्रवार|शुक्र)(?![\p{L}])/iu, 5],
  [/(?<![\p{L}])(?:saturday|sat|shanivar|shani|शनिवार|शनि)(?![\p{L}])/iu, 6],
];

const DEFAULT_HOUR = 11;

export type WhenResult = { iso: string; dayKey: string; hour: number; minute: number } | null;

function hourFromWords(text: string): { hour: number; minute: number } | null {
  const t = text.toLowerCase();
  const explicit = t.match(/(?<!\d)(\d{1,2})(?::(\d{2}))?\s*(am|pm|baje|बजे)?(?![\d:])/u);
  if (explicit) {
    let hour = Number(explicit[1]);
    const minute = explicit[2] ? Number(explicit[2]) : 0;
    const suffix = explicit[3];
    if (hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {
      if (suffix === 'pm' && hour < 12) hour += 12;
      else if (suffix === 'am' && hour === 12) hour = 0;
      else if ((!suffix || suffix === 'baje' || suffix === 'बजे') && hour >= 1 && hour <= 7 && !/(?<![\p{L}\p{M}])(?:morning|subah|सुबह)(?![\p{L}\p{M}])/iu.test(t)) hour += 12; // "Friday 4" = 16:00 for a sales call
      return { hour, minute };
    }
  }
  if (/(?<![\p{L}])(?:shaam|sham|evening|शाम)(?![\p{L}])/iu.test(t)) return { hour: 18, minute: 0 };
  if (/(?<![\p{L}])(?:dopahar|afternoon|noon|दोपहर)(?![\p{L}])/iu.test(t)) return { hour: 13, minute: 0 };
  if (/(?<![\p{L}])(?:subah|morning|सुबह)(?![\p{L}])/iu.test(t)) return { hour: 10, minute: 0 };
  if (/(?<![\p{L}])(?:raat|night|रात)(?![\p{L}])/iu.test(t)) return { hour: 20, minute: 0 };
  return null;
}

/** Days from today (org zone) the text points at; null when no day word is present. */
function daysFromWords(text: string, now: Date, tz: string): number | null {
  const t = text.toLowerCase();
  const iso = t.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (iso) {
    const today = zonedDateKey(now, tz);
    const target = `${iso[1]}-${iso[2]}-${iso[3]}`;
    const diff = Math.round((Date.parse(`${target}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
    return Number.isFinite(diff) ? diff : null;
  }
  if (/(?<![\p{L}])(?:aaj|today|आज|abhi|अभी)(?![\p{L}])/iu.test(t)) return 0;
  if (/(?<![\p{L}])(?:parso|day after|परसों)(?![\p{L}])/iu.test(t)) return 2;
  if (/(?<![\p{L}])(?:kal|tomorrow|tmrw|कल)(?![\p{L}])/iu.test(t)) return 1;
  const after = t.match(/(?:after|in|baad|बाद)?\s*(\d{1,2})\s*(?:days?|din|दिन)(?:\s*(?:baad|me|mein|बाद|में))?/u);
  if (after) return Number(after[1]);
  if (/(?:next|agle|agla|अगले)\s*(?:week|hafte|hafta|हफ़्ते|हफ्ते|सप्ताह)/iu.test(t)) return 7;
  if (/(?:next|agle|agla|अगले)\s*(?:month|mahine|महीने)/iu.test(t)) return 30;
  const todayDow = new Date(zonedDateKey(now, tz) + 'T00:00:00Z').getUTCDay();
  for (const [re, dow] of WEEKDAYS) {
    if (re.test(t)) {
      let diff = (dow - todayDow + 7) % 7;
      if (diff === 0) diff = 7;
      return diff;
    }
  }
  return null;
}

export function parseWhen(text: string | null | undefined, tz: string, now = new Date()): WhenResult {
  const raw = String(text ?? '').trim();
  if (!raw) return null;
  const days = daysFromWords(raw, now, tz);
  const time = hourFromWords(raw.replace(/\d{4}-\d{2}-\d{2}/, ''));
  if (days === null && !time) return null;
  let dayKey = addDaysToKey(zonedDateKey(now, tz), days ?? 0);
  const { hour, minute } = time ?? { hour: DEFAULT_HOUR, minute: 0 };
  const wall = (key: string) => {
    const [y, m, d] = key.split('-').map(Number);
    return zonedWallToUtc(y, m, d, hour, minute, tz);
  };
  let at = wall(dayKey);
  // "at 4" with no day and the hour already past → tomorrow.
  if (days === null && at.getTime() <= now.getTime()) {
    dayKey = addDaysToKey(dayKey, 1);
    at = wall(dayKey);
  }
  return { iso: at.toISOString(), dayKey, hour, minute };
}
