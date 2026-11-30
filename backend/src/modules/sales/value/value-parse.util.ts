/**
 * Reading an amount from what a salesperson types in a WhatsApp group (package S3): "210 rate",
 * "rate 210/sqft", "@210", "3.5 lakh", "₹3,50,000", "total 1.2 cr", "dhai lakh", "35k", "साढ़े तीन लाख".
 * Pure: no database, no AI. Generic for every business (units come from the sale, not from here).
 */

export type AmountKind = 'rate' | 'amount';

export interface ParsedAmount {
  /** rate = price per unit, amount = the total of the sale. */
  kind: AmountKind;
  value: number;
  /** Currency when the text names one ($, usd, €…), else null (the sale's currency). */
  currency: string | null;
  /** How the kind was decided: a word in the text, or a guess from the size of the number. */
  decidedBy: 'marker' | 'size';
}

const DEVANAGARI_DIGITS = '०१२३४५६७८९';

/** Spoken numbers people use with lakh / crore / hazaar (Hinglish and Hindi). */
const WORD_NUMBERS: Record<string, number> = {
  ek: 1,
  एक: 1,
  do: 2,
  दो: 2,
  teen: 3,
  tin: 3,
  तीन: 3,
  char: 4,
  chaar: 4,
  चार: 4,
  panch: 5,
  paanch: 5,
  पांच: 5,
  पाँच: 5,
  chhe: 6,
  chhah: 6,
  छह: 6,
  saat: 7,
  सात: 7,
  aath: 8,
  आठ: 8,
  nau: 9,
  नौ: 9,
  das: 10,
  दस: 10,
  bees: 20,
  बीस: 20,
  pachas: 50,
  pachaas: 50,
  पचास: 50,
};

/** Words that stand for a whole number with a half or quarter ("dedh" = 1.5, "dhai" = 2.5). */
const FRACTION_WORDS: Record<string, number> = {
  dedh: 1.5,
  derh: 1.5,
  डेढ़: 1.5,
  डेढ: 1.5,
  dhai: 2.5,
  dhaai: 2.5,
  adhai: 2.5,
  ढाई: 2.5,
};

/** Words in front of a number: "saade teen" = 3.5, "sava do" = 2.25, "paune do" = 1.75. */
const MODIFIERS: Record<string, (n: number) => number> = {
  saade: (n) => n + 0.5,
  sade: (n) => n + 0.5,
  saadhe: (n) => n + 0.5,
  sadhe: (n) => n + 0.5,
  साढ़े: (n) => n + 0.5,
  साढे: (n) => n + 0.5,
  sava: (n) => n + 0.25,
  savaa: (n) => n + 0.25,
  sawa: (n) => n + 0.25,
  सवा: (n) => n + 0.25,
  paune: (n) => n - 0.25,
  pone: (n) => n - 0.25,
  पौने: (n) => n - 0.25,
};

const SCALES: Array<{ re: RegExp; mult: number }> = [
  { re: /^(crores?|cr|करोड़|करोड)$/, mult: 1e7 },
  { re: /^(lakhs?|lacs?|lac|lkh|l|लाख)$/, mult: 1e5 },
  { re: /^(millions?|mn)$/, mult: 1e6 },
  { re: /^(thousands?|hazaar|hazar|hajar|hazaar|k|हज़ार|हजार)$/, mult: 1e3 },
];

const RATE_MARKERS =
  // business-words: ok (unit spellings across trades)
  /(^|\s)(rate|rates|per|bhav|bhaav|dar|price)(\s|$)|@|\/\s*(sq\.?\s*ft|sqft|sft|ft|feet|sqm|m2|pcs?|piece|nos?|kg|ton|tonne|mt|unit|slab|box|ltr|litre|meter|metre|mtr)\b|\bper\s+\w+/;
const AMOUNT_MARKERS =
  /(^|\s)(total|amount|amt|bill|kul|value|payment|grand|net|poora|pura|sab)(\s|$)/;

/** Words that may stand next to an amount in an answer and carry no meaning of their own. */
const FILLER = new Set([
  'ji',
  'jee',
  'sir',
  'hai',
  'h',
  'he',
  'tha',
  'thi',
  'ka',
  'ki',
  'ke',
  'me',
  'mein',
  'ok',
  'okay',
  'is',
  'the',
  'was',
  'of',
  'only',
  'bas',
  'rupees',
  'rupaye',
  'rupay',
  'rupee',
  'rs',
  'inr',
  'final',
  'total',
  'amount',
  'amt',
  'rate',
  'per',
  'bhav',
  'bhaav',
  'dar',
  'price',
  'bill',
  'kul',
  'value',
  'payment',
  // business-words: ok-start (unit words across trades)
  'sqft',
  'sft',
  'ft',
  'feet',
  'sq',
  'sqm',
  'pcs',
  'pc',
  'piece',
  'nos',
  'kg',
  'ton',
  'unit',
  'slab',
  // business-words: ok-end
  'grand',
  'net',
  'square',
  'है',
  'जी',
  'रुपये',
  'रेट',
  'कुल',
]);

function normalise(text: string): string {
  let s = (text || '').toLowerCase();
  s = s.replace(/[०-९]/g, (d) => String(DEVANAGARI_DIGITS.indexOf(d)));
  s = s.replace(/₹/g, ' ').replace(/\brs\.?(?=\s|\d|$)/g, ' rs ');
  s = s.replace(/\/-/g, ' ');
  // Symbols stand apart: "@210", "$4.5", "210/sqft" → "@ 210", "$ 4.5", "210 / sqft".
  s = s.replace(/([@$€£/])/g, ' $1 ');
  // Sentence marks after a word or number ("210.", "lakh!").
  s = s
    .replace(/([^\d])[.,!?]+(?=\s|$)/g, '$1')
    .replace(/(\d)[.,!?]+(?=\s|$)/g, '$1');
  // "3.5l", "35k", "1.2cr" → "3.5 l"
  s = s.replace(
    /(\d)(crores?|cr|lakhs?|lacs?|lac|l|k|thousand|mn)\b/g,
    '$1 $2',
  );
  // business-words: ok (unit spellings across trades)
  s = s.replace(/(\d)\s*(sq\.?\s*ft|sqft|sft)\b/g, '$1 sqft');
  return s.replace(/\s+/g, ' ').trim();
}

/** "3,50,000" / "350,000" / "3.5" → number. */
function plainNumber(tok: string): number | null {
  if (!/^\d[\d,]*(\.\d+)?$/.test(tok)) return null;
  const n = Number(tok.replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
}

interface FoundNumber {
  value: number;
  /** Tokens [start, end) the number used, so the caller can see what else was written. */
  start: number;
  end: number;
  scaled: boolean;
}

/** The first number in the tokens, with Indian scale words and spoken fractions. */
function findNumber(tokens: string[]): FoundNumber | null {
  for (let i = 0; i < tokens.length; i++) {
    let j = i;
    let base: number | null = null;
    let modifier: ((n: number) => number) | null = null;
    if (MODIFIERS[tokens[j]] && j + 1 < tokens.length) {
      modifier = MODIFIERS[tokens[j]];
      j++;
    }
    const tok = tokens[j];
    base =
      plainNumber(tok) ??
      FRACTION_WORDS[tok] ??
      (WORD_NUMBERS[tok] !== undefined ? WORD_NUMBERS[tok] : null);
    if (base === null) continue;
    // A spoken word alone ("do") is a number only with a scale after it ("do lakh").
    const spoken = plainNumber(tok) === null;
    if (modifier) base = modifier(base);
    let end = j + 1;
    let scaled = false;
    // "2 lakh 50 hazaar" → 250000
    let total = 0;
    let current = base;
    while (end < tokens.length) {
      const scale = SCALES.find((s) => s.re.test(tokens[end]));
      if (!scale) break;
      total += current * scale.mult;
      scaled = true;
      end++;
      const next = end < tokens.length ? plainNumber(tokens[end]) : null;
      const nextScale =
        end + 1 < tokens.length &&
        SCALES.some((s) => s.re.test(tokens[end + 1]));
      if (next !== null && nextScale) {
        current = next;
        end++;
        continue;
      }
      current = 0;
      break;
    }
    if (spoken && !scaled) continue;
    const value = scaled ? total + current : base;
    if (!(value > 0)) continue;
    return {
      value: Math.round(value * 100) / 100,
      start: i,
      end,
      scaled,
    };
  }
  return null;
}

function currencyOf(raw: string): string | null {
  if (/\$|\busd\b|dollar/i.test(raw)) return 'USD';
  if (/€|\beur\b|euro/i.test(raw)) return 'EUR';
  if (/£|\bgbp\b|pound/i.test(raw)) return 'GBP';
  if (/\baed\b|dirham/i.test(raw)) return 'AED';
  return null;
}

/**
 * The amount in an answer, or null when there is none. `ctx` helps a bare number ("210" or "185000"):
 * with a known quantity, the reading whose per-unit price is closest to `unitPrice` (the product's
 * price) wins; without a price, a number below the quantity-free threshold is a rate.
 */
export function parseAmountAnswer(
  text: string,
  ctx: { quantity?: number | null; unitPrice?: number | null } = {},
): ParsedAmount | null {
  const raw = text || '';
  const s = normalise(raw);
  if (!s) return null;
  const tokens = s.split(' ');
  const found = findNumber(tokens);
  if (!found) return null;
  const currency = currencyOf(raw);
  const rateMarked = RATE_MARKERS.test(s);
  const amountMarked = AMOUNT_MARKERS.test(s);
  let kind: AmountKind;
  let decidedBy: ParsedAmount['decidedBy'] = 'marker';
  if (rateMarked && !amountMarked) kind = 'rate';
  else if (amountMarked && !rateMarked) kind = 'amount';
  else if (found.scaled) kind = 'amount';
  else {
    decidedBy = 'size';
    kind = guessKind(found.value, ctx);
  }
  return { kind, value: found.value, currency, decidedBy };
}

function guessKind(
  n: number,
  ctx: { quantity?: number | null; unitPrice?: number | null },
): AmountKind {
  const q = ctx.quantity && ctx.quantity > 0 ? ctx.quantity : null;
  const p = ctx.unitPrice && ctx.unitPrice > 0 ? ctx.unitPrice : null;
  if (q && p) {
    // Compare both readings with the known unit price (ratio distance, so 2x off = 2x off).
    const asRate = Math.abs(Math.log(n / p));
    const asAmount = Math.abs(Math.log(n / q / p));
    return asRate <= asAmount ? 'rate' : 'amount';
  }
  if (q) return n < q ? 'rate' : n / q >= 1 && n >= 10_000 ? 'amount' : 'rate';
  return n >= 10_000 ? 'amount' : 'rate';
}

/**
 * True when the message is only an amount (with words such as "rate", "total", "ji"): a message the
 * bot may take as the answer even when it does not quote the question. "Kal 2 slab aur bhejo" is not.
 */
export function isAmountOnlyMessage(text: string): boolean {
  const s = normalise(text);
  if (!s || s.length > 60) return false;
  const tokens = s.split(' ');
  const found = findNumber(tokens);
  if (!found) return false;
  const rest = [...tokens.slice(0, found.start), ...tokens.slice(found.end)]
    .map((t) => t.replace(/[^\p{L}\p{N}@/]/gu, ''))
    .filter(Boolean)
    // business-words: ok (unit spellings across trades)
    .filter((t) => !/^\/?(sq\.?ft|sqft|sft|pcs?|kg|ton|unit|slab)$/.test(t))
    .filter((t) => t !== '@' && t !== '/');
  return rest.every((t) => FILLER.has(t));
}
