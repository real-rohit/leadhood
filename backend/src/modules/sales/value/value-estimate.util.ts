/**
 * Sale value arithmetic and estimate rules (package S3). Pure: the service loads prices, this decides.
 *
 * - Two of quantity / rate / amount give the third (amount = quantity × rate).
 * - An estimate = quantity × the price at the sale date, for every item of the sale. Never an
 *   estimate when the quantity is unknown, the price is 0 (price on request), no price is found, the
 *   units differ, or the items are in different currencies: the sale stays `missing` with the reason.
 * - Totals keep currencies apart; a reporting currency converts at the owner's rates only.
 */
import type { SaleItem } from '../../../core/database/schema/sales.js';

const r2 = (n: number) => Math.round(n * 100) / 100;
const pos = (v: unknown): number | null => {
  const n =
    typeof v === 'number'
      ? v
      : v === null || v === undefined || v === ''
        ? NaN
        : Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
};

// ───────────────────────────── Units ─────────────────────────────

// business-words: ok-start (unit spellings across trades)
const UNIT_ALIASES: Array<[RegExp, string]> = [
  [/^(sq\.?\s*ft\.?|sqft|sft|square\s*f(ee|oo)t|sq\s*feet|ft2|ft²)$/, 'sqft'],
  [/^(sq\.?\s*m\.?|sqm|m2|m²|square\s*met(er|re)s?)$/, 'sqm'],
  [/^(pcs?\.?|pieces?|nos?\.?|numbers?|units?|ea|each)$/, 'pcs'],
  [/^(kgs?|kilo(gram)?s?)$/, 'kg'],
  [/^(tons?|tonnes?|mt|metric\s*tons?)$/, 'ton'],
  [/^(slabs?)$/, 'slab'],
  [/^(boxe?s?)$/, 'box'],
  [/^(lt?rs?|lit(er|re)s?)$/, 'ltr'],
  [/^(met(er|re)s?|mtrs?|rmt|running\s*met(er|re)s?)$/, 'meter'],
];
// business-words: ok-end

/** One spelling per unit ("Sq Ft", "sft" → "sqft"); unknown units are kept lower-cased. */
export function normalizeUnit(u: unknown): string | null {
  if (typeof u !== 'string') return null;
  const s = u.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!s) return null;
  for (const [re, name] of UNIT_ALIASES) if (re.test(s)) return name;
  return s;
}

// ───────────────────────────── Two of three ─────────────────────────────

/**
 * Fill the third of quantity / rate / amount when two are known. A given amount is never replaced;
 * a rate worked out from amount / quantity is rounded to 2 decimals.
 */
export function completeItem(item: SaleItem): SaleItem {
  const q = pos(item.quantity);
  const rate = pos(item.rate);
  const amount = pos(item.amount);
  const out: SaleItem = { ...item };
  if (amount === null && q !== null && rate !== null) out.amount = r2(q * rate);
  else if (rate === null && q !== null && amount !== null)
    out.rate = r2(amount / q);
  else if (q === null && rate !== null && amount !== null)
    out.quantity = r2(amount / rate);
  return out;
}

// ───────────────────────────── Prices ─────────────────────────────

export interface PriceChange {
  /** When the price changed (ISO). */
  at: string;
  from: number | null;
  to: number | null;
}

/**
 * The price on a date, from today's price and the history of changes: the "from" of the first change
 * made after that day, else today's price.
 */
export function priceAtDate(
  current: number,
  changes: PriceChange[],
  saleDate: string,
): number {
  const dayEnd = Date.parse(`${saleDate}T23:59:59.999+05:30`);
  if (Number.isNaN(dayEnd)) return current;
  const later = changes
    .filter((c) => Date.parse(c.at) > dayEnd && c.from !== null)
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  return later.length ? Number(later[0].from) : current;
}

/** Where a price came from. */
export interface PriceFound {
  source: 'proforma' | 'product';
  /** Price per unit; 0 = price on request. */
  rate: number;
  currency: string;
  unit: string | null;
  productName?: string | null;
  proformaNumber?: string | null;
  /** Date of the proforma, or the sale date for a product price. */
  priceDate?: string | null;
}

export type MissingReason =
  | 'no_items'
  | 'no_quantity'
  | 'no_price'
  | 'price_on_request'
  | 'unit_mismatch'
  | 'unit_unknown'
  | 'mixed_currency';

/** One line of an estimate, for the "basis in plain words". */
export interface EstimateLine {
  name: string | null;
  quantity: number;
  unit: string | null;
  rate: number;
  amount: number;
  currency: string;
  source: 'proforma' | 'product';
  productName: string | null;
  proformaNumber: string | null;
  priceDate: string | null;
}

export type EstimateOutcome =
  | {
      standing: 'estimated';
      value: number;
      currency: string;
      lines: EstimateLine[];
      basis: string;
    }
  | { standing: 'missing'; reason: MissingReason; itemIndex: number | null };

/**
 * The estimate of a sale from its items and the price found for each (same order; null = none).
 * Every item must be priced: a sale half estimated would look complete and is not.
 */
export function estimateSale(
  items: SaleItem[],
  prices: Array<PriceFound | null>,
): EstimateOutcome {
  if (!items.length)
    return { standing: 'missing', reason: 'no_items', itemIndex: null };
  const lines: EstimateLine[] = [];
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const q = pos(it.quantity);
    if (q === null)
      return { standing: 'missing', reason: 'no_quantity', itemIndex: i };
    const p = prices[i];
    if (!p) return { standing: 'missing', reason: 'no_price', itemIndex: i };
    if (!(p.rate > 0))
      return { standing: 'missing', reason: 'price_on_request', itemIndex: i };
    const iu = normalizeUnit(it.unit);
    const pu = normalizeUnit(p.unit);
    if (iu && pu && iu !== pu)
      return { standing: 'missing', reason: 'unit_mismatch', itemIndex: i };
    // A quantity without its unit is only trusted for products sold per piece ("1" of a lot
    // priced per sqft is not 1 sqft).
    if (!iu && pu !== 'pcs')
      return { standing: 'missing', reason: 'unit_unknown', itemIndex: i };
    lines.push({
      name: it.name ?? it.lotRef ?? null,
      quantity: q,
      unit: iu ?? pu,
      rate: p.rate,
      amount: r2(q * p.rate),
      currency: p.currency,
      source: p.source,
      productName: p.productName ?? null,
      proformaNumber: p.proformaNumber ?? null,
      priceDate: p.priceDate ?? null,
    });
  }
  const currencies = new Set(lines.map((l) => l.currency));
  if (currencies.size > 1)
    return { standing: 'missing', reason: 'mixed_currency', itemIndex: null };
  const value = r2(lines.reduce((a, l) => a + l.amount, 0));
  const currency = lines[0].currency;
  return {
    standing: 'estimated',
    value,
    currency,
    lines,
    basis: basisText(lines),
  };
}

/** "Estimated: 875 sqft × INR 219 (price of Cappuccino White on 2026-11-20)". English, for MCP and logs. */
export function basisText(lines: EstimateLine[]): string {
  const parts = lines.map((l) => {
    const unit = l.unit ? ` ${l.unit}` : '';
    const where =
      l.source === 'proforma'
        ? `rate on proforma ${l.proformaNumber ?? ''}${l.priceDate ? ` of ${l.priceDate}` : ''}`
            .replace(/\s+/g, ' ')
            .trim()
        : `price of ${l.productName ?? 'the product'}${l.priceDate ? ` on ${l.priceDate}` : ''}`;
    return `${l.quantity}${unit} × ${l.currency} ${l.rate} (${where})`;
  });
  return `Estimated: ${parts.join(' + ')}`;
}

// ───────────────────────────── Currencies ─────────────────────────────

export interface CurrencyAmount {
  currency: string;
  value: number;
  sales: number;
}

/** Sum per currency (never across): rows of (currency, value, count). Biggest first. */
export function sumByCurrency(
  rows: Array<{
    currency: string | null;
    value: number | null;
    sales?: number;
  }>,
  fallbackCurrency = 'INR',
): CurrencyAmount[] {
  const m = new Map<string, CurrencyAmount>();
  for (const r of rows) {
    const c = (r.currency || fallbackCurrency).toUpperCase();
    const cur = m.get(c) ?? { currency: c, value: 0, sales: 0 };
    cur.value = r2(cur.value + (Number(r.value) || 0));
    cur.sales += r.sales ?? 1;
    m.set(c, cur);
  }
  return [...m.values()].sort((a, b) => b.value - a.value);
}

export interface Converted {
  /** Total in the reporting currency of the parts that could be converted. */
  value: number;
  currency: string;
  /** Currencies with no rate set: shown apart, never guessed. */
  unconverted: CurrencyAmount[];
}

/**
 * Totals in one reporting currency at the owner's rates (`rates[X]` = how much 1 X is in the
 * reporting currency). Null when no reporting currency is set.
 */
export function convertTotals(
  parts: CurrencyAmount[],
  reportingCurrency: string | null,
  rates: Record<string, number>,
): Converted | null {
  if (!reportingCurrency) return null;
  let value = 0;
  const unconverted: CurrencyAmount[] = [];
  for (const p of parts) {
    if (p.currency === reportingCurrency) value += p.value;
    else if (pos(rates[p.currency]) !== null)
      value += p.value * rates[p.currency];
    else unconverted.push(p);
  }
  return { value: r2(value), currency: reportingCurrency, unconverted };
}
