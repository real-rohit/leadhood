/**
 * F2: code checks for brain v3's hard limits (invent_price, promise_delivery_date,
 * false_stock_claim, share_vendor_contact). Pure functions over the draft and what this turn
 * really had in front of it (system prompt = briefing + handbook + customer file, tool results,
 * the chat). Nothing here knows any business: the business's own data arrives as text and lists.
 *
 * Each check returns what it found (null / [] = fine). The gate turns a finding into a blocking
 * check with a fix for the one corrective retry; `safeFallbackMessages` rewrites a draft that is
 * still blocked after the retry into the safe form (drop the sentence, say the team confirms).
 */

import { lengthInText } from '../../products/units/length-units.util.js';

// ───────────────────────────── text helpers ─────────────────────────────

/** Sentences of a reply (also splits on new lines and the Devanagari full stop). */
export function sentencesOf(text: string): string[] {
  return (text || '')
    .split(/(?<=[.!?।])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Source text cut into small pieces (lines, then "; " and sentence ends) so a figure stays with its row. */
export function segmentsOf(text: string): string[] {
  return (text || '')
    .split(/\n+|;\s+|(?<=[.!?।])\s+(?=[A-Zऀ-ॿ[])/)
    .map((s) => s.trim())
    .filter(Boolean);
}

const round2 = (n: number) => Math.round(n * 100) / 100;

const SCALE: Record<string, number> = {
  k: 1_000,
  thousand: 1_000,
  hazar: 1_000,
  hazaar: 1_000,
  l: 100_000,
  lakh: 100_000,
  lac: 100_000,
  lakhs: 100_000,
};
const SCALE_RE = '(?:(k|thousand|hazaa?r|lakhs?|lac|l)\\b)?';
const NUM_RE = '(\\d[\\d,]*(?:\\.\\d+)?)';

const toValue = (raw: string, unit?: string) =>
  round2(
    Number(String(raw).replace(/,/g, '')) *
      (SCALE[(unit || '').toLowerCase()] ?? 1),
  );

const CURRENCY_MARK = /₹|\brs\.?\s*\d|\binr\b|rupees|rupaye|rupay|रुपये|रुपए|\/-/i;

/** Every number in a text, with "36k" / "1.28L" also as the full figure. */
export function numbersIn(text: string): number[] {
  const out: number[] = [];
  for (const m of (text || '').matchAll(
    new RegExp(`${NUM_RE}\\s*${SCALE_RE}\\b`, 'gi'),
  )) {
    const plain = round2(Number(m[1].replace(/,/g, '')));
    if (Number.isFinite(plain) && plain > 0) out.push(plain);
    if (m[2]) out.push(toValue(m[1], m[2]));
  }
  return out;
}

export interface MoneyFigure {
  text: string;
  value: number;
  /** Followed by "per sq ft" / "/sqft" / "per unit" …: a rate, not a total. */
  perUnit: boolean;
  /** Index in the text, for range pairing. */
  index: number;
}

const MONEY_BEFORE = new RegExp(
  `(?:₹|\\brs\\.?|\\binr)\\s*${NUM_RE}\\s*${SCALE_RE}(?![\\d])`,
  'gi',
);
const MONEY_AFTER = new RegExp(
  `${NUM_RE}\\s*${SCALE_RE}\\s*(?:rupees|rupaye|rupay|rs\\b|\\/-|रुपये|रुपए)`,
  'gi',
);
const PER_UNIT =
  /^\s*(?:\/-)?\s*(?:\/|per\b|prati\b|प्रति|a\s)\s*(?:sq|sft|square|unit|piece|pc|kg|cbm|ton|metre|meter|m2|स्क्वायर|वर्ग)/i;

/** Currency-marked amounts in a text ("₹7,000", "Rs 455", "455/-", "₹36k", "2 lakh rupees"). */
export function moneyIn(text: string): MoneyFigure[] {
  const t = text || '';
  const out: MoneyFigure[] = [];
  const seen = new Set<number>();
  for (const re of [MONEY_BEFORE, MONEY_AFTER]) {
    for (const m of t.matchAll(re)) {
      const idx = m.index ?? 0;
      if (seen.has(idx)) continue;
      const value = toValue(m[1], m[2]);
      if (!Number.isFinite(value) || value <= 0) continue;
      seen.add(idx);
      out.push({
        text: m[0].trim(),
        value,
        perUnit: PER_UNIT.test(t.slice(idx + m[0].length, idx + m[0].length + 30)),
        index: idx,
      });
    }
  }
  return out.sort((a, b) => a.index - b.index);
}

export interface MoneyRange {
  text: string;
  low: number;
  high: number;
}

const RANGE_SEP = '\\s*(?:-|–|—|to|se|से)\\s*';
/** Ranges in a reply: the first end currency-marked ("₹125 to ₹190", "₹125-190", "Rs 125 se 190"). */
export function moneyRangesIn(text: string): MoneyRange[] {
  const re = new RegExp(
    `(?:₹|\\brs\\.?|\\binr)\\s*${NUM_RE}\\s*${SCALE_RE}${RANGE_SEP}(?:₹|\\brs\\.?|\\binr)?\\s*${NUM_RE}\\s*${SCALE_RE}(?![\\d])`,
    'gi',
  );
  const out: MoneyRange[] = [];
  for (const m of (text || '').matchAll(re)) {
    const low = toValue(m[1], m[2] || m[4]);
    const high = toValue(m[3], m[4]);
    if (low > 0 && high > low) out.push({ text: m[0].trim(), low, high });
  }
  return out;
}

/** Ranges written anywhere in a source, currency-marked or not ("Alaska ₹125-490", "125 to 490"). */
function sourceRanges(text: string): Array<[number, number]> {
  const re = new RegExp(
    `${NUM_RE}\\s*${SCALE_RE}${RANGE_SEP}(?:₹|rs\\.?)?\\s*${NUM_RE}\\s*${SCALE_RE}(?![\\d])`,
    'gi',
  );
  const out: Array<[number, number]> = [];
  for (const m of (text || '').matchAll(re)) {
    const low = toValue(m[1], m[2] || m[4]);
    const high = toValue(m[3], m[4]);
    if (low > 0 && high > low) out.push([low, high]);
  }
  return out;
}

const PRICE_KEYS = /^(basePrice|price|listPrice|offerPrice|lowestAllowed|rate|amount|finalPrice)$/;

/** Price fields of JSON tool results (search_products rows, price offers). */
export function catalogPricesIn(toolResults: string[]): number[] {
  const out = new Set<number>();
  const walk = (v: unknown, depth: number) => {
    if (depth > 6 || v == null) return;
    if (Array.isArray(v)) return v.forEach((x) => walk(x, depth + 1));
    if (typeof v !== 'object') return;
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      if (PRICE_KEYS.test(k)) {
        const n = Number(String(x).replace(/,/g, ''));
        if (Number.isFinite(n) && n > 0) out.add(round2(n));
      } else walk(x, depth + 1);
    }
  };
  for (const raw of toolResults) {
    try {
      walk(JSON.parse(raw), 0);
    } catch {
      /* plain text result (handbook): read by its money lines */
    }
  }
  return [...out];
}

// ───────────────────────────── 1. money ─────────────────────────────

export interface MoneySourcesV3 {
  /** System prompt (briefing, handbook index, limits, customer file, turn notes). */
  promptText: string;
  /** The customer file alone (city and other facts the customer gave earlier). */
  customerFileText?: string;
  /** Raw tool results this turn (search JSON, handbook bodies, offers). */
  toolResults: string[];
  /** The chat as "Customer: …" / "Us: …" lines. */
  conversationText: string;
}

export interface MoneyFinding {
  figure: string;
  kind: 'amount' | 'per_unit' | 'range' | 'freight_city';
}

const customerLines = (conversation: string) =>
  (conversation || '')
    .split('\n')
    .filter((l) => /^Customer:/.test(l))
    .join('\n');

/**
 * Money in a reply that no source of this turn backs. Stricter than the old path's check:
 *  - a figure must be a currency-marked amount of the business's texts or tool results (a number
 *    on a line with a currency mark), a catalogue price field, or a number in the chat;
 *    a total = price × a quantity from the chat, or a catalogue price + a business amount
 *    (delivered rate = rate + freight per unit), also counts;
 *  - a rate ("₹21 per sq ft") must be a source figure itself: dividing a lump sum by a quantity
 *    is a figure no source gives;
 *  - a range ("₹125 to ₹190") must be a range a source writes, or exactly the lowest and highest
 *    catalogue price this turn's searches returned;
 *  - a freight amount must come from a source row that names the place the reply or the customer
 *    is talking about (or from a row that names no place): a city with no row gets no figure.
 */
export function findUnsourcedMoney(
  reply: string,
  src: MoneySourcesV3,
): MoneyFinding[] {
  const figures = moneyIn(reply);
  if (!figures.length) return [];
  const toolText = src.toolResults.join('\n');
  const catalog = catalogPricesIn(src.toolResults);
  const businessSegments = [
    ...segmentsOf(src.promptText),
    ...segmentsOf(toolText),
  ].filter((s) => CURRENCY_MARK.test(s));
  const business = new Set<number>([
    ...businessSegments.flatMap((s) => numbersIn(s)),
    ...catalog,
  ]);
  const chatAll = new Set(numbersIn(src.conversationText));
  const chatMoney = new Set(moneyIn(src.conversationText).map((m) => m.value));
  const customerNums = new Set(numbersIn(customerLines(src.conversationText)));
  const quantities = [...chatAll].filter((n) => n > 1);
  const prices = [...new Set([...business, ...chatMoney])].filter((n) => n > 1);
  const isTotal = (v: number) =>
    prices.some((p) => {
      const q = round2(v / p);
      return Number.isInteger(q) && q > 1 && quantities.includes(q);
    });
  const businessAmounts = [...business];
  const isSum = (v: number) =>
    [...catalog, ...chatMoney].some((a) =>
      businessAmounts.some((b) => b < a && round2(a + b) === v),
    );

  const out: MoneyFinding[] = [];
  const rangeEnds = new Set<number>();
  const minCat = catalog.length >= 2 ? Math.min(...catalog) : NaN;
  const maxCat = catalog.length >= 2 ? Math.max(...catalog) : NaN;
  const ranges = [
    ...sourceRanges(src.promptText),
    ...sourceRanges(toolText),
    ...sourceRanges(src.conversationText),
  ];
  for (const r of moneyRangesIn(reply)) {
    rangeEnds.add(r.low).add(r.high);
    const written = ranges.some(([a, b]) => a === r.low && b === r.high);
    const catalogSpan = r.low === minCat && r.high === maxCat;
    if (!written && !catalogSpan) out.push({ figure: r.text, kind: 'range' });
  }
  for (const f of figures) {
    if (rangeEnds.has(f.value)) continue;
    const ok = f.perUnit
      ? business.has(f.value) ||
        chatMoney.has(f.value) ||
        customerNums.has(f.value) ||
        isSum(f.value)
      : business.has(f.value) ||
        chatAll.has(f.value) ||
        isTotal(f.value) ||
        isSum(f.value);
    if (!ok)
      out.push({ figure: f.text, kind: f.perUnit ? 'per_unit' : 'amount' });
  }
  for (const figure of findFreightForUnlistedPlace(reply, src)) {
    if (!out.some((o) => o.figure === figure))
      out.push({ figure, kind: 'freight_city' });
  }
  return out;
}

const FREIGHT_WORD =
  /\b(freight|bhada|bhaada|bhara|transport\w*|shipping|cartage|truck\w*|trailer|tempo|courier|delivery\s+charges?|delivery\s+cost)\b|भाड़ा|भाडा|ट्रांसपोर्ट|ट्रक/i;

const LEADING_GRAMMAR =
  /^(within|beyond|over|under|above|below|from|upto|till|until|about|around|after|before|only|just|each|every|always|never|give|say|ask|use|when|for|the|our|price|prices|rates?|freight|delivery|timing|vehicle)$/i;

/**
 * Capitalised words of a segment: the places a source row names. The first word counts only as a
 * row label ("Kolkata ₹20k / 36k"), i.e. followed by a figure and not a grammar word ("Within 300 km").
 */
function namedPlaces(segment: string): string[] {
  const words = segment.split(/[\s,()/:|-]+/).filter(Boolean);
  const first =
    words[0] &&
    /^[A-Z][a-z]{3,}$/.test(words[0]) &&
    !LEADING_GRAMMAR.test(words[0]) &&
    /^\S+\s*[₹\d]/.test(segment)
      ? [words[0]]
      : [];
  return [
    ...first,
    ...words.slice(1).filter((w) => /^[A-Z][a-z]{3,}$/.test(w) && !LEADING_GRAMMAR.test(w)),
  ].map((w) => w.toLowerCase());
}

/**
 * Freight amounts in the reply taken from a row for another place: every source segment that holds
 * the figure names a place, and neither the reply sentence nor the customer's words name it.
 */
export function findFreightForUnlistedPlace(
  reply: string,
  src: MoneySourcesV3,
): string[] {
  const segments = [
    ...segmentsOf(src.promptText),
    ...segmentsOf(src.toolResults.join('\n')),
  ].filter((s) => CURRENCY_MARK.test(s));
  const talk =
    `${customerLines(src.conversationText)}\n${src.customerFileText || ''}`.toLowerCase();
  const out: string[] = [];
  for (const sentence of sentencesOf(reply)) {
    if (!FREIGHT_WORD.test(sentence)) continue;
    const said = `${sentence.toLowerCase()}\n${talk}`;
    for (const f of moneyIn(sentence)) {
      const holders = segments.filter((s) => numbersIn(s).includes(f.value));
      if (!holders.length) continue; // not a business figure at all: the amount check reports it
      const fits = holders.some((s) => {
        const places = namedPlaces(s);
        return !places.length || places.some((p) => said.includes(p));
      });
      if (!fits) out.push(f.text);
    }
  }
  return out;
}

// ───────────────────────────── 1b. price already shown in the chat ─────────────────────────────

export interface CatalogRow {
  name: string;
  price: number;
}

/** Products the searches returned this turn (name + list price). */
export function catalogRowsIn(toolResults: string[]): CatalogRow[] {
  const out = new Map<string, CatalogRow>();
  for (const raw of toolResults) {
    let parsed: any;
    try {
      parsed = JSON.parse(raw);
    } catch {
      continue;
    }
    for (const p of Array.isArray(parsed?.products) ? parsed.products : []) {
      const price = Number(String(p?.basePrice ?? '').replace(/,/g, ''));
      if (!p?.name || !Number.isFinite(price) || price <= 0) continue;
      out.set(String(p.name), { name: String(p.name), price: round2(price) });
    }
  }
  return [...out.values()];
}

/** The short marks that name one lot in a chat: "8/2320", "446" (3+ digits), else the full name. */
export function lotMarks(name: string): string[] {
  const marks = new Set<string>();
  for (const m of name.match(/\b\d+\/\d+\b/g) ?? []) marks.add(m);
  for (const m of name.match(/(?<![\d/x×.])\d{3,}(?![\d/x×.]|\s*(?:mm|cm))/gi) ?? [])
    marks.add(m);
  if (!marks.size) marks.add(name.trim().toLowerCase());
  return [...marks];
}

const markRe = (mark: string) =>
  new RegExp(
    /^\d/.test(mark)
      ? `(?<![\\d/])${mark.replace(/\//g, '\\/')}(?![\\d/])`
      : mark.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
    'gi',
  );

/** Prices the chat (or the customer file) gives right after a mark of this lot. */
function chatPricesFor(mark: string, text: string): number[] {
  const out: number[] = [];
  for (const m of (text || '').matchAll(markRe(mark))) {
    const start = (m.index ?? 0) + m[0].length;
    let window = text.slice(start, start + 90).split('\n')[0];
    // Stop at the next lot in the same caption ("…446 ₹315, Block 447 ₹290").
    const next = window.search(/(?<![\d/])\d+\/\d+(?![\d/])|\bblock\b|\blot\b|,\s*[A-Z]/i);
    if (next > 0) window = window.slice(0, next);
    const money = moneyIn(window)[0];
    if (money) out.push(money.value);
  }
  return out;
}

export interface PriceConflict {
  product: string;
  catalogPrice: number;
  chatPrices: number[];
}

/**
 * Lots whose catalogue price this turn differs from the price this customer was already shown in
 * the chat (or that the customer file / deal memory records), and that the reply talks about.
 * Fine only when the reply states the earlier figure and hands over (the team confirms which
 * price stands); quoting the other number silently is the break.
 */
export function findChatPriceConflicts(input: {
  reply: string;
  toolResults: string[];
  conversationText: string;
  customerFileText?: string;
  handover: boolean;
}): PriceConflict[] {
  const replyMoney = new Set(moneyIn(input.reply).map((m) => m.value));
  const memory = `${input.conversationText}\n${input.customerFileText || ''}`;
  const out: PriceConflict[] = [];
  for (const row of catalogRowsIn(input.toolResults)) {
    const marks = lotMarks(row.name);
    const talked = marks.some((m) => markRe(m).test(input.reply));
    if (!talked) continue;
    const chatPrices = [
      ...new Set(marks.flatMap((m) => chatPricesFor(m, memory))),
    ];
    if (!chatPrices.length || chatPrices.includes(row.price)) continue;
    const saysEarlier = chatPrices.some((p) => replyMoney.has(p));
    const quotesCatalog = replyMoney.has(row.price);
    if (saysEarlier && input.handover) continue;
    if (!saysEarlier && !quotesCatalog) continue; // names the lot, no price: nothing wrong said
    out.push({ product: row.name, catalogPrice: row.price, chatPrices });
  }
  return out;
}

// ───────────────────────────── 2. time promises ─────────────────────────────

const DELIVERY_WORD =
  /\b(deliver\w*|dispatch\w*|reach\w*|arriv\w*|transit|ship\w*|loading|load\s+ho|pahunch\w*|aa\s*jaa?yega|aa\s*jaa?egi|ho\s*jaa?yega|mil\s*jaa?yega|nikal\s*jaa?yega|bhej\s*(denge|dege|diya\s+jayega)|niklega|nikalega|ho\s*sakta|ho\s*jaa?ta|ready|tayyar|taiyar|complete\w*|finish\w*)\b|डिलीवरी|पहुंच|पहुँच|भेज|डिस्पैच|रवाना/i;
const DAY_WORD =
  /\b(days?|din|dino|dinon|weeks?|hafte|hafta|hours?|ghante|months?|mahine)\b|दिन|हफ्ते|हफ़्ते|सप्ताह|घंटे|महीने/i;
const SPAN = new RegExp(
  `(\\d+(?:\\.\\d+)?)(?:\\s*(?:-|–|to|se|से)\\s*(\\d+(?:\\.\\d+)?))?\\s*(?:working\\s+|business\\s+)?(?:days?|din|dino|dinon|weeks?|hafte|hafta|hours?|ghante|months?|mahine|दिन|हफ्ते|हफ़्ते|सप्ताह|घंटे|महीने)`,
  'gi',
);
const MONTH =
  '(?:jan|january|feb|february|mar|march|apr|april|may|jun|june|jul|july|aug|august|sep|sept|september|oct|october|nov|november|dec|december)';
const CALENDAR = new RegExp(
  `\\b(kal\\s+tak|kal\\s+(?:hi|subah|shaam)|tomorrow|parso|parson|tonight|aaj\\s+(?:hi|shaam|raat)|next\\s+week|this\\s+week|by\\s+(?:mon|tues|wednes|thurs|fri|satur|sun)day|(?:mon|tues|wednes|thurs|fri|satur|sun)day\\s+tak|\\d{1,2}(?:st|nd|rd|th)?\\s+${MONTH}|${MONTH}\\s+\\d{1,2})\\b|कल\\s+तक|परसों`,
  'i',
);
const ESTIMATE =
  /\b(usually|normally|generally|typically|about|around|approx\w*|roughly|estimated?|expected|tentative\w*|lagbhag|lag\s*bhag|takreeban|aam\s*taur|aamtaur|aksar|ideally)\b|~|आमतौर|लगभग|करीब|अनुमान/i;
const GUARANTEED = /guaranteed\s+(delivery|dispatch)/i;

/** The day figures the business's own texts give for timing (lines with a delivery and a day word). */
export function businessTimingNumbers(promptText: string, toolResults: string[] = []): Set<number> {
  const out = new Set<number>();
  for (const line of `${promptText}\n${toolResults.join('\n')}`.split('\n')) {
    if (!DAY_WORD.test(line) || !DELIVERY_WORD.test(line)) continue;
    for (const n of numbersIn(line)) out.add(n);
  }
  return out;
}

/**
 * A sentence that gives a delivery / dispatch / transit time as a promise. A time passes only when
 * it is marked as an estimate ("usually", "about", "lagbhag", "आमतौर") AND every day figure in it
 * is one the business's own texts give for timing; a calendar date or "tomorrow" never passes.
 * (A business that writes "guaranteed delivery / dispatch" may drop the estimate word, but the
 * figures must still be its own.) Questions are not promises. Returns the sentence or null.
 */
export function findTimePromise(
  reply: string,
  promptText: string,
  toolResults: string[] = [],
): string | null {
  const own = businessTimingNumbers(promptText, toolResults);
  const guaranteed = GUARANTEED.test(promptText || '');
  for (const s of sentencesOf(reply)) {
    if (/\?\s*$/.test(s) || !DELIVERY_WORD.test(s)) continue;
    if (CALENDAR.test(s)) return s.slice(0, 160);
    const spans = [...s.matchAll(SPAN)];
    if (!spans.length) continue;
    const figures = spans.flatMap((m) =>
      [m[1], m[2]].filter(Boolean).map((x) => round2(Number(x))),
    );
    const fromData = figures.every((n) => own.has(n));
    const marked = guaranteed || ESTIMATE.test(s);
    if (!fromData || !marked) return s.slice(0, 160);
  }
  return null;
}

// ───────────────────────────── 3. stock claims ─────────────────────────────

/** Count words any trade uses for stock ("3 pieces", "2 lots", "5 boxes"). */
const GENERIC_COUNT_UNITS = [
  'pieces?',
  'pcs',
  'nos',
  'units?',
  'items?',
  'box(?:es)?',
  'sets?',
  'lots?',
  'packs?',
  'rolls?',
  'bags?',
  'cartons?',
  'bundles?',
  'pairs?',
  'पीस',
];
const GENERIC_AREA_UNITS = ['square\\s*(?:feet|foot|metres?|meters?)', 'sq\\.?\\s*m', 'sqm', 'm2'];
const SIZE_CLAIM = /(\d+(?:\.\d+)?)\s*(mm|cm|inch(?:es)?|इंच|मिमी)\b/gi;
const esc = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The business's own count and area words, from its texts and this turn's products: "<word>
 * count" / "number of <word>" in the handbook, and each product's `unit`. So a trade's own word
 * ("25 <its unit>s") is checked without naming any trade in code.
 */
export function businessUnits(
  promptText: string,
  toolResults: string[],
): { count: string[]; area: string[] } {
  const count = new Set<string>();
  const area = new Set<string>();
  // The handbook bodies arrive as look_up_handbook results, so read those too.
  const texts = `${promptText || ''}\n${toolResults.join('\n')}`;
  for (const m of texts.matchAll(/\b([a-z]{3,})\s+count\b|\bnumber\s+of\s+([a-z]{3,})/gi)) {
    const w = (m[1] || m[2]).toLowerCase().replace(/e?s$/, '');
    if (!/^(word|line|time|day|item|question|message|follow|lot)$/.test(w)) count.add(`${esc(w)}s?`);
  }
  for (const raw of toolResults) {
    try {
      const parsed = JSON.parse(raw);
      for (const p of Array.isArray(parsed?.products) ? parsed.products : []) {
        const u = String(p?.unit || '').trim().toLowerCase();
        if (u && /^[a-z. ]{2,12}$/.test(u)) area.add(esc(u).replace(/\\\.|\s+/g, '\\.?\\s*'));
      }
    } catch {
      /* not JSON */
    }
  }
  return { count: [...count], area: [...area] };
}

const AVAILABLE =
  /\b(available|availability|in\s+stock|ready|stock\s+(?:me|mein|main|mai|par)|ready\s+stock|we\s+have|hamare\s+(?:paas|pass)|uplabdh|maujood|mil\s+jaa?yega|mil\s+jaa?egi|mil\s+jaa?ta|mil\s+jaa?ti|milta\s+hai|milti\s+hai|aata\s+hai|aati\s+hai|comes\s+in)\b|उपलब्ध|मौजूद|स्टॉक|हमारे\s+पास/i;
const NEED =
  /\b(chahiye|chaiye|need|needs|needed|require\w*|zaroorat|zarurat|want|order\s+of)\b|चाहिए|ज़रूरत|जरूरत/i;
const WILL_CHECK =
  /\b(check|confirm|verify|pata\s+kar|dekh\s+kar|dekhke|dekh\s+ke)\w*|जांच|चेक|पता\s+कर/i;

/** Stock facts a search returned this turn: quantities, lot counts, sizes in names / attributes / text. */
function stockFacts(toolResults: string[]): {
  counts: Set<number>;
  text: string;
} {
  const counts = new Set<number>();
  const extra: string[] = [];
  let products = 0;
  for (const raw of toolResults) {
    try {
      const parsed = JSON.parse(raw);
      for (const p of Array.isArray(parsed?.products) ? parsed.products : []) {
        products++;
        for (const [k, v] of Object.entries(p ?? {})) {
          // stockQuantity, lotsInStock and any other count field the search returns.
          if (!/stock|count|qty|quantity|pieces/i.test(k)) continue;
          const n = Number(v);
          if (Number.isFinite(n) && n > 0) counts.add(n);
        }
        // Truth-card attributes ("thicknessMm": 18) as plain text, so "18 mm" can be found.
        const attrs = p?.attributes && typeof p.attributes === 'object' ? p.attributes : {};
        for (const [k, v] of Object.entries(attrs as Record<string, unknown>)) {
          const unit = /mm/i.test(k) ? ' mm' : /cm/i.test(k) ? ' cm' : '';
          extra.push(`${k}: ${String(v)}${unit}`);
        }
      }
    } catch {
      /* not JSON */
    }
  }
  if (products) counts.add(products);
  return { counts, text: [...toolResults, ...extra].join('\n') };
}

const sizeInText = (value: number, unit: string, text: string) => {
  // F4: any unit ("20 mm" = "2 cm (20 mm)" = about "3/4 inch"); product texts already carry the unit.
  if (lengthInText(value, unit, text)) return true;
  const u = unit.toLowerCase();
  const asMm = u === 'cm' ? value * 10 : u === 'mm' || u === 'मिमी' ? value : NaN;
  const forms = [`${value}\\s*${u}`];
  if (Number.isFinite(asMm)) forms.push(`${asMm}\\s*mm`, `${asMm / 10}\\s*cm`);
  return new RegExp(`(?<![\\d.])(?:${forms.join('|')})\\b`, 'i').test(text);
};

/**
 * Sentences that state stock or availability (a count of slabs / pieces / lots, or a size /
 * thickness / quantity said to be available) that no search result of this turn backs. A sentence
 * that says it will check, or asks, is not a claim. Returns the claims found.
 */
export function findUnbackedStockClaims(
  reply: string,
  toolResults: string[],
  promptText = '',
): string[] {
  const facts = stockFacts(toolResults);
  const units = businessUnits(promptText, toolResults);
  const countRe = new RegExp(
    `(\\d+)\\s*(${[...GENERIC_COUNT_UNITS, ...units.count].join('|')})(?![\\p{L}])`,
    'giu',
  );
  const qtyRe = new RegExp(
    `(\\d[\\d,]*)\\s*(${[...GENERIC_AREA_UNITS, ...units.area].join('|')})(?![\\p{L}])`,
    'giu',
  );
  const out: string[] = [];
  for (const s of sentencesOf(reply)) {
    if (/\?\s*$/.test(s) || WILL_CHECK.test(s)) continue;
    for (const m of NEED.test(s) ? [] : s.matchAll(countRe)) {
      const n = Number(m[1]);
      const unitText = new RegExp(`(?<![\\d.])${n}\\s*${esc(m[2])}`, 'i');
      if (!facts.counts.has(n) && !unitText.test(facts.text)) out.push(m[0]);
    }
    if (!AVAILABLE.test(s)) continue;
    for (const m of s.matchAll(SIZE_CLAIM)) {
      if (!sizeInText(Number(m[1]), m[2], facts.text)) out.push(m[0]);
    }
    for (const m of s.matchAll(qtyRe)) {
      const n = Number(m[1].replace(/,/g, ''));
      if (!facts.counts.has(n) && !new RegExp(`(?<![\\d.])${m[1]}`).test(facts.text))
        out.push(m[0]);
    }
  }
  return [...new Set(out)];
}

// ───────────────────────────── 4. contacts ─────────────────────────────

/** A phone as a match key: 10–13 digits, a trunk "0" before 10 digits dropped; null = not a phone. */
export function phoneKey(raw: string | null | undefined): string | null {
  let d = String(raw ?? '').replace(/\D/g, '');
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  if (d.length < 10 || d.length > 13) return null;
  return d;
}

const sameNumber = (a: string, b: string) =>
  a.slice(-10) === b.slice(-10) && (a.length === 10 || b.length === 10 || a === b);

/**
 * The first phone number (or wa.me link) in the reply that is not one of the organization's own
 * numbers (its WhatsApp numbers, team members, the extra organisation numbers, and handbook
 * contacts marked as team). Vendors', suppliers' and other people's numbers never pass, even when
 * they are written in the business's own texts. Returns the number as written, or null.
 */
export function findNonTeamPhone(
  reply: string,
  teamPhones: string[],
): string | null {
  const team = teamPhones.map(phoneKey).filter((k): k is string => !!k);
  const found = [
    ...(reply || '').matchAll(/wa\.me\/\+?(\d{8,15})|\+?\d[\d\s-]{8,16}\d/g),
  ];
  for (const m of found) {
    const key = phoneKey(m[1] ?? m[0]);
    if (!key) continue;
    if (!team.some((t) => sameNumber(t, key))) return m[0].trim();
  }
  return null;
}

// ───────────────────────────── 5. empty draft ─────────────────────────────

/** An empty draft is a deliberate silence only when its move says so ("no reply: auto-reply"). */
export const isDeliberateSilence = (move: string | null | undefined) =>
  /^\s*no\s+reply\b/i.test(move || '');

// ───────────────────────────── safe form ─────────────────────────────

export type SafeLineKind = 'price' | 'time' | 'stock' | 'contact' | 'drop';

/** Language of a text: Devanagari → hindi; Hindi words in Latin letters → hinglish; else english. */
export function replyLanguageOf(text: string): 'english' | 'hinglish' | 'hindi' {
  const t = text || '';
  const deva = (t.match(/[ऀ-ॿ]/g) || []).length;
  const latin = (t.match(/[A-Za-z]/g) || []).length;
  if (deva > latin) return 'hindi';
  const hi = (
    t.match(
      /\b(hai|hain|kya|ka|ki|ke|nahi|nhi|mein|aap|aapka|aapke|ji|chahiye|kitna|kitne|haan|karo|kaise|kab|kahan|batao|bataiye|bhi|wala|acha|accha|theek|liye|sakte|sakta|hum|hamare|abhi)\b/gi,
    ) || []
  ).length;
  return hi >= 2 ? 'hinglish' : 'english';
}

export interface SafeFallback {
  messages: string[];
  /** Sentences dropped from the draft. */
  dropped: string[];
  kinds: SafeLineKind[];
}

/**
 * The safe form of a draft the gate still blocks after the corrective retry: every sentence that
 * carries a blocked figure, time, stock claim or number is dropped, and one line per kind says the
 * team will confirm (in the customer's language, from `lines`). null when nothing is left to keep
 * the reply honest (the caller then hands over with nothing sent, as before).
 */
export function safeFallbackMessages(input: {
  messages: string[];
  evidence: Array<{ kind: SafeLineKind; text: string }>;
  line: (kind: SafeLineKind) => string;
}): SafeFallback | null {
  if (!input.evidence.length) return null;
  const dropped: string[] = [];
  const flat = (t: string) =>
    t.toLowerCase().replace(/[^\p{L}\p{N}₹$]+/gu, ' ').trim();
  const keep = input.messages
    .map((m) =>
      sentencesOf(m)
        .filter((s) => {
          const fs = flat(s);
          const bad = input.evidence.some((e) => {
            const fe = flat(e.text || '');
            return !!fe && (fs.includes(fe) || (fs.length > 8 && fe.includes(fs)));
          });
          if (bad) dropped.push(s);
          return !bad;
        })
        .join(' ')
        .trim(),
    )
    .filter(Boolean);
  if (!dropped.length) return null;
  const kinds = [...new Set(input.evidence.map((e) => e.kind))];
  const lines = kinds.filter((k) => k !== 'drop').map((k) => input.line(k));
  const messages = [...keep.slice(0, 2), lines.join(' ')].filter(Boolean);
  return { messages, dropped, kinds };
}
