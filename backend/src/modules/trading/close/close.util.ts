import type { TradeItemSpec, TradeProductForm, TradeRequirement } from '../../../core/database/schema/trading.js';

/** HSN + GST by product form (spec): block 2515 → 5%, slab / tile 6802 → 18%. */
export function hsnGstForForm(form: TradeProductForm | string | null | undefined): { hsn: string; gstPct: number } {
  return form === 'block' ? { hsn: '2515', gstPct: 5 } : { hsn: '6802', gstPct: 18 };
}

export function materialTitle(material: string | null | undefined, spec: TradeItemSpec, req: TradeRequirement = {}): string {
  const parts = [
    (material || req.material || 'Stone').trim(),
    spec.size || req.size,
    spec.thicknessMm ? `${spec.thicknessMm} mm` : req.thickness,
    spec.finish || req.finish,
  ].filter((p): p is string => !!p && !!String(p).trim());
  return parts.join(' · ').slice(0, 300);
}

/**
 * Measurable spec lines printed on the PI (spec section 13): thickness ± tolerance, lot, finish, resin,
 * breakage %, 48 h claim window. English; the PI is the org's own document.
 */
export function piSpecLines(spec: TradeItemSpec, opts: { lotNo?: string | null; claimHours?: number } = {}): string[] {
  const lines: string[] = [];
  if (spec.thicknessMm) {
    const tol = spec.thicknessToleranceMm ?? 1;
    lines.push(`Thickness: ${spec.thicknessMm} mm ± ${tol} mm`);
  }
  const lot = opts.lotNo || spec.lotNo;
  if (lot) lines.push(`Lot: ${lot} (material is supplied from this lot only)`);
  if (spec.finish) lines.push(`Finish: ${spec.finish}`);
  if (spec.resinAllowed !== undefined) lines.push(spec.resinAllowed ? 'Resin: resin treatment allowed' : 'Resin: no resin treatment');
  lines.push(`Breakage allowance: up to ${spec.breakagePct ?? 2}% of quantity`);
  lines.push(`Claims for breakage or mismatch must reach us within ${opts.claimHours ?? 48} hours of delivery, with photos.`);
  return lines;
}

export const r2 = (v: number) => Math.round(v * 100) / 100;

/** Advance due on a PI, rounded to the rupee. */
export function advanceAmount(grandTotal: number, advancePct: number): number {
  if (!(grandTotal > 0) || !(advancePct > 0)) return 0;
  return Math.round((grandTotal * Math.min(advancePct, 100)) / 100);
}

/** Vendor advance the org pays before QC (only for vendorPaymentTerms = advance). */
export function vendorAdvanceDue(terms: string, vendorRate: number, qty: number, advancePct: number): number {
  if (terms !== 'advance') return 0;
  return advanceAmount(vendorRate * qty, advancePct);
}

/** Did the vendor change the deal on reconfirm? A rate move over 0.5% or stock below the qty counts. */
export function reconfirmChanged(agreedRate: number, newRate: number | null | undefined, qty: number, stockQty: number | null | undefined): { rateChanged: boolean; stockShort: boolean } {
  const rateChanged = typeof newRate === 'number' && newRate > 0 && agreedRate > 0 && Math.abs(newRate - agreedRate) / agreedRate > 0.005;
  const stockShort = typeof stockQty === 'number' && stockQty >= 0 && qty > 0 && stockQty < qty;
  return { rateChanged, stockShort };
}

// ── Razorpay webhook ─────────────────────────────────────────────────────────────────────────────

export interface ParsedRazorpayPayment {
  event: string;
  linkId: string | null;
  referenceId: string | null;
  paymentId: string | null;
  /** INR (Razorpay sends paise). */
  amountPaid: number;
  linkStatus: string | null;
}

/** payment_link.paid / payment_link.partially_paid → link id + amount paid (INR). Unknown events → null. */
export function parseRazorpayPaymentLinkEvent(payload: unknown): ParsedRazorpayPayment | null {
  const p = (payload ?? {}) as Record<string, any>;
  const event = typeof p.event === 'string' ? p.event : '';
  if (event !== 'payment_link.paid' && event !== 'payment_link.partially_paid') return null;
  const link = p.payload?.payment_link?.entity ?? {};
  const payment = p.payload?.payment?.entity ?? {};
  const paise = Number(link.amount_paid ?? payment.amount ?? 0);
  return {
    event,
    linkId: typeof link.id === 'string' ? link.id : null,
    referenceId: typeof link.reference_id === 'string' ? link.reference_id : null,
    paymentId: typeof payment.id === 'string' ? payment.id : null,
    amountPaid: Number.isFinite(paise) ? r2(paise / 100) : 0,
    linkStatus: typeof link.status === 'string' ? link.status : null,
  };
}

/** Event id for dedupe: the `x-razorpay-event-id` header, else the payment id + event. */
export function razorpayEventId(headerId: string | undefined, parsed: ParsedRazorpayPayment): string | null {
  const h = (headerId ?? '').trim();
  if (h) return h.slice(0, 80);
  return parsed.paymentId ? `${parsed.event}:${parsed.paymentId}`.slice(0, 80) : null;
}
