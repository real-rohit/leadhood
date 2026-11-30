/**
 * Negotiation engine (spec section 11). Pure code decides every number; the AI only phrases the
 * decided action. Floors, targets and margins never enter a prompt. No Nest, no database, no clock.
 *
 * Spec pseudo code, split at the vendor wait:
 *
 *   on customer_counter(offer):                                   → decideCustomerOffer
 *     vendor_target = offer - freight - other_costs - min_margin
 *     if vendor_target >= current_vendor_rate: accept_or_counter_customer()
 *     elif round_no(customer) > max_rounds: escalate('max rounds')
 *     else:
 *       cust_drop_pct = (our_last_customer_rate - offer) / our_last_customer_rate
 *       ask_vendor = current_vendor_rate * (1 - (cust_drop_pct + buffer_pct))
 *       ask_vendor = max(ask_vendor, vendor_target - small_cushion)
 *       send_vendor(ask_vendor); wait(vendor_reply, 30 min)
 *   on vendor reply (or the 30 min timeout):                      → decideAfterVendor
 *       new_landed = vendor_new_rate + freight + other_costs
 *       counter_customer = max(offer, new_landed + min_margin)
 *       counter_customer = step_down(our_last_customer_rate, counter_customer, max_discount_per_round_pct)
 *       send_customer(counter_customer)
 *       if counter_customer < new_landed + min_margin: require_approval()
 *
 * step_down: per round the customer rate falls by at most `max_discount_per_round_pct` of our last
 * rate, or, when the vendor came down, by the vendor's own cut in the same proportion (whichever is
 * the bigger step). It never goes below the counter it is given. Counters are whole rupees (rounded up).
 *
 * Worked example (spec, tested): vendor ₹150, freight ₹15, quote ₹190, min margin ₹20. Customer ₹170
 * → ask vendor ~₹135 (₹134); vendor ₹140 → counter ₹178 (190 × 140/150 = 177.33); customer ₹175 →
 * accept, margin ₹20.
 *
 * Never lies: no fake stock, buyer or deadline. The only leverage is a real quote from another vendor
 * (`leverageRate`, sent without naming that vendor).
 */
import { nextFreightBreak, round2, type FreightTier } from '../pricing/landed-cost.util.js';

export interface NegotiationParams {
  /** Per unit. */
  freight: number;
  otherCosts: number;
  minMargin: number;
  maxCustomerRounds: number;
  maxVendorRounds: number;
  maxDiscountPerRoundPct: number;
  bufferPct: number;
  /** ₹ below the vendor target we ask for, to leave room (default ₹1). */
  smallCushion?: number;
  /** Deal value above this needs an approval (0 = no limit). */
  approvalValueLimit: number;
  qty?: number | null;
}

export interface NegotiationState {
  /** The chosen vendor's current rate per unit. */
  vendorRate: number;
  /** Our last rate to the customer (the quote, then each counter). */
  ourLastCustomerRate: number;
  /** Number of this customer offer (1 = first counter-offer from the customer). */
  customerRound: number;
  /** Vendor asks already made on this deal. */
  vendorRounds: number;
  /** Best real rate from another vendor who quoted this item (leverage, never named). */
  otherVendorRate?: number | null;
}

export type ApprovalReason = 'low_margin' | 'high_value';

export type NegotiationDecision =
  | { action: 'accept'; rate: number; margin: number; landed: number; approval: ApprovalReason[]; reason: string }
  | { action: 'counter'; rate: number; margin: number; landed: number; approval: ApprovalReason[]; reason: string }
  | { action: 'ask_vendor'; askVendor: number; vendorTarget: number; leverageRate: number | null; reason: string }
  | { action: 'escalate'; reason: string };

const ceil1 = (v: number): number => Math.ceil(round2(v) - 1e-9);

/** Lowest customer rate allowed this round (see header). */
export function stepDown(ourLast: number, counter: number, maxDiscountPerRoundPct: number, passThrough?: number | null): number {
  const pctFloor = ourLast * (1 - maxDiscountPerRoundPct / 100);
  const allowed = passThrough != null && Number.isFinite(passThrough) ? Math.min(pctFloor, passThrough) : pctFloor;
  return round2(Math.max(counter, allowed));
}

function approvalsFor(rate: number, landed: number, p: NegotiationParams): ApprovalReason[] {
  const out: ApprovalReason[] = [];
  if (round2(rate - landed) < p.minMargin - 1e-9) out.push('low_margin');
  if (p.approvalValueLimit > 0 && p.qty && rate * p.qty > p.approvalValueLimit) out.push('high_value');
  return out;
}

function landedOf(vendorRate: number, p: NegotiationParams): number {
  return round2(vendorRate + p.freight + p.otherCosts);
}

/** accept_or_counter_customer: accept when the offer is inside this round's step, else counter at the step. */
export function acceptOrCounter(
  ourLast: number,
  offer: number,
  vendorRate: number,
  p: NegotiationParams,
  passThrough?: number | null,
): Extract<NegotiationDecision, { action: 'accept' | 'counter' }> {
  const landed = landedOf(vendorRate, p);
  const floor = landed + p.minMargin;
  // Never counter above our own last rate (a quote set under the floor holds there, with an approval).
  const lowest = Math.min(ourLast, stepDown(ourLast, Math.max(offer, floor), p.maxDiscountPerRoundPct, passThrough));
  if (offer >= lowest - 1e-9) {
    const rate = round2(Math.min(offer, ourLast));
    return { action: 'accept', rate, margin: round2(rate - landed), landed, approval: approvalsFor(rate, landed, p), reason: 'offer within this round' };
  }
  const rate = ceil1(lowest);
  if (rate <= offer) {
    return { action: 'accept', rate: offer, margin: round2(offer - landed), landed, approval: approvalsFor(offer, landed, p), reason: 'offer within this round' };
  }
  return { action: 'counter', rate, margin: round2(rate - landed), landed, approval: approvalsFor(rate, landed, p), reason: 'counter at this round step' };
}

/** A customer counter-offer. */
export function decideCustomerOffer(s: NegotiationState, offer: number, p: NegotiationParams): NegotiationDecision {
  if (!(offer > 0)) return { action: 'escalate', reason: 'offer not understood' };
  const vendorTarget = round2(offer - p.freight - p.otherCosts - p.minMargin);
  if (vendorTarget >= s.vendorRate) return acceptOrCounter(s.ourLastCustomerRate, offer, s.vendorRate, p);
  if (s.customerRound > p.maxCustomerRounds) return { action: 'escalate', reason: 'max rounds' };
  if (s.vendorRounds >= p.maxVendorRounds) {
    // No more vendor asks: hold at our floor with the current vendor rate.
    return acceptOrCounter(s.ourLastCustomerRate, offer, s.vendorRate, p);
  }
  const custDropPct = (s.ourLastCustomerRate - offer) / s.ourLastCustomerRate;
  let ask = s.vendorRate * (1 - (custDropPct + p.bufferPct / 100));
  ask = Math.max(ask, vendorTarget - (p.smallCushion ?? 1));
  ask = Math.min(Math.round(ask), Math.floor(s.vendorRate) - 1);
  const leverage = s.otherVendorRate != null && s.otherVendorRate > 0 && s.otherVendorRate < s.vendorRate ? round2(s.otherVendorRate) : null;
  return { action: 'ask_vendor', askVendor: Math.max(ask, 1), vendorTarget, leverageRate: leverage, reason: 'ask vendor for a better rate' };
}

/**
 * The vendor answered (`vendorNewRate`) or did not within the wait (null): counter the customer.
 * `vendorOldRate` is the rate before the ask (for the proportional step).
 */
export function decideAfterVendor(
  s: NegotiationState,
  offer: number,
  vendorNewRate: number | null,
  p: NegotiationParams,
): Extract<NegotiationDecision, { action: 'accept' | 'counter' }> {
  const newRate = vendorNewRate != null && vendorNewRate > 0 ? Math.min(vendorNewRate, s.vendorRate) : s.vendorRate;
  const passThrough = newRate < s.vendorRate ? (s.ourLastCustomerRate * newRate) / s.vendorRate : null;
  return acceptOrCounter(s.ourLastCustomerRate, offer, newRate, p, passThrough);
}

/** A vendor counter to our ask: take it when it is at or under the ask, else counter once more (or keep it). */
export function decideVendorCounter(
  ask: number,
  vendorOffer: number,
  vendorRounds: number,
  maxVendorRounds: number,
): { action: 'take' | 'counter_vendor' | 'keep'; rate: number } {
  if (vendorOffer <= ask) return { action: 'take', rate: vendorOffer };
  if (vendorRounds < maxVendorRounds) return { action: 'counter_vendor', rate: Math.round((ask + vendorOffer) / 2) };
  return { action: 'keep', rate: vendorOffer };
}

// ── MESO: up to 3 packages of equal margin value ─────────────────────────────────────────────

export interface MesoInput {
  rate: number;
  landed: number;
  minMargin: number;
  qty: number;
  unit?: string;
  advancePct: number;
  deliveryDays: number;
  /** Cost of money per month, % (prices a bigger advance). Default 1.5. */
  capitalCostPctPerMonth?: number;
  /** Days between customer payment and our vendor payment we finance on the balance. Default 30. */
  paymentGapDays?: number;
  freightTiers?: FreightTier[] | null;
  /** Discount per unit the business gives for a slower delivery (cheaper part-load freight), if any. */
  slowDelivery?: { extraDays: number; discountPerUnit: number } | null;
}

export interface MesoPackage {
  key: 'base' | 'full_advance' | 'more_qty' | 'slow_delivery';
  rate: number;
  advancePct: number;
  deliveryDays: number;
  qty: number;
  marginPerUnit: number;
  /** English hint for the phrasing step, e.g. "add 500 sqft and freight drops ₹3/sqft". */
  note: string | null;
}

/**
 * Packages of equal margin value: the same deal traded rate vs advance %, vs qty (freight break), vs
 * delivery days. Each keeps the margin at or above the minimum; at most 3 (base first).
 */
export function mesoPackages(m: MesoInput): MesoPackage[] {
  const unit = m.unit || 'sqft';
  const base: MesoPackage = {
    key: 'base',
    rate: m.rate,
    advancePct: m.advancePct,
    deliveryDays: m.deliveryDays,
    qty: m.qty,
    marginPerUnit: round2(m.rate - m.landed),
    note: null,
  };
  const out: MesoPackage[] = [base];
  const ok = (rate: number, landed = m.landed) => rate - landed >= m.minMargin - 1e-9;

  // Freight break: more qty → freight per unit drops → same margin per unit at a lower rate.
  const brk = nextFreightBreak(m.freightTiers, m.qty);
  if (brk && brk.saving > 0) {
    const rate = round2(m.rate - brk.saving);
    const landed = round2(m.landed - brk.saving);
    if (ok(rate, landed)) {
      out.push({
        key: 'more_qty',
        rate,
        advancePct: m.advancePct,
        deliveryDays: m.deliveryDays,
        qty: brk.minQty,
        marginPerUnit: round2(rate - landed),
        note: `add ${round2(brk.minQty - m.qty)} ${unit} and freight drops ₹${brk.saving}/${unit}`,
      });
    }
  }

  // Full advance: the balance we no longer finance is worth its cost of money.
  if (m.advancePct < 100) {
    const monthly = (m.capitalCostPctPerMonth ?? 1.5) / 100;
    const months = (m.paymentGapDays ?? 30) / 30;
    const value = (m.rate * (100 - m.advancePct)) / 100 * monthly * months;
    const rate = Math.ceil(m.rate - value);
    if (rate < m.rate && ok(rate)) {
      out.push({ key: 'full_advance', rate, advancePct: 100, deliveryDays: m.deliveryDays, qty: m.qty, marginPerUnit: round2(rate - m.landed), note: null });
    }
  }

  if (m.slowDelivery && m.slowDelivery.discountPerUnit > 0 && out.length < 3) {
    const rate = round2(m.rate - m.slowDelivery.discountPerUnit);
    const landed = round2(m.landed - m.slowDelivery.discountPerUnit);
    if (ok(rate, landed)) {
      out.push({
        key: 'slow_delivery',
        rate,
        advancePct: m.advancePct,
        deliveryDays: m.deliveryDays + m.slowDelivery.extraDays,
        qty: m.qty,
        marginPerUnit: round2(rate - landed),
        note: null,
      });
    }
  }
  return out.slice(0, 3);
}
