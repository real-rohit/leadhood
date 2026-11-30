/**
 * IndiaMART BuyLead buying (Leadhood Capture extension): settings defaults and the pure checks that
 * run before any AI call. IndiaMART has no API to list or buy BuyLeads, so the extension reads the
 * cards on seller.indiamart.com/bltxn and Leadhood decides; a bought lead then arrives through the
 * normal CRM pull as QUERY_TYPE 'B'.
 */

export type BuyLeadMode = 'approve' | 'auto';

export interface BuyLeadSettings {
  /** Off = cards still get a verdict, but nothing may be bought. */
  enabled: boolean;
  /** approve = the person presses Buy; auto = the extension buys every "buy" verdict. */
  mode: BuyLeadMode;
  /** BuyLeads bought per day (India time), across the whole team. */
  dailyLimit: number;
  /** What to buy, in plain words, for the AI. */
  rules: string;
  /** Only these states ([] = any). */
  states: string[];
  excludeStates: string[];
  /** The product must contain one of these words ([] = any). */
  includeWords: string[];
  excludeWords: string[];
  /** Skip a lead whose order value is known and below this (₹, 0 = off). */
  minOrderValue: number;
  gstOnly: boolean;
  /** IndiaMART marks some cards "This might just be a catalog view". */
  skipCatalogViews: boolean;
  /** Skip leads posted longer ago than this (hours, 0 = off). */
  maxAgeHours: number;
  /** Buy only inside these hours (India time). Off = any time. */
  hoursOn: boolean;
  hoursStart: number;
  hoursEnd: number;
  /** The extension keeps a BuyLeads tab and refreshes it by itself (inside the hours). */
  scheduleOn: boolean;
  scheduleEveryMin: number;
  /** Autopilot pause: set by Leadhood (no credits, repeated errors) or by a person; null = running. */
  pausedAt: string | null;
  /** credits | errors | manual */
  pauseReason: string | null;
  /** When it resumes by itself; null with pausedAt set = until a person resumes. */
  pausedUntil: string | null;
  /** What one IndiaMART credit costs, in rupees (0 = not set: ROI shows no money). */
  creditPrice: number;
  /** Credits to spend per India week (0 = off). Spread over the days left, never above dailyLimit. */
  weeklyCreditBudget: number;
  /** Level 3: Leadhood applies small, well-supported rule changes itself, with Undo. */
  selfTune: boolean;
  /** After a BuyLead is bought and matched to its lead: a "Call buyer now" task due in afterBuyCallMinutes. */
  afterBuyCallTask: boolean;
  afterBuyCallMinutes: number;
  /** Fill the lead from the BuyLead text (requirement, quantity, order value) and note the details. */
  afterBuyFillLead: boolean;
  /** Write a suggested first message on the lead and the task (never sent by Leadhood). */
  afterBuySuggestOpener: boolean;
  /** Rule changes made by the coach (newest first, last 20), each with what it replaced so it can be undone. */
  tuneLog: TuneEntry[];
}

export interface TuneEntry {
  id: string;
  at: string;
  /** owner = accepted on the page; auto = applied by self-tuning. */
  by: 'owner' | 'auto';
  summary: string;
  /** The values the changed fields had before. */
  before: Record<string, unknown>;
}

export const BUYLEAD_DEFAULTS: BuyLeadSettings = {
  enabled: false,
  mode: 'approve',
  dailyLimit: 25,
  rules: '',
  states: [],
  excludeStates: [],
  includeWords: [],
  excludeWords: [],
  minOrderValue: 0,
  gstOnly: false,
  skipCatalogViews: true,
  maxAgeHours: 48,
  hoursOn: false,
  hoursStart: 9,
  hoursEnd: 19,
  scheduleOn: false,
  scheduleEveryMin: 15,
  pausedAt: null,
  pauseReason: null,
  pausedUntil: null,
  creditPrice: 0,
  weeklyCreditBudget: 0,
  selfTune: false,
  afterBuyCallTask: false,
  afterBuyCallMinutes: 5,
  afterBuyFillLead: false,
  afterBuySuggestOpener: false,
  tuneLog: [],
};

export function normalizeBuyLeadSettings(raw: unknown): BuyLeadSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<
    string,
    unknown
  >;
  const list = (v: unknown) =>
    Array.isArray(v)
      ? [
          ...new Set(v.map((x) => String(x ?? '').trim()).filter(Boolean)),
        ].slice(0, 100)
      : [];
  const num = (v: unknown, def: number, min: number, max: number) => {
    const n = Number(v);
    return Number.isFinite(n)
      ? Math.min(max, Math.max(min, Math.round(n)))
      : def;
  };
  return {
    enabled: r.enabled === true,
    mode: r.mode === 'auto' ? 'auto' : 'approve',
    dailyLimit: num(r.dailyLimit, BUYLEAD_DEFAULTS.dailyLimit, 0, 500),
    rules: typeof r.rules === 'string' ? r.rules.slice(0, 4000) : '',
    states: list(r.states),
    excludeStates: list(r.excludeStates),
    includeWords: list(r.includeWords),
    excludeWords: list(r.excludeWords),
    minOrderValue: num(r.minOrderValue, 0, 0, 1_000_000_000),
    gstOnly: r.gstOnly === true,
    skipCatalogViews: r.skipCatalogViews !== false,
    maxAgeHours: num(r.maxAgeHours, BUYLEAD_DEFAULTS.maxAgeHours, 0, 24 * 60),
    hoursOn: r.hoursOn === true,
    hoursStart: num(r.hoursStart, BUYLEAD_DEFAULTS.hoursStart, 0, 23),
    // 0 as the end hour means midnight (end of the day), not 1:00.
    hoursEnd: Number(r.hoursEnd) === 0 ? 24 : num(r.hoursEnd, BUYLEAD_DEFAULTS.hoursEnd, 1, 24),
    scheduleOn: r.scheduleOn === true,
    scheduleEveryMin: num(r.scheduleEveryMin, BUYLEAD_DEFAULTS.scheduleEveryMin, 5, 240),
    pausedAt: isoOrNull(r.pausedAt),
    pauseReason:
      typeof r.pauseReason === 'string' && r.pausedAt ? r.pauseReason.slice(0, 40) : null,
    pausedUntil: isoOrNull(r.pausedUntil),
    creditPrice: num(r.creditPrice, 0, 0, 100_000),
    weeklyCreditBudget: num(r.weeklyCreditBudget, 0, 0, 100_000),
    selfTune: r.selfTune === true,
    afterBuyCallTask: r.afterBuyCallTask === true,
    afterBuyCallMinutes: num(r.afterBuyCallMinutes, 5, 1, 240),
    afterBuyFillLead: r.afterBuyFillLead === true,
    afterBuySuggestOpener: r.afterBuySuggestOpener === true,
    tuneLog: normalizeTuneLog(r.tuneLog),
  };
}

function normalizeTuneLog(v: unknown): TuneEntry[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((e) => e && typeof e === 'object' && typeof (e as TuneEntry).id === 'string')
    .slice(0, 20)
    .map((e) => {
      const x = e as TuneEntry;
      return {
        id: x.id.slice(0, 80),
        at: isoOrNull(x.at) ?? new Date(0).toISOString(),
        by: x.by === 'auto' ? ('auto' as const) : ('owner' as const),
        summary: String(x.summary ?? '').slice(0, 300),
        before: x.before && typeof x.before === 'object' ? x.before : {},
      };
    });
}

function isoOrNull(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const t = Date.parse(v);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

/** One BuyLead card as the extension read it from the page. */
export interface BuyLeadCard {
  /** Stable key the extension builds from the card text (no offer id is on the page). */
  key: string;
  title: string;
  category?: string | null;
  city?: string | null;
  state?: string | null;
  /** "3 hrs ago", "52 mins ago", "Yesterday". */
  postedAgo?: string | null;
  /** Label → value: Quantity, Order Value, Buyer Filled Details, Thickness… */
  details?: Record<string, string> | null;
  memberSince?: string | null;
  gstVerified?: boolean | null;
  buys?: string | null;
  engagement?: string | null;
  catalogView?: boolean | null;
  /** Mobile / Email / WhatsApp available. */
  available?: string[] | null;
}

const UNIT: Record<string, number> = {
  k: 1e3,
  thousand: 1e3,
  lakh: 1e5,
  lakhs: 1e5,
  lac: 1e5,
  lacs: 1e5,
  cr: 1e7,
  crore: 1e7,
  crores: 1e7,
};

/** "Rs. 50,000 to 1 Lakh" → { min: 50000, max: 100000 }; "Rs. 68,000 - 75,000" → 68000–75000; else null. */
export function parseOrderValue(
  text: string | null | undefined,
): { min: number; max: number } | null {
  const s = String(text ?? '')
    .toLowerCase()
    .replace(/,/g, '');
  const parts = [
    ...s.matchAll(/(\d+(?:\.\d+)?)\s*(k|thousand|lakhs?|lacs?|cr|crores?)?/g),
  ].map((m) => ({
    n: Number(m[1]),
    unit: m[2] ? (UNIT[m[2]] ?? 1) : null,
  }));
  if (!parts.length) return null;
  // "1 to 2 Crore": a small bare number shares the unit written after it;
  // "50,000 to 1 Lakh": a full rupee amount keeps its own value.
  const nums = parts.map((p, i) => {
    if (p.unit) return p.n * p.unit;
    const later = parts.slice(i + 1).find((q) => q.unit)?.unit;
    return later && p.n < 1000 ? p.n * later : p.n;
  });
  return { min: Math.min(...nums), max: Math.max(...nums) };
}

/** "52 mins ago" → 0.87, "3 hrs ago" → 3, "Yesterday" → 24, "2 days ago" → 48; unknown → null. */
export function parseAgeHours(text: string | null | undefined): number | null {
  const s = String(text ?? '')
    .toLowerCase()
    .trim();
  if (!s) return null;
  if (/just now|few sec/.test(s)) return 0;
  if (s.includes('yesterday')) return 24;
  const m = s.match(/(\d+)\s*(sec|min|hr|hour|day|week|month)/);
  if (!m) return null;
  const n = Number(m[1]);
  const per: Record<string, number> = {
    sec: 1 / 3600,
    min: 1 / 60,
    hr: 1,
    hour: 1,
    day: 24,
    week: 168,
    month: 720,
  };
  return n * per[m[2]];
}

const lower = (s: string | null | undefined) => (s ?? '').toLowerCase();

function detail(card: BuyLeadCard, label: RegExp): string | null {
  for (const [k, v] of Object.entries(card.details ?? {}))
    if (label.test(k)) return v;
  return null;
}

/**
 * The owner's hard filters. Returns the reason to skip, or null when the card goes on to the AI.
 * Missing information never skips a card (the AI weighs it), except where the owner asked for it
 * (GST only).
 */
export function hardFilterSkip(
  card: BuyLeadCard,
  s: BuyLeadSettings,
): string | null {
  const text =
    `${card.title} ${card.category ?? ''} ${detail(card, /variety|product/i) ?? ''}`.toLowerCase();
  const state = lower(card.state).trim();
  if (s.states.length && state && !s.states.some((x) => lower(x) === state))
    return `State ${card.state} is not in your list`;
  if (state && s.excludeStates.some((x) => lower(x) === state))
    return `State ${card.state} is excluded`;
  const bad = s.excludeWords.find((w) => text.includes(lower(w)));
  if (bad) return `Product has the excluded word "${bad}"`;
  if (
    s.includeWords.length &&
    !s.includeWords.some((w) => text.includes(lower(w)))
  ) {
    return 'Product matches none of your product words';
  }
  if (s.skipCatalogViews && card.catalogView)
    return 'IndiaMART says this might just be a catalog view';
  if (s.gstOnly && card.gstVerified !== true)
    return 'Buyer is not GST verified';
  if (s.maxAgeHours > 0) {
    const age = parseAgeHours(card.postedAgo);
    if (age !== null && age > s.maxAgeHours)
      return `Posted ${card.postedAgo}, older than ${s.maxAgeHours} hours`;
  }
  if (s.minOrderValue > 0) {
    const v = parseOrderValue(detail(card, /order value/i));
    if (v && v.max < s.minOrderValue) {
      return `Order value up to ₹${v.max.toLocaleString('en-IN')} is below ₹${s.minOrderValue.toLocaleString('en-IN')}`;
    }
  }
  return null;
}

/** One line per card for the AI prompt. */
export function cardForPrompt(card: BuyLeadCard): string {
  const parts = [
    `key=${card.key}`,
    `product: ${card.title}`,
    card.category ? `category: ${card.category}` : null,
    [card.city, card.state].filter(Boolean).length
      ? `place: ${[card.city, card.state].filter(Boolean).join(', ')}`
      : null,
    card.postedAgo ? `posted: ${card.postedAgo}` : null,
    ...Object.entries(card.details ?? {}).map(([k, v]) => `${k}: ${v}`),
    card.memberSince ? `buyer ${card.memberSince}` : null,
    card.gstVerified ? 'GST verified' : null,
    card.buys ? `buyer usually buys: ${card.buys}` : null,
    card.engagement ? `engagement: ${card.engagement}` : null,
    // IndiaMART's "might just be a catalog view" note means the buyer viewed this product's
    // catalogue (the product above). Owners' rules often buy exactly these, so say it plainly.
    card.catalogView
      ? `catalogue view: YES (the buyer viewed the catalogue of "${card.title}"; IndiaMART notes it might just be a catalog view)`
      : 'catalogue view: no',
  ].filter(Boolean);
  return `- ${parts.join(' | ')}`.slice(0, 1500);
}

/** Words of a product name that matter for matching a bought card to a pulled lead. */
export function productWords(s: string | null | undefined): Set<string> {
  return new Set(
    lower(s)
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter(
        (w) => w.length >= 3 && !['and', 'for', 'the', 'with'].includes(w),
      ),
  );
}

/** Share of the card's product words found in the pulled lead's product text (0–1). */
export function productOverlap(cardTitle: string, leadProduct: string): number {
  const a = productWords(cardTitle);
  if (!a.size) return 0;
  const b = productWords(leadProduct);
  let hit = 0;
  for (const w of a) if (b.has(w)) hit++;
  return hit / a.size;
}

/** Start of today in India (UTC instant), for the daily limit. */
export function startOfIndiaDay(now = new Date()): Date {
  const ist = new Date(now.getTime() + 330 * 60_000);
  ist.setUTCHours(0, 0, 0, 0);
  return new Date(ist.getTime() - 330 * 60_000);
}

/**
 * The settings a verdict depends on (rules + filters, not on/off, mode or the daily limit). Saved
 * with each verdict: when the owner changes them, verdicts not yet bought are checked again.
 */
/** Bump when the AI prompt changes how cards are judged, so open verdicts are checked again. */
const DECISION_PROMPT_VERSION = 2;

export function decisionFingerprint(s: BuyLeadSettings): string {
  const sorted = (a: string[]) => [...a].map((x) => x.toLowerCase()).sort();
  const basis = JSON.stringify([
    DECISION_PROMPT_VERSION,
    s.rules.trim(),
    sorted(s.states),
    sorted(s.excludeStates),
    sorted(s.includeWords),
    sorted(s.excludeWords),
    s.minOrderValue,
    s.gstOnly,
    s.skipCatalogViews,
    s.maxAgeHours,
  ]);
  // FNV-1a 32-bit: a short tag, not a security hash.
  let h = 0x811c9dc5;
  for (let i = 0; i < basis.length; i++)
    h = Math.imul(h ^ basis.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(16).padStart(8, '0');
}

/** Key in the saved card JSON that holds decisionFingerprint at the time of the verdict. */
export const DECIDED_WITH_KEY = '_decidedWith';

// ── Autopilot (levels, hours, pause) ─────────────────────────────────────────────────────────

/** watch = marks only; approve = a person approves; auto = buys the picks by itself. */
export type BuyLeadLevel = 'watch' | 'approve' | 'auto';

export function buyLeadLevel(s: Pick<BuyLeadSettings, 'enabled' | 'mode'>): BuyLeadLevel {
  if (!s.enabled) return 'watch';
  return s.mode === 'auto' ? 'auto' : 'approve';
}

/** The settings a level means. */
export function levelToSettings(level: BuyLeadLevel): Pick<BuyLeadSettings, 'enabled' | 'mode'> {
  if (level === 'watch') return { enabled: false, mode: 'approve' };
  return { enabled: true, mode: level };
}

/** Hour of day (0-23) in India time. */
export function istHour(now = new Date()): number {
  return new Date(now.getTime() + 330 * 60_000).getUTCHours();
}

/** Inside the owner's buying hours (always true when hours are off). Start 22, end 6 wraps midnight. */
export function withinBuyingHours(
  s: Pick<BuyLeadSettings, 'hoursOn' | 'hoursStart' | 'hoursEnd'>,
  now = new Date(),
): boolean {
  if (!s.hoursOn) return true;
  const h = istHour(now);
  const start = s.hoursStart;
  const end = s.hoursEnd === 24 ? 24 : s.hoursEnd;
  if (start === end) return true;
  return start < end ? h >= start && h < end : h >= start || h < end;
}

export function isPaused(
  s: Pick<BuyLeadSettings, 'pausedAt' | 'pausedUntil'>,
  now = new Date(),
): boolean {
  if (!s.pausedAt) return false;
  if (!s.pausedUntil) return true;
  return Date.parse(s.pausedUntil) > now.getTime();
}

/** What the extension and the page need to know right now. */
export function autopilotView(s: BuyLeadSettings, now = new Date()) {
  const paused = isPaused(s, now);
  const inHours = withinBuyingHours(s, now);
  const level = buyLeadLevel(s);
  return {
    level,
    paused,
    pauseReason: paused ? s.pauseReason : null,
    pausedUntil: paused ? s.pausedUntil : null,
    withinHours: inHours,
    hoursOn: s.hoursOn,
    hoursStart: s.hoursStart,
    hoursEnd: s.hoursEnd,
    scheduleOn: s.scheduleOn,
    scheduleEveryMin: s.scheduleEveryMin,
    /** The extension may buy by itself right now (level auto, not paused, inside hours). */
    canAutoBuy: level === 'auto' && !paused && inHours,
    /** A tab should be kept fresh now. */
    shouldRun: s.scheduleOn && level !== 'watch' && !paused && inHours,
  };
}

const CREDIT_RE = /credit|recharge|plan|package|balance|limit/i;

/**
 * Should a failed purchase pause the autopilot? No credits or a plan problem: yes, until a person
 * resumes (the next ones would fail too). Three failures in a row: pause for two hours.
 */
export function pauseAfterFailure(
  message: string | null | undefined,
  recentOutcomes: Array<'bought' | 'failed'>,
  now = new Date(),
): { reason: 'credits' | 'errors'; until: string | null } | null {
  if (message && CREDIT_RE.test(message)) return { reason: 'credits', until: null };
  const last3 = recentOutcomes.slice(0, 3);
  if (last3.length === 3 && last3.every((o) => o === 'failed')) {
    return { reason: 'errors', until: new Date(now.getTime() + 2 * 3_600_000).toISOString() };
  }
  return null;
}
