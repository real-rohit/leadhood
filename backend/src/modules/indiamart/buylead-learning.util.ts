import {
  parseOrderValue,
  type BuyLeadCard,
  type BuyLeadSettings,
} from './buylead.util.js';

/** One bought BuyLead with what happened to it in the CRM. */
export interface OutcomeRow {
  title: string;
  state: string | null;
  /** The card's "Order Value" text. */
  orderValueText: string | null;
  boughtAt: Date;
  /** India hour (0-23) the BuyLead was bought. */
  hour: number;
  /** It became a CRM lead. */
  inCrm: boolean;
  /** The customer wrote back after the purchase. */
  replied: boolean;
  stageKind: 'open' | 'won' | 'lost' | null;
  /** Lead value in rupees (counted as revenue when won). */
  value: number;
}

export interface GroupStat {
  key: string;
  bought: number;
  replied: number;
  won: number;
  lost: number;
  revenue: number;
  replyRatePct: number;
}

const pct = (n: number, d: number) => (d ? Math.round((n / d) * 100) : 0);

const STOP = new Set(['the', 'and', 'for', 'with', 'buy', 'need', 'supply', 'supplier', 'required', 'want']);

/** "Italian Marble Slabs 18mm" → "italian marble". Two words keep groups readable. */
export function productGroup(title: string): string {
  const words = String(title ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2 && !STOP.has(w));
  return words.slice(0, 2).join(' ') || 'other';
}

/** Order value band by the card's upper amount. */
export function orderBand(text: string | null | undefined): string {
  const v = parseOrderValue(text);
  if (!v) return 'unknown';
  if (v.max <= 25_000) return 'under 25k';
  if (v.max <= 100_000) return '25k to 1 lakh';
  if (v.max <= 500_000) return '1 to 5 lakh';
  return 'above 5 lakh';
}

/** Upper rupee bound of a band, for suggesting a minimum order value. */
export const BAND_TOP: Record<string, number> = {
  'under 25k': 25_000,
  '25k to 1 lakh': 100_000,
  '1 to 5 lakh': 500_000,
};

export function hourBand(h: number): string {
  if (h >= 6 && h < 12) return 'morning';
  if (h >= 12 && h < 17) return 'afternoon';
  if (h >= 17 && h < 22) return 'evening';
  return 'night';
}

function group(rows: OutcomeRow[], keyOf: (r: OutcomeRow) => string): GroupStat[] {
  const m = new Map<string, GroupStat>();
  for (const r of rows) {
    const key = keyOf(r);
    const g = m.get(key) ?? { key, bought: 0, replied: 0, won: 0, lost: 0, revenue: 0, replyRatePct: 0 };
    g.bought += 1;
    if (r.replied) g.replied += 1;
    if (r.stageKind === 'won') {
      g.won += 1;
      g.revenue += r.value;
    }
    if (r.stageKind === 'lost') g.lost += 1;
    m.set(key, g);
  }
  return [...m.values()]
    .map((g) => ({ ...g, replyRatePct: pct(g.replied, g.bought) }))
    .sort((a, b) => b.bought - a.bought || a.key.localeCompare(b.key));
}

/** Totals and breakdowns of what bought BuyLeads turned into. creditPrice (₹ per credit) 0 = unknown. */
export function summarizeOutcomes(rows: OutcomeRow[], creditPrice: number) {
  const bought = rows.length;
  const replied = rows.filter((r) => r.replied).length;
  const won = rows.filter((r) => r.stageKind === 'won').length;
  const lost = rows.filter((r) => r.stageKind === 'lost').length;
  const revenue = rows.filter((r) => r.stageKind === 'won').reduce((t, r) => t + r.value, 0);
  const spend = bought * Math.max(0, creditPrice);
  return {
    totals: {
      bought,
      inCrm: rows.filter((r) => r.inCrm).length,
      replied,
      replyRatePct: pct(replied, bought),
      won,
      lost,
      winRatePct: pct(won, bought),
      revenue,
      spend,
      costPerLead: creditPrice > 0 && bought ? Math.round(spend / bought) : null,
      costPerReply: creditPrice > 0 && replied ? Math.round(spend / replied) : null,
      costPerWin: creditPrice > 0 && won ? Math.round(spend / won) : null,
      /** Rupees back per rupee spent. */
      roi: spend > 0 ? Math.round((revenue / spend) * 10) / 10 : null,
    },
    byState: group(rows, (r) => (r.state || 'unknown').toLowerCase()),
    byProduct: group(rows, (r) => productGroup(r.title)),
    byOrderValue: group(rows, (r) => orderBand(r.orderValueText)),
    byHour: group(rows, (r) => hourBand(r.hour)),
  };
}

// ── Rule coach ────────────────────────────────────────────────────────────────────────────────

export type CoachField = 'excludeStates' | 'excludeWords' | 'minOrderValue';

export interface CoachSuggestion {
  /** Stable id from the change itself, so a declined suggestion can be remembered. */
  id: string;
  field: CoachField;
  action: 'add' | 'remove' | 'set';
  value: string | number;
  /** One plain line with the numbers behind it. */
  reason: string;
  /** Small and well supported: safe for self-tuning to apply by itself. */
  safe: boolean;
}

/** A pick the owner went against (bought a skip, or declined a pick). */
export interface Override {
  kind: 'bought_despite_skip' | 'declined_pick';
  title: string;
  state: string | null;
}

const MIN_GROUP = 5;

const norm = (s: string) => s.trim().toLowerCase();

/**
 * Plain rules from outcomes, no AI: a state or product that was bought at least five times and never
 * got a reply is suggested for the skip lists; a low order-value band that replies far less than the
 * rest suggests a higher minimum; a skip word or state the owner keeps overriding is suggested for removal.
 */
export function coachSuggestions(
  summary: ReturnType<typeof summarizeOutcomes>,
  overrides: Override[],
  s: Pick<BuyLeadSettings, 'excludeStates' | 'excludeWords' | 'minOrderValue'>,
): CoachSuggestion[] {
  const out: CoachSuggestion[] = [];
  const overall = summary.totals.replyRatePct;

  for (const g of summary.byState) {
    if (g.key === 'unknown' || g.bought < MIN_GROUP || g.replied > 0) continue;
    if (s.excludeStates.some((x) => norm(x) === g.key)) continue;
    out.push({
      id: `excludeStates:add:${g.key}`,
      field: 'excludeStates',
      action: 'add',
      value: g.key,
      reason: `${g.bought} BuyLeads bought from ${g.key}, none replied.`,
      safe: true,
    });
  }

  for (const g of summary.byProduct) {
    if (g.key === 'other' || g.bought < MIN_GROUP || g.replied > 0) continue;
    const word = g.key;
    if (s.excludeWords.some((x) => norm(x) === word)) continue;
    out.push({
      id: `excludeWords:add:${word}`,
      field: 'excludeWords',
      action: 'add',
      value: word,
      reason: `${g.bought} BuyLeads for "${word}" bought, none replied.`,
      safe: false, // a product word can cut wider than the data shows
    });
  }

  // A low order-value band that replies far less than overall.
  const bands = summary.byOrderValue.filter((g) => BAND_TOP[g.key] && g.bought >= MIN_GROUP * 2);
  const low = bands.find((g) => g.key === 'under 25k') ?? bands[0];
  if (low && overall > 0 && low.replyRatePct * 2 <= overall) {
    const top = BAND_TOP[low.key];
    if (top > s.minOrderValue) {
      out.push({
        id: `minOrderValue:set:${top}`,
        field: 'minOrderValue',
        action: 'set',
        value: top,
        reason: `Orders ${low.key} replied ${low.replyRatePct}% of ${low.bought} (overall ${overall}%).`,
        safe: false,
      });
    }
  }

  // Skip words and states the owner keeps overriding.
  const hits = (needle: string, byState: boolean) =>
    overrides.filter(
      (o) =>
        o.kind === 'bought_despite_skip' &&
        (byState ? norm(o.state ?? '') === needle : norm(o.title).includes(needle)),
    ).length;
  for (const w of s.excludeWords) {
    const n = hits(norm(w), false);
    if (n >= 3) {
      out.push({
        id: `excludeWords:remove:${norm(w)}`,
        field: 'excludeWords',
        action: 'remove',
        value: w,
        reason: `You bought ${n} BuyLeads with "${w}" even though Leadhood skipped them.`,
        safe: true,
      });
    }
  }
  for (const st of s.excludeStates) {
    const n = hits(norm(st), true);
    if (n >= 3) {
      out.push({
        id: `excludeStates:remove:${norm(st)}`,
        field: 'excludeStates',
        action: 'remove',
        value: st,
        reason: `You bought ${n} BuyLeads from ${st} even though Leadhood skipped them.`,
        safe: true,
      });
    }
  }
  return out;
}

/** The settings patch one suggestion means (the caller merges it). */
export function suggestionPatch(
  s: Pick<BuyLeadSettings, 'excludeStates' | 'excludeWords' | 'minOrderValue'>,
  sug: CoachSuggestion,
): Partial<Pick<BuyLeadSettings, 'excludeStates' | 'excludeWords' | 'minOrderValue'>> {
  if (sug.field === 'minOrderValue') return { minOrderValue: Number(sug.value) };
  const list = s[sug.field];
  const v = String(sug.value);
  if (sug.action === 'add') return { [sug.field]: list.some((x) => norm(x) === norm(v)) ? list : [...list, v] };
  return { [sug.field]: list.filter((x) => norm(x) !== norm(v)) };
}

// ── Credit pacing ─────────────────────────────────────────────────────────────────────────────

/** Days left in the India week including today (Monday start): Monday = 7, Sunday = 1. */
export function daysLeftInWeek(now = new Date()): number {
  const ist = new Date(now.getTime() + 330 * 60_000);
  const dow = (ist.getUTCDay() + 6) % 7; // Monday = 0
  return 7 - dow;
}

/** Start of the India week (Monday 00:00 IST) as a UTC date. */
export function startOfIndiaWeek(now = new Date()): Date {
  const ist = new Date(now.getTime() + 330 * 60_000);
  const dow = (ist.getUTCDay() + 6) % 7;
  ist.setUTCHours(0, 0, 0, 0);
  ist.setUTCDate(ist.getUTCDate() - dow);
  return new Date(ist.getTime() - 330 * 60_000);
}

/**
 * Today's allowance: the weekly credit budget left (before today) spread over the days left, never
 * above the daily limit. With no weekly budget the daily limit stands.
 */
export function pacedDailyLimit(
  s: Pick<BuyLeadSettings, 'dailyLimit' | 'weeklyCreditBudget'>,
  usedThisWeek: number,
  usedToday: number,
  now = new Date(),
): number {
  if (!s.weeklyCreditBudget || s.weeklyCreditBudget <= 0) return s.dailyLimit;
  const before = Math.max(0, s.weeklyCreditBudget - Math.max(0, usedThisWeek - usedToday));
  const allowance = Math.ceil(before / daysLeftInWeek(now));
  return Math.min(s.dailyLimit, allowance);
}

// ── Buyer memory ──────────────────────────────────────────────────────────────────────────────

/** Same product wanted from the same city: likely the same buyer posting again. */
export function repeatKey(card: Pick<BuyLeadCard, 'title' | 'city'>): string {
  return `${productGroup(card.title)}|${norm(card.city ?? '')}`;
}

/** The reason to skip when a BuyLead like this was bought lately (keys from repeatKey); else null. */
export function repeatBuyerSkip(
  card: Pick<BuyLeadCard, 'title' | 'city'>,
  recentBoughtKeys: Set<string>,
): string | null {
  if (!card.city) return null;
  return recentBoughtKeys.has(repeatKey(card))
    ? `Already bought a similar BuyLead from ${card.city} in the last 14 days`
    : null;
}

/** The lines shown to the AI as the owner's own choices. */
export function overrideExamples(rows: Array<Override & { reason: string | null; orderValue?: string | null }>): string {
  const line = (o: Override & { reason: string | null; orderValue?: string | null }) =>
    `- ${o.title}${o.state ? ` (${o.state})` : ''}${o.orderValue ? `, order ${o.orderValue}` : ''}`;
  const bought = rows.filter((r) => r.kind === 'bought_despite_skip').slice(0, 8);
  const declined = rows.filter((r) => r.kind === 'declined_pick').slice(0, 8);
  return [
    bought.length ? `The owner BOUGHT these although the AI had said skip:\n${bought.map(line).join('\n')}` : '',
    declined.length ? `The owner DECLINED these although the AI had said buy:\n${declined.map(line).join('\n')}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');
}
