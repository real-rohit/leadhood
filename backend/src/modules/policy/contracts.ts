/**
 * What brain v3 (package P4) calls. Import types from here and inject `PolicyGateService`
 * (modules/policy/policy-gate.service.ts, global module, take it @Optional()).
 *
 *   const snap = await gate.snapshot(orgId, { productId, productFamily, customerType });
 *   prompt += snap.promptSummary;                       // the model behaves sensibly…
 *   const d = await gate.nextOffer({ ...ctx, listPrice, ask });  // …code decides the number
 *   const r = await gate.checkReply({ ...ctx, reply, products, mode: 'enforce' }); // …and the gate checks
 *   if (r.verdict === 'block') rewrite once with r.hits[].fix, else hand over.
 *
 * The old reply path does not call any of this: it keeps sales-guards.util.ts (price floor in shadow).
 */
import type {
  CustomerAsk,
  NegotiationDecision,
  NegotiationHistoryItem,
} from './negotiation-engine.js';
import type { HandoverSummary } from './handover-summary.util.js';
import type { EffectivePolicy } from './policy-resolve.util.js';
import type { PolicyHit } from './reply-check.util.js';
import type { PolicyScope } from './policy-values.util.js';

export type {
  CustomerAsk,
  NegotiationDecision,
  NegotiationHistoryItem,
  HandoverSummary,
  EffectivePolicy,
  PolicyHit,
  PolicyScope,
};

/** enforce = block (brain v3); shadow = record the hits, let the reply through. */
export type PolicyGateMode = 'enforce' | 'shadow';

/** Who / where, for ledger events and tenant scoping. */
export interface PolicyCallContext {
  organizationId: string;
  leadId?: string | null;
  conversationId?: string | null;
  turnId?: string | null;
  channel?: string | null;
  /** Customer type (nurture segment slug) of this lead, when known. */
  customerType?: string | null;
}

export interface PolicySnapshot extends EffectivePolicy {
  /** Lines for the system prompt. */
  promptSummary: string;
}

export interface GateProduct {
  name: string;
  listPrice: number;
  productId?: string | null;
  /** Category slug. */
  productFamily?: string | null;
}

export interface CheckReplyInput extends PolicyCallContext {
  reply: string;
  /** Products in play this turn (search results), with list prices. */
  products: GateProduct[];
  mode: PolicyGateMode;
}

export interface CheckReplyResult {
  verdict: 'pass' | 'block';
  mode: PolicyGateMode;
  hits: PolicyHit[];
  /** Per product: what was allowed (for the decision trace). */
  allowed: Array<{
    name: string;
    listPrice: number;
    lowestAllowed: number;
    limitPercent: number;
    floorPrice: number | null;
  }>;
}

export interface CheckOfferInput extends PolicyCallContext {
  listPrice: number;
  /** Price per unit the reply wants to offer. */
  price: number;
  productId?: string | null;
  productFamily?: string | null;
  mode: PolicyGateMode;
}

export interface CheckOfferResult {
  verdict: 'pass' | 'block';
  mode: PolicyGateMode;
  lowestAllowed: number;
  limitPercent: number;
  floorPrice: number | null;
  reason: string | null;
}

export interface NextOfferInput extends PolicyCallContext {
  listPrice: number;
  productId?: string | null;
  productFamily?: string | null;
  productName?: string | null;
  unit?: string | null;
  currencySymbol?: string | null;
  ask: CustomerAsk;
  /** Earlier moves; when absent they are read from the ledger (needs the org's ledger on). */
  history?: NegotiationHistoryItem[];
  /** Write the counter_offer / offer / handoff events (default true). Off for previews. */
  record?: boolean;
}

export interface NextOfferResult extends NegotiationDecision {
  /** Present when action = hand_over. */
  handover: HandoverSummary | null;
  historyFrom: 'caller' | 'ledger';
}

/** The surface P4 depends on. PolicyGateService implements it. */
export interface PolicyGate {
  snapshot(
    organizationId: string,
    scope?: PolicyScope | null,
  ): Promise<PolicySnapshot>;
  checkReply(input: CheckReplyInput): Promise<CheckReplyResult>;
  checkOffer(input: CheckOfferInput): Promise<CheckOfferResult>;
  nextOffer(input: NextOfferInput): Promise<NextOfferResult>;
}
