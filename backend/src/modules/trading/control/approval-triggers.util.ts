import type { TradingSettings } from '../trading.types.js';

/** trade_approvals.trigger values (schema comment + spec section 15). */
export type TradeApprovalTrigger =
  | 'low_margin'
  | 'high_value'
  | 'first_vendor_deal'
  | 'credit'
  | 'vendor_rate_changed'
  | 'unusual_rate'
  | 'qc_low_match'
  | 'shadow_quote'
  | 'unbacked_exposure'
  | 'max_rounds';

export const APPROVAL_TRIGGERS: readonly TradeApprovalTrigger[] = [
  'low_margin',
  'high_value',
  'first_vendor_deal',
  'credit',
  'vendor_rate_changed',
  'unusual_rate',
  'qc_low_match',
  'shadow_quote',
  'unbacked_exposure',
  'max_rounds',
];

/** What the caller knows about the step; leave a field out when it does not apply. */
export interface ApprovalCheckInput {
  /** Margin per unit after landed cost, and the minimum that applies (policy). */
  marginPerUnit?: number | null;
  minMarginPerUnit?: number | null;
  /** Deal value (customer rate × qty), INR. */
  totalValue?: number | null;
  /** The chosen vendor has no closed/paid trade deal with this org yet. */
  firstDealWithVendor?: boolean;
  customerAsksCredit?: boolean;
  /** Rate (or stock) the vendor gave on reconfirm differs from the agreed one. */
  vendorRateChanged?: boolean;
  /** Rate checked against the Rate Index median for the material (+ city). */
  rate?: number | null;
  rateIndexMedian?: number | null;
  qcMatchPct?: number | null;
  /** The step runs in shadow autonomy and this is a customer quote. */
  shadowQuote?: boolean;
  /** Vendor advance we would pay vs customer advance received. */
  vendorAdvance?: number | null;
  customerAdvanceReceived?: number | null;
  roundsUsed?: number | null;
  maxRounds?: number | null;
}

export interface TriggerHit {
  trigger: TradeApprovalTrigger;
  /** Short English reason for the approval line. */
  reason: string;
}

const rupees = (n: number) => `₹${Math.round(n * 100) / 100}`;
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/**
 * Which approval triggers a step hits (spec section 15). Margin below the minimum always needs an
 * approval, whatever the autonomy. Pure: the caller supplies the numbers.
 */
export function evaluateApprovalTriggers(input: ApprovalCheckInput, settings: Pick<TradingSettings, 'approvalValueLimit' | 'rateIndexDeviationPct' | 'qcPhotoMatchMin'>): TriggerHit[] {
  const hits: TriggerHit[] = [];
  if (isNum(input.marginPerUnit) && isNum(input.minMarginPerUnit) && input.marginPerUnit < input.minMarginPerUnit) {
    hits.push({ trigger: 'low_margin', reason: `margin ${rupees(input.marginPerUnit)} (min ${rupees(input.minMarginPerUnit)})` });
  }
  if (isNum(input.totalValue) && settings.approvalValueLimit > 0 && input.totalValue > settings.approvalValueLimit) {
    hits.push({ trigger: 'high_value', reason: `value ${rupees(input.totalValue)} above ${rupees(settings.approvalValueLimit)}` });
  }
  if (input.firstDealWithVendor) hits.push({ trigger: 'first_vendor_deal', reason: 'first deal with this vendor' });
  if (input.customerAsksCredit) hits.push({ trigger: 'credit', reason: 'customer asks for credit' });
  if (input.vendorRateChanged) hits.push({ trigger: 'vendor_rate_changed', reason: 'vendor changed the rate or stock on reconfirm' });
  if (isNum(input.rate) && isNum(input.rateIndexMedian) && input.rateIndexMedian > 0) {
    const dev = (Math.abs(input.rate - input.rateIndexMedian) / input.rateIndexMedian) * 100;
    if (dev > settings.rateIndexDeviationPct) {
      hits.push({ trigger: 'unusual_rate', reason: `rate ${rupees(input.rate)} is ${Math.round(dev)}% from the Rate Index (${rupees(input.rateIndexMedian)})` });
    }
  }
  if (input.qcMatchPct !== undefined) {
    if (input.qcMatchPct === null) hits.push({ trigger: 'qc_low_match', reason: 'QC photo match could not be checked' });
    else if (input.qcMatchPct < settings.qcPhotoMatchMin) {
      hits.push({ trigger: 'qc_low_match', reason: `QC photo match ${Math.round(input.qcMatchPct)}% (min ${settings.qcPhotoMatchMin}%)` });
    }
  }
  if (input.shadowQuote) hits.push({ trigger: 'shadow_quote', reason: 'shadow mode: every quote is approved by a person' });
  if (isNum(input.vendorAdvance) && input.vendorAdvance > 0 && input.vendorAdvance > (input.customerAdvanceReceived ?? 0)) {
    hits.push({
      trigger: 'unbacked_exposure',
      reason: `vendor advance ${rupees(input.vendorAdvance)} is more than customer advance received ${rupees(input.customerAdvanceReceived ?? 0)}`,
    });
  }
  if (isNum(input.roundsUsed) && isNum(input.maxRounds) && input.maxRounds > 0 && input.roundsUsed >= input.maxRounds) {
    hits.push({ trigger: 'max_rounds', reason: `negotiation reached ${input.roundsUsed} of ${input.maxRounds} rounds` });
  }
  return hits;
}
