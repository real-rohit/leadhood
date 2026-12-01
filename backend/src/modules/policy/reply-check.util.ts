/**
 * Pure checks of a drafted reply against the policy store (chat brain v3 P3). Reuses the money parsing of
 * ai/utils/sales-guards.util.ts; unlike the old price-floor guard it exempts nothing the customer typed
 * ("150 mein milega?" → "haan 150 de denge" is exactly the leak to stop) and compares with the lowest
 * allowed price (floor and list × (1 − limit)), not the base price.
 */
import {
  findPriceFloorBreaches,
  productShortName,
  rupeeFiguresIn,
} from '../ai/utils/sales-guards.util.js';

export interface ReplyCheckProduct {
  name: string;
  listPrice: number;
  /** max(floor, list × (1 − limit)) for this product and customer. */
  lowestAllowed: number;
  limitPercent: number;
}

export type PolicyCheck =
  | 'price_below_allowed'
  | 'discount_over_limit'
  | 'promise_not_allowed'
  | 'data_not_shared';

export interface PolicyHit {
  check: PolicyCheck;
  /** The offending text (for the rewrite and removeFlaggedSentences). */
  evidence: string;
  product?: string;
  quoted?: number;
  lowestAllowed?: number;
  percent?: number;
  limitPercent?: number;
  /** What the rewrite should do instead. */
  fix: string;
}

export interface ReplyCheckInput {
  reply: string;
  products: ReplyCheckProduct[];
  /** The business-wide discount limit (used for a % figure not tied to one product). */
  limitPercent: number;
  promisesNotAllowed?: string[];
  dataNotShared?: string[];
}

const DISCOUNT_PCT_RE =
  /(\d+(?:\.\d+)?)\s*%\s*(?:ka\s+|ki\s+|of\s+|extra\s+|tak\s+|ka\s+extra\s+)?(?:discount|chhoot|chhut|off|kam|less|छूट|डिस्काउंट)|(?:discount|chhoot|chhut|छूट|डिस्काउंट)\s*(?:of\s+|upto\s+|up\s+to\s+|tak\s+)?(\d+(?:\.\d+)?)\s*%/gi;

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();

/** A figure counts as a price for the only product in play when it is at least half its list price. */
const SINGLE_PRODUCT_MIN_SHARE = 0.5;

function phraseHits(
  reply: string,
  items: string[] | undefined,
  check: PolicyCheck,
): PolicyHit[] {
  if (!items?.length) return [];
  const low = norm(reply);
  const out: PolicyHit[] = [];
  for (const item of items) {
    const n = norm(item);
    if (n.length < 3) continue;
    const re = new RegExp(
      `(^|[^\\p{L}\\p{N}])${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}\\p{N}])`,
      'u',
    );
    if (!re.test(low)) continue;
    out.push({
      check,
      evidence: item,
      fix:
        check === 'promise_not_allowed'
          ? `Remove "${item}". The business does not allow this promise.`
          : `Remove "${item}". This may not be shared with the customer.`,
    });
  }
  return out;
}

export function checkReplyAgainstPolicy(i: ReplyCheckInput): PolicyHit[] {
  const reply = String(i.reply || '');
  if (!reply.trim()) return [];
  const hits: PolicyHit[] = [];
  const products = i.products.filter((p) => p.name && p.listPrice > 0);

  // 1. Product name followed by a figure below its lowest allowed price.
  const seen = new Set<string>();
  const breaches = findPriceFloorBreaches(
    reply,
    products.map((p) => ({ name: p.name, basePrice: p.lowestAllowed })),
  );
  for (const b of breaches) {
    const p = products.find((x) => productShortName(x.name) === b.product);
    seen.add(`${b.product}:${b.quoted}`);
    hits.push({
      check: 'price_below_allowed',
      evidence: b.phrase,
      product: b.product,
      quoted: b.quoted,
      lowestAllowed: b.floor,
      limitPercent: p?.limitPercent,
      fix: `Do not quote ${b.quoted} for ${b.product}: the lowest allowed is ${b.floor}. Use the offer the system gives, or say the team will check (and hand over).`,
    });
  }

  // 2. Only one product in play: any rupee figure near its price level counts, even without the name.
  if (products.length === 1) {
    const p = products[0];
    const key = productShortName(p.name);
    for (const m of rupeeFiguresIn(reply)) {
      if (
        m.value >= p.lowestAllowed ||
        m.value < p.listPrice * SINGLE_PRODUCT_MIN_SHARE
      )
        continue;
      if (seen.has(`${key}:${m.value}`)) continue;
      seen.add(`${key}:${m.value}`);
      hits.push({
        check: 'price_below_allowed',
        evidence: m.text,
        product: key,
        quoted: m.value,
        lowestAllowed: p.lowestAllowed,
        limitPercent: p.limitPercent,
        fix: `Do not quote ${m.value}: the lowest allowed for ${key} is ${p.lowestAllowed}. Use the offer the system gives, or say the team will check (and hand over).`,
      });
    }
  }

  // 3. "12% discount" above the limit: the products' own limits (product > category > customer type >
  // business). With several products in play the % could be about any of them, so the smallest wins.
  const limit = products.length
    ? Math.min(...products.map((p) => p.limitPercent))
    : i.limitPercent;
  for (const m of reply.matchAll(DISCOUNT_PCT_RE)) {
    const v = Number(m[1] ?? m[2]);
    if (!Number.isFinite(v) || v <= limit + 1e-9) continue;
    hits.push({
      check: 'discount_over_limit',
      evidence: m[0],
      percent: v,
      limitPercent: limit,
      fix: `Do not offer ${v}% off: the most allowed is ${limit}%. Use the offer the system gives, or say the team will check (and hand over).`,
    });
  }

  // 4. Promises the business does not allow, data it does not share.
  hits.push(...phraseHits(reply, i.promisesNotAllowed, 'promise_not_allowed'));
  hits.push(...phraseHits(reply, i.dataNotShared, 'data_not_shared'));
  return hits;
}
