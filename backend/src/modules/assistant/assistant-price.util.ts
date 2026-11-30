/**
 * price_check (spec §3.4 #3): the configured tier (list price, floors / volume rules, authority,
 * export FOB) and the zero-config observed tier (rates recently quoted to this lead in outbound
 * messages and on sent / accepted proformas for the same product). Pure; the service loads rows.
 */
import { tr } from '../task-engine/i18n/translate.js';
import type { AssistantLanguage, ObservedRate, PricingRow, PricingVerdict } from './assistant.types.js';

export type PriceItemAsk = { productId?: string | null; name?: string | null; qty?: number | null; unit?: string | null };

export type ListedProduct = {
  productId: string;
  name: string;
  unit?: string | null;
  listPrice?: number | null;
  currency?: string | null;
  /** FOB export price when export pricing is on and the lead is abroad. */
  exportFob?: number | null;
};

export type PricingRuleRow = {
  productId?: string | null;
  ruleType: string;
  minimumPrice?: number | string | null;
  discountPercentage?: number | string | null;
  condition?: Record<string, unknown> | null;
};

export type Authority = {
  maxDiscountPercent?: number | null;
  autoApprovalDiscountPercent?: number | null;
  approvalRequiredAmount?: number | null;
} | null;

export type OutboundRateMessage = { text: string; at: string };

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number.parseFloat(String(v).replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
};

const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Same product by id, else by name words (one name contains the other). */
export function sameProduct(a: { productId?: string | null; name?: string | null }, b: { productId?: string | null; name?: string | null }): boolean {
  if (a.productId && b.productId) return a.productId === b.productId;
  const an = norm(a.name || '');
  const bn = norm(b.name || '');
  if (!an || !bn) return false;
  return an === bn || an.includes(bn) || bn.includes(an);
}

/**
 * Rates inside an outbound message: "₹120/sqft", "Rs. 1,250 per sq ft", "rate 95 sqft".
 * Returns the numbers with an optional unit; prices under 5 or over 10 lakh are noise.
 */
const RATE_RE =
  /(?:₹|rs\.?|inr|rate|price|bhav|रेट|भाव|दाम|कीमत)\s*:?\s*([\d][\d,]*(?:\.\d+)?)\s*(?:\/|per|\s)?\s*(sq\.?\s?ft|sqft|sq\.?\s?m|sqm|piece|pc|pcs|ft|feet|box)?/giu;

export function ratesInText(text: string): Array<{ rate: number; unit: string | null }> {
  const out: Array<{ rate: number; unit: string | null }> = [];
  for (const m of text.matchAll(RATE_RE)) {
    const rate = num(m[1]);
    if (rate === null || rate < 5 || rate > 1_000_000) continue;
    const u = (m[2] || '').toLowerCase().replace(/[.\s]/g, '');
    const unit = !u ? null : u.startsWith('sqf') || u === 'ft' || u === 'feet' ? 'sqft' : u.startsWith('sqm') ? 'sqm' : u.startsWith('p') ? 'piece' : u;
    out.push({ rate, unit });
  }
  return out;
}

const iso = (v: string | Date) => (v instanceof Date ? v.toISOString() : new Date(v).toISOString());

/** Observed tier from the member's / bot's outbound messages to this lead (one group per unit). */
export function observedFromMessages(messages: OutboundRateMessage[], name: string): ObservedRate[] {
  const groups = new Map<string, { min: number; max: number; count: number; lastAt: string }>();
  for (const m of messages) {
    for (const r of ratesInText(m.text || '')) {
      const key = r.unit || '';
      const g = groups.get(key);
      const at = iso(m.at);
      if (!g) groups.set(key, { min: r.rate, max: r.rate, count: 1, lastAt: at });
      else {
        g.min = Math.min(g.min, r.rate);
        g.max = Math.max(g.max, r.rate);
        g.count++;
        if (at > g.lastAt) g.lastAt = at;
      }
    }
  }
  return [...groups.entries()].map(([unit, g]) => ({ name, unit: unit || null, source: 'message' as const, ...g }));
}

export type ProformaLine = {
  productId?: string | null;
  name: string;
  unit?: string | null;
  rate: number;
  at: string;
  status: string;
};

const QUOTED_STATUSES = new Set(['sent', 'viewed', 'accepted', 'approved', 'paid', 'partially_paid', 'generated']);

/** Observed tier from proforma line items (sent / accepted, last 60 days) for the same product. */
export function observedFromProformas(lines: ProformaLine[], item: PriceItemAsk, now = new Date()): ObservedRate | null {
  const cutoff = now.getTime() - 60 * 24 * 3600_000;
  const hits = lines.filter(
    (l) => QUOTED_STATUSES.has(String(l.status || '').toLowerCase()) && new Date(l.at).getTime() >= cutoff && l.rate > 0 && sameProduct(l, item),
  );
  if (!hits.length) return null;
  const rates = hits.map((h) => h.rate);
  return {
    productId: item.productId ?? hits[0].productId ?? null,
    name: item.name || hits[0].name,
    unit: hits[0].unit ?? item.unit ?? null,
    min: Math.min(...rates),
    max: Math.max(...rates),
    count: hits.length,
    lastAt: hits.map((h) => iso(h.at)).sort().at(-1)!,
    source: 'proforma',
  };
}

/** Floor / volume rule for a product + qty from the configured pricing rules. */
export function configuredFor(rules: PricingRuleRow[], productId: string | null | undefined, qty: number | null | undefined) {
  const mine = rules.filter((r) => !r.productId || (productId && r.productId === productId));
  let floorPrice: number | null = null;
  let volumeDiscountPct: number | null = null;
  const names: string[] = [];
  for (const r of mine) {
    if (r.ruleType === 'minimum_price_floor') {
      const f = num(r.minimumPrice);
      if (f !== null) {
        floorPrice = floorPrice === null ? f : Math.max(floorPrice, f);
        names.push('floor');
      }
    } else if (r.ruleType === 'volume_discount') {
      const minQty = num((r.condition as Record<string, unknown> | null)?.minQuantity ?? (r.condition as Record<string, unknown> | null)?.min_qty);
      const pct = num(r.discountPercentage);
      if (pct !== null && (minQty === null || (qty !== null && qty !== undefined && qty >= minQty))) {
        volumeDiscountPct = Math.max(volumeDiscountPct ?? 0, pct);
        names.push(`volume ${pct}%`);
      }
    }
  }
  return { floorPrice, volumeDiscountPct, rule: names.length ? names.join(', ') : null };
}

export type PriceCheckInput = {
  items: PriceItemAsk[];
  listed: ListedProduct[];
  rules: PricingRuleRow[];
  authority: Authority;
  /** Observed tier per item, same order as `items` (merged from messages + proformas). */
  observed: Array<ObservedRate | null>;
  askedPrice?: number | null;
  discountPercent?: number | null;
  currency?: string | null;
};

export type PriceCheckResult = {
  rows: PricingRow[];
  authority: Authority;
  configured: boolean;
  verdict: PricingVerdict;
  authorityNote: string | null;
  note: string | null;
};

/**
 * Verdict matrix: `below_floor` only with a configured floor; `needs_approval` when the asked price
 * is below the observed range or a configured floor, or the discount is above authority;
 * `no_data` when neither tier has anything; `configured` and the authority note are hints.
 */
export function priceCheck(input: PriceCheckInput, lang: AssistantLanguage = 'english'): PriceCheckResult {
  const currency = input.currency || input.listed[0]?.currency || 'INR';
  const rows: PricingRow[] = input.items.map((item, i) => {
    const listed = input.listed.find((p) => sameProduct(p, item));
    const cfg = configuredFor(input.rules, listed?.productId ?? item.productId, item.qty);
    const obs = input.observed[i] ?? null;
    return {
      productId: listed?.productId ?? item.productId ?? '',
      name: listed?.name ?? item.name ?? '',
      unit: item.unit ?? listed?.unit ?? obs?.unit ?? null,
      listPrice: listed?.listPrice ?? null,
      floorPrice: cfg.floorPrice,
      volumeDiscountPct: cfg.volumeDiscountPct,
      allowedDiscountPct: input.authority?.maxDiscountPercent ?? null,
      exportFob: listed?.exportFob ?? null,
      currency: listed?.currency ?? currency,
      rule: cfg.rule,
      observed: obs ? { min: obs.min, max: obs.max, count: obs.count, lastAt: obs.lastAt, source: obs.source } : null,
    };
  });
  const configured = rows.some((r) => r.listPrice !== null || r.floorPrice !== null || r.volumeDiscountPct !== null) || !!input.authority;
  const anyObserved = rows.some((r) => r.observed);
  const asked = input.askedPrice ?? null;
  const discount = input.discountPercent ?? null;
  const maxDiscount = input.authority?.maxDiscountPercent ?? null;

  let verdict: PricingVerdict = 'ok';
  if (!configured && !anyObserved) verdict = 'no_data';
  else {
    const belowFloor = asked !== null && rows.some((r) => r.floorPrice !== null && asked < r.floorPrice!);
    const belowObserved = asked !== null && rows.some((r) => r.observed && asked < r.observed.min);
    const overAuthority = discount !== null && maxDiscount !== null && discount > maxDiscount;
    const impliedOver =
      asked !== null && maxDiscount !== null && rows.some((r) => r.listPrice && asked < r.listPrice * (1 - maxDiscount / 100));
    if (belowFloor) verdict = 'below_floor';
    else if (belowObserved || overAuthority || impliedOver) verdict = 'needs_approval';
    else if (asked === null && discount === null && !rows.some((r) => r.listPrice !== null || r.observed)) verdict = 'no_data';
  }
  const authorityNote = rows.some((r) => r.floorPrice !== null) || maxDiscount !== null ? null : tr(lang, 'assistant.price.authorityNote');
  const note = verdict === 'no_data' ? tr(lang, 'assistant.price.noData') : null;
  return { rows, authority: input.authority ?? null, configured, verdict, authorityNote, note };
}

/** "Recently quoted ₹110–120 /sqft (3 quotes, last 12 Oct)" for the card and the model. */
export function observedLine(o: ObservedRate, lang: AssistantLanguage, currency = '₹'): string {
  const date = new Date(o.lastAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
  return tr(lang, 'assistant.price.recentlyQuoted', {
    currency,
    min: String(Math.round(o.min)),
    max: String(Math.round(o.max)),
    unit: o.unit || 'unit',
    n: String(o.count),
    date,
  });
}

/** Merge message + proforma observations for one item: both sources, proforma first. */
export function mergeObserved(a: ObservedRate | null, b: ObservedRate | null): ObservedRate | null {
  if (!a) return b;
  if (!b) return a;
  return {
    productId: a.productId ?? b.productId ?? null,
    name: a.name || b.name,
    unit: a.unit ?? b.unit ?? null,
    min: Math.min(a.min, b.min),
    max: Math.max(a.max, b.max),
    count: a.count + b.count,
    lastAt: a.lastAt > b.lastAt ? a.lastAt : b.lastAt,
    source: a.source === 'proforma' || b.source === 'proforma' ? 'proforma' : 'message',
  };
}
