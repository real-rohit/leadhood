/**
 * Deal P&L (spec section 19): customer amount − vendor amount − freight − other − message cost = margin.
 * Rates are per unit; `transportTotal` (from the shipment) is used when no freight rate is set. Pure.
 */
export interface DealPnlInput {
  dealNo: number;
  qty?: string | number | null;
  customerRate?: string | number | null;
  vendorRate?: string | number | null;
  freightRate?: string | number | null;
  otherCostRate?: string | number | null;
  messageCost?: string | number | null;
  /** Shipment transport rate (whole truck), when known. */
  transportTotal?: string | number | null;
}

export interface DealPnl {
  dealNo: number;
  customerAmount: number;
  vendorAmount: number;
  freight: number;
  other: number;
  messageCost: number;
  margin: number;
  marginPct: number | null;
}

const n = (v: unknown): number => {
  const x = typeof v === 'number' ? v : Number(v ?? 0);
  return Number.isFinite(x) ? x : 0;
};
const r2 = (v: number) => Math.round(v * 100) / 100;

export function dealPnl(d: DealPnlInput): DealPnl {
  const qty = n(d.qty);
  const customerAmount = r2(n(d.customerRate) * qty);
  const vendorAmount = r2(n(d.vendorRate) * qty);
  const freight = r2(d.freightRate != null && d.freightRate !== '' ? n(d.freightRate) * qty : n(d.transportTotal));
  const other = r2(n(d.otherCostRate) * qty);
  const messageCost = r2(n(d.messageCost));
  const margin = r2(customerAmount - vendorAmount - freight - other - messageCost);
  return {
    dealNo: d.dealNo,
    customerAmount,
    vendorAmount,
    freight,
    other,
    messageCost,
    margin,
    marginPct: customerAmount > 0 ? Math.round((margin / customerAmount) * 10000) / 100 : null,
  };
}

export function pnlTotals(rows: DealPnl[]): Omit<DealPnl, 'dealNo'> & { deals: number } {
  const sum = (k: keyof DealPnl) => r2(rows.reduce((s, r) => s + n(r[k]), 0));
  const customerAmount = sum('customerAmount');
  const margin = sum('margin');
  return {
    deals: rows.length,
    customerAmount,
    vendorAmount: sum('vendorAmount'),
    freight: sum('freight'),
    other: sum('other'),
    messageCost: sum('messageCost'),
    margin,
    marginPct: customerAmount > 0 ? Math.round((margin / customerAmount) * 10000) / 100 : null,
  };
}
