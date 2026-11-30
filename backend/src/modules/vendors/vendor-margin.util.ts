/**
 * Margin rules for publishing a vendor's product to our catalog (pure, no I/O).
 * Selling price = vendor rate × (1 + margin% / 100) + fixed margin, rounded to 2 decimals.
 * Margin source order: the offering's own margin (set when it was published before or sent for this
 * item) → the margin sent with the request → the org default (organizations.settings.vendorSuite).
 */
export interface Margin {
  pct: number;
  fixed: number;
}
export type MarginSource = 'item' | 'request' | 'org_default' | 'none';
export type CatalogState =
  | 'ready'
  | 'no_rate'
  | 'needs_confirm'
  | 'in_catalog'
  | 'published'
  | 'price_changed';

export const MAX_MARGIN_PCT = 1000;

/** A non-negative finite number from user input, or null when empty / invalid. */
export function marginNumber(v: unknown, max = Number.MAX_SAFE_INTEGER): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/[₹,\s%]/g, ''));
  if (!Number.isFinite(n) || n < 0 || n > max) return null;
  return Math.round(n * 100) / 100;
}

export function resolveMargin(input: {
  item?: { pct?: unknown; fixed?: unknown } | null;
  request?: { pct?: unknown; fixed?: unknown } | null;
  orgDefault?: { pct?: unknown; fixed?: unknown } | null;
}): Margin & { source: MarginSource } {
  for (const [source, m] of [
    ['item', input.item],
    ['request', input.request],
    ['org_default', input.orgDefault],
  ] as const) {
    const pct = marginNumber(m?.pct, MAX_MARGIN_PCT);
    const fixed = marginNumber(m?.fixed);
    if (pct !== null || fixed !== null) return { pct: pct ?? 0, fixed: fixed ?? 0, source };
  }
  return { pct: 0, fixed: 0, source: 'none' };
}

/**
 * Selling price rounded to a whole number (₹143.40 -> ₹143, ₹36.66 -> ₹37), so catalog prices are clean.
 * Only a tiny rate whose rounded price would be 0 keeps 2 decimals. null when the vendor rate is
 * missing or not above zero.
 */
export function sellingPrice(cost: unknown, margin: Margin): number | null {
  const c = typeof cost === 'number' ? cost : Number(cost);
  if (!Number.isFinite(c) || c <= 0) return null;
  const exact = c * (1 + margin.pct / 100) + margin.fixed;
  const whole = Math.round(exact);
  return whole >= 1 ? whole : Math.round(exact * 100) / 100;
}

export interface OfferingCatalogFacts {
  status: string;
  rate: string | number | null;
  catalogProductId: string | null;
  /** The linked product was made from this offering (metadata.vendorOfferingId matches). */
  linkedIsOurs: boolean;
  catalogCost: string | number | null;
  catalogPublishedAt: Date | string | null;
}

export function catalogState(o: OfferingCatalogFacts): CatalogState {
  if (o.catalogPublishedAt && o.catalogProductId && o.linkedIsOurs) {
    const now = Number(o.rate);
    const was = Number(o.catalogCost);
    return Number.isFinite(now) && Number.isFinite(was) && Math.abs(now - was) > 0.004 ? 'price_changed' : 'published';
  }
  if (o.catalogProductId && !o.linkedIsOurs) return 'in_catalog';
  if (o.status !== 'confirmed') return 'needs_confirm';
  const rate = Number(o.rate);
  if (!Number.isFinite(rate) || rate <= 0) return 'no_rate';
  return 'ready';
}

/** Product description for leads: specs only. Never the vendor, its notes, quantity or cost. */
export function catalogDescription(o: { grade?: string | null; sizes?: string | null; thickness?: string | null }): string {
  return [
    o.grade ? `Grade: ${o.grade}` : '',
    o.sizes ? `Size: ${o.sizes}` : '',
    o.thickness ? `Thickness: ${o.thickness}` : '',
  ]
    .filter(Boolean)
    .join('. ');
}
