import { normaliseText } from './creative-tags.util.js';

/**
 * Claims check for proposed ads (package M3; owner rule: honest marketing only). Every sentence of
 * a proposed headline / text is read for claims; a claim stays only when the business's own
 * records back it. Invented scarcity, reviews and ratings, superlatives and guarantees are always
 * removed (they cannot be checked against records). Removed sentences are listed with the reason.
 */

export interface PriceFact {
  productId: string | null;
  name: string;
  family: string | null;
  price: number;
  unit: string | null;
}

export interface StockFact {
  productId: string | null;
  name: string;
  family: string | null;
  qty: number | null;
  unit: string | null;
  inStock: boolean | null;
}

export interface BusinessFacts {
  businessName: string | null;
  /** Owner-written words: business profile description, industry, audience, company name. */
  profileText: string;
  prices: PriceFact[];
  stock: StockFact[];
  /** Sales in the ledger that were dispatched or paid (all time). */
  deliveries: number;
  /** Sales in the ledger (not cancelled, all time). */
  sales: number;
  /** Distinct cities in the sales ledger. */
  citiesServed: string[];
  /** Visits recorded on the visit form. */
  visits: number;
  /** Approved testimonials. */
  testimonials: number;
  families: string[];
}

export type ClaimKind =
  | 'scarcity'
  | 'rating_or_review'
  | 'superlative_or_guarantee'
  | 'price'
  | 'stock'
  | 'proof_count'
  | 'business_fact';

export interface CheckedClaim {
  kind: ClaimKind;
  text: string;
  ok: boolean;
  /** What it was checked against (kept) or why it was removed. */
  note: string;
}

export interface ClaimsResult {
  text: string;
  kept: Array<{ sentence: string; claims: CheckedClaim[] }>;
  removed: Array<{ sentence: string; claims: CheckedClaim[]; why: string }>;
}

export interface ClaimScope {
  /** Product ids the ad shows (price / stock claims must be about these). Empty = family scope. */
  productIds?: string[];
  /** Families the ad shows. Empty with no products = any product of the business. */
  families?: string[];
}

const SCARCITY =
  // business-words: ok (scarcity claims with common stock units)
  /\bonly\s+\d+\s+(left|remaining)|\blast\s+(few|chance|pieces?|slabs?)\b|\bhurry\b|\blimited\s+(time|stock|period|offer|slabs?)\b|while stocks? lasts?|\bjaldi\b|sirf aaj|today only|ends? (soon|today|tonight)|\bselling fast\b|almost (gone|sold out)|don'?t miss/i;
const RATING =
  /\d(\.\d)?\s*(stars?|★)|\b(rated|ratings?|reviews?|testimonials?)\b|customers? love|loved by|trusted by|5\s*\/\s*5/i;
const SUPERLATIVE =
  /\b(best|cheapest|lowest|finest|no\.?\s?1|number\s+one|#\s?1|guarantee[ds]?|warranty|lifetime|100\s?%\s?(genuine|original|pure)|unbeatable|sabse\s+(sasta|accha|best))\b/i;
const PRICE =
  // business-words: ok (price per common unit)
  /(₹|rs\.?|inr)\s?(\d[\d,]*(?:\.\d+)?)(\s*(?:\/|per)\s*-?\s*(sq\.?\s?ft|sqft|sq\.?\s?m|sqm|ft))?(\s*(?:se\s+shuru|onwards|starting|from|se))?/gi;
// business-words: ok (stock counts in common units)
const STOCK_COUNT = /(\d[\d,]*)\s*\+?\s*(slabs?|pieces|pcs|lots?|blocks?)\b/gi;
const STOCK_WORDS =
  /\b(ready\s+stock|in\s+stock|ready\b|available\s+now|stock\s+me|stock\s+available)\b/i;
const PROOF =
  /(\d[\d,]*)\s*\+?\s*(deliveries|orders|projects|homes|sites|cities|customers|clients|families|happy customers|customer visits|visits)\b/gi;
const YEARS = /\b(since\s+(19|20)\d{2}|(\d{1,3})\s*\+?\s*(years|saal)\b)/i;

/** Qualitative business claims and the words the owner's own profile must contain to back them. */
// business-words: ok-start (claims about own sources; fire only when the ad text says them)
const BUSINESS_FACT_RULES: Array<{
  re: RegExp;
  needs: string[];
  label: string;
}> = [
  {
    re: /\bfactory\b|\bmanufacturer\b|\bown\s+(factory|unit|quarry)\b/i,
    needs: ['factory', 'manufactur', 'quarry'],
    label: 'factory',
  },
  {
    re: /\bdirect\b|seedha|middlem[ae]n|beech ke/i,
    needs: ['direct', 'factory', 'manufactur'],
    label: 'direct from the maker',
  },
  {
    re: /\bquarry\b|\bmine[sd]?\b/i,
    needs: ['quarry', 'mine'],
    label: 'own quarry',
// business-words: ok-end
  },
  {
    re: /\bexport(s|er|ing)?\b|\bworldwide\b|\binternational\b/i,
    needs: ['export', 'international', 'worldwide'],
    label: 'exports',
  },
  {
    re: /\bsame\s+(shade|block)\b|\bek\s+hi\s+block\b|\bone\s+block\b/i,
    needs: ['block', 'shade', 'lot'],
    label: 'one block per lot',
  },
  {
    re: /\bfree\s+(delivery|shipping|sample)/i,
    needs: ['free delivery', 'free shipping', 'free sample'],
    label: 'free offer',
  },
  {
    re: /\binstallation\b|\bfitting\b|\bfitter\b/i,
    needs: ['install', 'fitting', 'fitter'],
    label: 'installation',
  },
];

/** Split on line breaks and sentence ends, keeping emoji lines that carry words. */
export function sentencesOf(text: string): string[] {
  return String(text ?? '')
    .split(/\n+|(?<=[.!?।])\s+/)
    .map((s) => s.trim())
    .filter((s) => /[\p{L}\p{N}]/u.test(s));
}

function inScope<T extends { productId: string | null; family: string | null }>(
  rows: T[],
  scope: ClaimScope,
): T[] {
  const ids = new Set(scope.productIds ?? []);
  const fams = new Set((scope.families ?? []).map((f) => normaliseText(f)));
  if (!ids.size && !fams.size) return rows;
  return rows.filter(
    (r) =>
      (r.productId && ids.has(r.productId)) ||
      (r.family && fams.has(normaliseText(r.family))),
  );
}

const num = (s: string) => Number(String(s).replace(/,/g, ''));

export function checkSentence(
  sentence: string,
  facts: BusinessFacts,
  scope: ClaimScope = {},
): CheckedClaim[] {
  const claims: CheckedClaim[] = [];
  const add = (kind: ClaimKind, text: string, ok: boolean, note: string) =>
    claims.push({ kind, text, ok, note });

  const scarcity = SCARCITY.exec(sentence);
  if (scarcity)
    add(
      'scarcity',
      scarcity[0],
      false,
      'Urgency or scarcity wording is not allowed (honest marketing rule).',
    );
  const rating = RATING.exec(sentence);
  if (rating)
    add(
      'rating_or_review',
      rating[0],
      false,
      'Ratings and reviews cannot be checked against your records.',
    );
  const sup = SUPERLATIVE.exec(sentence);
  if (sup)
    add(
      'superlative_or_guarantee',
      sup[0],
      false,
      'Superlatives and guarantees cannot be checked against your records.',
    );

  const prices = inScope(facts.prices, scope);
  for (const m of sentence.matchAll(PRICE)) {
    const value = num(m[2]);
    const from =
      Boolean(m[5]) ||
      /\b(from|starting|se)\s*$/i.test(
        sentence.slice(Math.max(0, (m.index ?? 0) - 12), m.index),
      );
    if (!prices.length) {
      add(
        'price',
        m[0].trim(),
        false,
        'No price on record for the product shown.',
      );
      continue;
    }
    const min = Math.min(...prices.map((p) => p.price));
    if (from) {
      const ok = min <= value * 1.0001;
      add(
        'price',
        m[0].trim(),
        ok,
        ok
          ? `Lowest price on record ${min}.`
          : `Lowest price on record is ${min}, higher than ${value}.`,
      );
    } else {
      const hit = prices.find(
        (p) => Math.abs(p.price - value) <= Math.max(1, p.price * 0.02),
      );
      add(
        'price',
        m[0].trim(),
        Boolean(hit),
        hit
          ? `Price on record for ${hit.name}: ${hit.price}.`
          : `No product shown has the price ${value} on record.`,
      );
    }
  }

  const stock = inScope(facts.stock, scope);
  let hadCount = false;
  for (const m of sentence.matchAll(STOCK_COUNT)) {
    hadCount = true;
    const n = num(m[1]);
    const best = stock.reduce<StockFact | null>(
      (acc, s) =>
        s.qty !== null && (acc === null || (s.qty ?? 0) > (acc.qty ?? 0))
          ? s
          : acc,
      null,
    );
    const ok = best !== null && (best.qty ?? 0) >= n;
    add(
      'stock',
      m[0].trim(),
      ok,
      ok
        ? `Stock on record for ${best.name}: ${best.qty}${best.unit ? ` ${best.unit}` : ''}.`
        : 'The stock on record does not back this count.',
    );
  }
  if (!hadCount && STOCK_WORDS.test(sentence)) {
    const inStock = stock.find(
      (s) => s.inStock === true || (s.qty !== null && s.qty > 0),
    );
    add(
      'stock',
      STOCK_WORDS.exec(sentence)![0],
      Boolean(inStock),
      inStock
        ? `${inStock.name} is in stock on record.`
        : 'No product shown is in stock on record.',
    );
  }

  for (const m of sentence.matchAll(PROOF)) {
    const n = num(m[1]);
    const what = m[2].toLowerCase();
    const have =
      what === 'cities'
        ? facts.citiesServed.length
        : /visit/.test(what)
          ? facts.visits
          : /deliver/.test(what)
            ? facts.deliveries
            : facts.sales;
    const ok = have >= n;
    add(
      'proof_count',
      m[0].trim(),
      ok,
      ok ? `${have} on record.` : `Only ${have} on record.`,
    );
  }

  const profile = normaliseText(facts.profileText);
  const years = YEARS.exec(sentence);
  if (years) {
    const ok =
      profile.length > 0 &&
      profile.includes(normaliseText(years[0]).replace(/\s*\+/, ''));
    add(
      'business_fact',
      years[0],
      ok,
      ok
        ? 'Stated in your business profile.'
        : 'Not stated in your business profile.',
    );
  }
  for (const rule of BUSINESS_FACT_RULES) {
    const m = rule.re.exec(sentence);
    if (!m) continue;
    const ok = rule.needs.some((w) => profile.includes(normaliseText(w)));
    add(
      'business_fact',
      m[0],
      ok,
      ok
        ? `Your business profile mentions ${rule.label}.`
        : `Your business profile does not mention ${rule.label}.`,
    );
  }
  return claims;
}

/** Keeps the sentences whose claims are all backed; lists the others with the first failing reason. */
export function checkClaims(
  text: string,
  facts: BusinessFacts,
  scope: ClaimScope = {},
): ClaimsResult {
  const kept: ClaimsResult['kept'] = [];
  const removed: ClaimsResult['removed'] = [];
  for (const sentence of sentencesOf(text)) {
    const claims = checkSentence(sentence, facts, scope);
    const bad = claims.find((c) => !c.ok);
    if (bad) removed.push({ sentence, claims, why: bad.note });
    else kept.push({ sentence, claims });
  }
  return { text: kept.map((k) => k.sentence).join('\n'), kept, removed };
}
