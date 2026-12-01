import type { TradeAutonomy } from '../../../core/database/schema/trading.js';
import { TRADE_STEPS, type TradeStep } from '../trading.types.js';

/** Which autonomy step an approval belongs to (payload.kind first, then the trigger). */
export function approvalStep(trigger: string, payloadKind?: string | null): TradeStep | null {
  switch (payloadKind) {
    case 'send_customer_quote':
      return 'customer_quote';
    case 'send_counter':
      return 'negotiation';
    case 'send_rfq':
      return 'rfq';
    case 'relay_answer':
      return 'relay';
    case 'close_deal':
    case 'accept_vendor_rate':
    case 'send_po':
      return 'close';
    case 'qc_override':
      return 'qc_dispatch';
  }
  if (trigger === 'shadow_quote') return 'customer_quote';
  if (trigger === 'max_rounds') return 'negotiation';
  if (trigger === 'qc_low_match') return 'qc_dispatch';
  return null;
}

export interface PromotionApprovalRow {
  trigger: string;
  payloadKind?: string | null;
  status: string;
  /** A counter or an edit counts as "changed", not "approved unedited". */
  counterValue?: string | number | null;
}

export interface PromotionSuggestion {
  step: TradeStep;
  current: TradeAutonomy;
  suggested: 'auto';
  approvals: number;
  unedited: number;
  uneditedPct: number;
}

/**
 * Spec section 18: a step whose approvals over the window (14 days) were ≥ 95% approved unedited,
 * with at least `minSamples` of them, is suggested for "auto". Low margin approvals never count:
 * they stay with a person whatever the autonomy.
 */
export function suggestPromotions(
  rows: PromotionApprovalRow[],
  currentAutonomy: (step: TradeStep) => TradeAutonomy,
  opts: { minSamples?: number; minPct?: number } = {},
): PromotionSuggestion[] {
  const minSamples = opts.minSamples ?? 10;
  const minPct = opts.minPct ?? 95;
  const by = new Map<TradeStep, { n: number; ok: number }>();
  for (const r of rows) {
    if (r.trigger === 'low_margin' || r.status === 'pending' || r.status === 'expired') continue;
    const step = approvalStep(r.trigger, r.payloadKind);
    if (!step) continue;
    const s = by.get(step) ?? { n: 0, ok: 0 };
    s.n++;
    if (r.status === 'approved' && (r.counterValue === null || r.counterValue === undefined || r.counterValue === '')) s.ok++;
    by.set(step, s);
  }
  const out: PromotionSuggestion[] = [];
  for (const step of TRADE_STEPS) {
    const s = by.get(step);
    if (!s || s.n < minSamples) continue;
    const pct = (s.ok / s.n) * 100;
    const current = currentAutonomy(step);
    if (pct >= minPct && current !== 'auto') {
      out.push({ step, current, suggested: 'auto', approvals: s.n, unedited: s.ok, uneditedPct: Math.round(pct * 10) / 10 });
    }
  }
  return out;
}
