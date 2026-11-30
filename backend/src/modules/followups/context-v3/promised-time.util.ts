/**
 * P14: read a promised time out of one chat message ("kal 4 baje call karna", "after Diwali", "Monday ko
 * aaunga", "2 din baad") and the hot-lead signals ("final rate kya hoga", "advance kitna", "kal visit pakka").
 * Pure regex, no model: P8's mining showed that fixing a date keeps "not now / after Diwali" leads alive and
 * that asking for a call time beats "okay sir". Times are in the org's time zone (IST by default).
 */
import type { HotSignal } from './contracts.js';

/** Festival dates (the first day people mean). Extend once a year. */
const FESTIVALS: Record<string, string[]> = {
  diwali: ['2025-10-20', '2026-11-08', '2027-10-29', '2028-10-17'],
  holi: ['2026-03-04', '2027-03-22', '2028-03-11'],
  dussehra: ['2025-10-02', '2026-10-20', '2027-10-09', '2028-09-27'],
  navratri: ['2025-09-22', '2026-10-11', '2027-09-30', '2028-09-19'],
  chhath: ['2025-10-27', '2026-11-15', '2027-11-04', '2028-10-23'],
  eid: ['2026-03-20', '2027-03-10', '2028-02-27'],
};
const FESTIVAL_ALIASES: Record<string, string> = {
  diwali: 'diwali',
  deepawali: 'diwali',
  deepavali: 'diwali',
  दिवाली: 'diwali',
  holi: 'holi',
  होली: 'holi',
  dussehra: 'dussehra',
  dushera: 'dussehra',
  dasara: 'dussehra',
  dashara: 'dussehra',
  दशहरा: 'dussehra',
  navratri: 'navratri',
  navratre: 'navratri',
  नवरात्रि: 'navratri',
  chhath: 'chhath',
  chath: 'chhath',
  छठ: 'chhath',
  eid: 'eid',
  ईद: 'eid',
};
/** "After <festival>" = this many days after its first day (Diwali week and bhai dooj are over by then). */
const AFTER_FESTIVAL_DAYS = 5;

export type PromisedTime = {
  at: Date;
  /** call = they want a call; visit = they will come; reply = they will message / decide; any = a date only. */
  kind: 'call' | 'visit' | 'reply' | 'any';
  /** Who promised: the customer (we must reach out then) or our seller (they owe it). */
  by: 'customer' | 'seller';
  /** The words matched, for the task text. */
  phrase: string;
  /** True when a clock time was given ("4 baje"); else a default hour was used. */
  exactTime: boolean;
};

type Parts = { y: number; m: number; d: number };

function zonedParts(
  d: Date,
  timeZone: string,
): Parts & { hour: number; minute: number; weekday: number } {
  const f = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    weekday: 'short',
  }).formatToParts(d);
  const get = (t: string) => f.find((p) => p.type === t)?.value || '';
  const wd = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(
    get('weekday'),
  );
  return {
    y: +get('year'),
    m: +get('month'),
    d: +get('day'),
    hour: +get('hour'),
    minute: +get('minute'),
    weekday: wd,
  };
}

/** Wall-clock time in a zone → Date (offset read from the zone at that moment; half-hour zones work). */
export function zonedDate(
  p: Parts,
  hour: number,
  minute: number,
  timeZone: string,
): Date {
  const guess = new Date(Date.UTC(p.y, p.m - 1, p.d, hour, minute));
  const shown = zonedParts(guess, timeZone);
  const shownUtc = Date.UTC(
    shown.y,
    shown.m - 1,
    shown.d,
    shown.hour,
    shown.minute,
  );
  return new Date(guess.getTime() - (shownUtc - guess.getTime()));
}

function addDays(p: Parts, n: number): Parts {
  const t = new Date(Date.UTC(p.y, p.m - 1, p.d + n));
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
}

const WEEKDAYS: Record<string, number> = {
  sunday: 0,
  sun: 0,
  ravivar: 0,
  itwar: 0,
  रविवार: 0,
  monday: 1,
  mon: 1,
  somvar: 1,
  सोमवार: 1,
  tuesday: 2,
  tue: 2,
  mangalvar: 2,
  मंगलवार: 2,
  wednesday: 3,
  wed: 3,
  budhvar: 3,
  बुधवार: 3,
  thursday: 4,
  thu: 4,
  guruvar: 4,
  veervar: 4,
  गुरुवार: 4,
  friday: 5,
  fri: 5,
  shukravar: 5,
  शुक्रवार: 5,
  saturday: 6,
  sat: 6,
  shanivar: 6,
  शनिवार: 6,
};

const NUM_WORDS: Record<string, number> = {
  ek: 1,
  one: 1,
  do: 2,
  two: 2,
  teen: 3,
  three: 3,
  char: 4,
  chaar: 4,
  four: 4,
  panch: 5,
  paanch: 5,
  five: 5,
  chhe: 6,
  six: 6,
  saat: 7,
  seven: 7,
  aath: 8,
  eight: 8,
  nau: 9,
  nine: 9,
  das: 10,
  ten: 10,
};
const num = (s: string) =>
  /^\d+$/.test(s) ? +s : (NUM_WORDS[s.toLowerCase()] ?? NaN);

function clockTime(t: string): { hour: number; minute: number } | null {
  // "4 baje", "4:30 pm", "11 am", "shaam 5 baje", "subah 10"
  const m =
    t.match(
      /\b(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm|a\.m\.|p\.m\.|baje|bje|o'?clock|बजे)/i,
    ) ||
    t.match(
      /\b(subah|morning|shaam|sham|evening|dopahar|dopehar|afternoon|raat|night)\s+(\d{1,2})(?:[:.](\d{2}))?\b/i,
    );
  if (!m) return null;
  let hour: number;
  let minute = 0;
  let mer = '';
  if (/^\d/.test(m[1])) {
    hour = +m[1];
    minute = m[2] ? +m[2] : 0;
    mer = (m[3] || '').toLowerCase();
  } else {
    hour = +m[2];
    minute = m[3] ? +m[3] : 0;
    mer = m[1].toLowerCase();
  }
  if (hour > 23 || minute > 59) return null;
  const pm = /^p|shaam|sham|evening|dopahar|dopehar|afternoon|raat|night/.test(
    mer,
  );
  const am = /^a|subah|morning/.test(mer);
  if (pm && hour < 12) hour += 12;
  if (am && hour === 12) hour = 0;
  // "4 baje" with no am/pm: business hours (1-7 → afternoon / evening).
  if (!pm && !am && hour >= 1 && hour <= 7) hour += 12;
  return { hour, minute };
}

function partOfDayHour(t: string): number | null {
  if (/\b(subah|morning|सुबह)\b/i.test(t)) return 10;
  if (/\b(dopahar|dopehar|afternoon|lunch\s+ke\s+baad)\b/i.test(t)) return 14;
  if (/\b(shaam|sham|evening|शाम)\b/i.test(t)) return 17;
  return null;
}

function kindOf(t: string): PromisedTime['kind'] {
  if (/\b(call|phone|baat\s+kar|ring|कॉल|फोन)\b/i.test(t)) return 'call';
  if (
    /\b(visit|aaunga|aaungi|aayenge|aa\s+jaunga|aa\s+jayenge|come|showroom|factory|godown|dekhne)\b/i.test(
      t,
    )
  )
    return 'visit';
  if (
    /\b(bataunga|bataungi|batayenge|confirm|decide|reply|message|msg|final\s+kar|sochke|soch\s+ke)\b/i.test(
      t,
    )
  )
    return 'reply';
  return 'any';
}

/**
 * A promised time in one message, or null. `sentAt` is when the message was written (dates are relative to
 * it); `by` says who wrote it. Dates in the past are dropped.
 */
export function parsePromisedTime(
  text: string,
  sentAt: Date,
  by: 'customer' | 'seller',
  opts: { timeZone?: string; now?: Date } = {},
): PromisedTime | null {
  const tz = opts.timeZone || 'Asia/Kolkata';
  const now = opts.now || new Date();
  const t = String(text || '').toLowerCase();
  if (!t.trim() || t.length > 600) return null;
  const base = zonedParts(sentAt, tz);
  let day: Parts | null = null;
  let phrase = '';
  let m: RegExpMatchArray | null;

  if (
    (m =
      t.match(/\b(after|baad|ke\s+baad|k\s+baad)\b/) &&
      t.match(
        /(diwali|deepawali|deepavali|दिवाली|holi|होली|dussehra|dushera|dasara|dashara|दशहरा|navratri|navratre|नवरात्रि|chhath|chath|छठ|eid|ईद)/,
      ))
  ) {
    const key = FESTIVAL_ALIASES[m[1]];
    const sentKey = `${base.y}-${String(base.m).padStart(2, '0')}-${String(base.d).padStart(2, '0')}`;
    // The next one on or after the day the message was sent (said a week before, or during the festival week).
    const next = (FESTIVALS[key] || []).find(
      (d) => d >= addDaysKey(sentKey, -AFTER_FESTIVAL_DAYS),
    );
    if (next) {
      const [y, mo, d] = next.split('-').map(Number);
      day = addDays({ y, m: mo, d }, AFTER_FESTIVAL_DAYS);
      phrase = `after ${key}`;
    }
  } else if ((m = t.match(/\b(parso|parson|day\s+after\s+tomorrow|परसों)\b/))) {
    day = addDays(base, 2);
    phrase = m[1];
  } else if ((m = t.match(/\b(kal|tomorrow|tmrw|tmw|कल)\b/))) {
    // "kal" means yesterday too; a promise is about the future, so tomorrow unless the verb is past.
    if (/\b(kiya\s+tha|hua\s+tha|bheja\s+tha|aaya\s+tha|yesterday)\b/.test(t))
      return null;
    day = addDays(base, 1);
    phrase = m[1];
  } else if ((m = t.match(/\b(aaj|today|आज)\b/)) && clockTime(t)) {
    day = base;
    phrase = m[1];
  } else if (
    (m = t.match(
      /\b(\d{1,2}|ek|do|teen|char|chaar|panch|paanch|one|two|three|four|five)\s*(din|day|days|दिन)\s*(baad|mein|me|after|later|में|बाद)?\b/,
    ))
  ) {
    const n = num(m[1]);
    if (n > 0 && n <= 30) {
      day = addDays(base, n);
      phrase = m[0];
    }
  } else if (
    (m = t.match(/\b(next\s+week|agle\s+(hafte|week)|अगले\s+हफ्ते)\b/))
  ) {
    day = addDays(base, (8 - base.weekday) % 7 || 7); // next Monday
    phrase = m[1];
  } else if ((m = t.match(/\b(next\s+month|agle\s+mahine|अगले\s+महीने)\b/))) {
    day = {
      y: base.m === 12 ? base.y + 1 : base.y,
      m: base.m === 12 ? 1 : base.m + 1,
      d: 3,
    };
    phrase = m[1];
  } else {
    for (const [w, wd] of Object.entries(WEEKDAYS)) {
      const re = new RegExp(`(^|[^\\p{L}])${w}([^\\p{L}]|$)`, 'u');
      if (w.length > 3 && re.test(t)) {
        const ahead = (wd - base.weekday + 7) % 7 || 7;
        day = addDays(base, ahead);
        phrase = w;
        break;
      }
    }
  }
  if (!day) return null;
  // Needs a verb of doing something later, so "kal ka rate" or "Monday open hai?" do not count.
  if (
    !/\b(call|phone|baat|aa|aaunga|aaungi|aayenge|aaenge|visit|come|bata|confirm|decide|reply|message|msg|milte|milenge|dekh|sochke|soch|final|karunga|karenge|karte|karna|karo|kariye|will|shall|ring|contact|bhej|send)\w*/.test(
      t,
    )
  ) {
    return null;
  }
  const clock = clockTime(t);
  const hour = clock?.hour ?? partOfDayHour(t) ?? 11;
  const at = zonedDate(day, hour, clock?.minute ?? 0, tz);
  if (at.getTime() <= now.getTime()) return null;
  return { at, kind: kindOf(t), by, phrase, exactTime: !!clock };
}

function addDaysKey(key: string, n: number): string {
  const [y, m, d] = key.split('-').map(Number);
  const p = addDays({ y, m, d }, n);
  return `${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`;
}

// ───────────────────────── Hot-lead signals ─────────────────────────

const HOT: Array<{ signal: HotSignal; re: RegExp }> = [
  {
    signal: 'final_rate',
    re: /\b(final|last|lowest|best|aakhri|akhri|antim)\s+(rate|price|daam|dam|bhav|offer)\b|\brate\s+final\b|\bfinal\s+kitna\b|\bkitne\s+mein\s+(doge|denge|final)\b|अंतिम\s+(रेट|भाव)|फाइनल\s+रेट/i,
  },
  {
    signal: 'advance_payment',
    re: /\b(advance|token\s+(amount|money|paisa)|booking\s+amount|bayana|payment\s+(kaise|kahan|details|kar\s*d)|account\s+(number|no|details)|upi|gpay|google\s+pay|phonepe|paytm|qr\s+code)\b|एडवांस|बयाना/i,
  },
  {
    signal: 'visit_confirmed',
    re: /\b(visit|aa\s+raha|aa\s+rahe|aa\s+rahi|aaunga|aaungi|aayenge|aaenge|aa\s+jaunga|pahunch)\w*\b.*\b(pakka|confirm|confirmed|done|fix|kal|aaj|tomorrow|today|baje)\b|\b(address|location)\s+(bhejo|send|share|bhej\s+do|de\s+do)\b/i,
  },
];

/** Closing-moment signals in one customer message. */
export function hotSignalsIn(text: string): HotSignal[] {
  const t = String(text || '');
  if (!t.trim() || t.length > 800) return [];
  return HOT.filter((h) => h.re.test(t)).map((h) => h.signal);
}
