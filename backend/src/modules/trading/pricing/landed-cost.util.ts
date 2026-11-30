/**
 * Landed cost, customer rate, floor and HSN / GST (spec sections 9–10). Pure: no Nest, no database.
 * Limits computed here (floor, min / target margin) never go into an AI prompt.
 *
 *   landed   = vendor + freight + loading + other            (per unit)
 *   customer = round_up(landed + target margin, ₹roundUpTo)  (₹5 by default)
 *   floor    = landed + min margin
 * Margin per unit is the higher of the per-unit amount and the % of landed in the policy.
 */
import type { TradeProductForm } from '../../../core/database/schema/trading.js';
import type { TradeMarginPolicy } from '../trading.types.js';

export interface LandedCostInput {
  vendorRate: number;
  freight?: number | null;
  loading?: number | null;
  other?: number | null;
}

export interface PriceQuote {
  landed: number;
  minMargin: number;
  targetMargin: number;
  customerRate: number;
  floor: number;
  /** Margin per unit at the customer rate. */
  margin: number;
}

const n = (v: unknown): number => {
  const x = typeof v === 'string' ? Number(v) : v;
  return typeof x === 'number' && Number.isFinite(x) ? x : 0;
};

export const round2 = (v: number): number => Math.round(v * 100) / 100;

export function landedCost(i: LandedCostInput): number {
  return round2(n(i.vendorRate) + n(i.freight) + n(i.loading) + n(i.other));
}

/** Round up to the next multiple of `step` (₹5 by default). 190 stays 190, 190.01 → 195. */
export function roundUpTo(value: number, step = 5): number {
  const s = step > 0 ? step : 1;
  return round2(Math.ceil(round2(value) / s - 1e-9) * s);
}

/** Min and target margin per unit for a landed cost under one policy. */
export function marginsFor(policy: TradeMarginPolicy, landed: number): { minMargin: number; targetMargin: number } {
  const minMargin = round2(Math.max(policy.minMarginPerUnit, (landed * policy.minMarginPct) / 100));
  const targetMargin = round2(Math.max(policy.targetMarginPerUnit, (landed * policy.targetMarginPct) / 100, minMargin));
  return { minMargin, targetMargin };
}

export function priceQuote(input: LandedCostInput & { policy: TradeMarginPolicy; roundUpTo?: number }): PriceQuote {
  const landed = landedCost(input);
  const { minMargin, targetMargin } = marginsFor(input.policy, landed);
  const customerRate = roundUpTo(landed + targetMargin, input.roundUpTo ?? 5);
  return { landed, minMargin, targetMargin, customerRate, floor: round2(landed + minMargin), margin: round2(customerRate - landed) };
}

/** Margin per unit when the customer pays `customerRate`. */
export function marginAt(customerRate: number, landed: number): number {
  return round2(customerRate - landed);
}

// ── HSN / GST by product form ─────────────────────────────────────────────────────────────────

export interface HsnGst {
  hsn: string;
  gstPct: number;
}

/** Stone blocks (rough, HSN 2515) → 5 %; slabs and tiles (worked stone, HSN 6802) → 18 %. */
export const HSN_BY_FORM: Record<Exclude<TradeProductForm, 'other'>, HsnGst> = {
  block: { hsn: '2515', gstPct: 5 },
  slab: { hsn: '6802', gstPct: 18 },
  tile: { hsn: '6802', gstPct: 18 },
};

/** The form from the spec, else guessed from the words ("block", "slab", "tile"); slab when unknown. */
export function productFormOf(form?: TradeProductForm | null, text?: string | null): Exclude<TradeProductForm, 'other'> {
  if (form && form !== 'other') return form;
  const t = String(text ?? '').toLowerCase();
  if (/\bblocks?\b/.test(t)) return 'block';
  if (/\btiles?\b/.test(t)) return 'tile';
  return 'slab';
}

export function hsnGstFor(form?: TradeProductForm | null, text?: string | null): HsnGst {
  return HSN_BY_FORM[productFormOf(form, text)];
}

export function gstAmount(taxable: number, gstPct: number): number {
  return round2((taxable * gstPct) / 100);
}

// ── Freight tiers (MESO "add 500 sqft and freight drops ₹3/sqft") ─────────────────────────────

export interface FreightTier {
  /** From this quantity (inclusive) the per-unit freight is `rate`. */
  minQty: number;
  rate: number;
}

/** Per-unit freight for a quantity; null without tiers. */
export function freightForQty(tiers: FreightTier[] | null | undefined, qty: number): number | null {
  const list = (tiers ?? []).filter((t) => Number.isFinite(t.minQty) && Number.isFinite(t.rate)).sort((a, b) => a.minQty - b.minQty);
  let rate: number | null = null;
  for (const t of list) if (qty >= t.minQty) rate = t.rate;
  return rate ?? (list.length ? list[0].rate : null);
}

/** The next cheaper tier above `qty`, if any. */
export function nextFreightBreak(tiers: FreightTier[] | null | undefined, qty: number): { minQty: number; rate: number; saving: number } | null {
  const now = freightForQty(tiers, qty);
  if (now == null) return null;
  const next = (tiers ?? []).filter((t) => t.minQty > qty && t.rate < now).sort((a, b) => a.minQty - b.minQty)[0];
  return next ? { minQty: next.minQty, rate: next.rate, saving: round2(now - next.rate) } : null;
}
