/**
 * "Customer asks 10% → AI offers …": plays a short negotiation through the engine so the owner sees what
 * the limits do before saving. Pure.
 */
import {
  decideNextOffer,
  lowestAllowedPrice,
  type NegotiationAction,
  type NegotiationHistoryItem,
  type NegotiationReason,
  type NegotiationTerms,
} from './negotiation-engine.js';
import { floorPriceFor } from './policy-resolve.util.js';
import {
  normalizePolicyValue,
  type PolicyValues,
} from './policy-values.util.js';

export interface PreviewStep {
  askNumber: number;
  askPercent: number;
  askPrice: number;
  action: NegotiationAction;
  price: number;
  percentOff: number;
  needsTrade: boolean;
  reason: NegotiationReason;
  explanation: string;
}

export interface NegotiationPreview {
  listPrice: number;
  lowestAllowed: number;
  steps: PreviewStep[];
}

/** Default asks: a small one, two firm ones, then twice past a 10 % limit (shows the hand-over). */
export const DEFAULT_PREVIEW_ASKS = [5, 10, 10, 20, 20];

export function previewNegotiation(
  terms: NegotiationTerms,
  asksPercent: number[] = DEFAULT_PREVIEW_ASKS,
  tradeOffered = false,
): NegotiationPreview {
  const history: NegotiationHistoryItem[] = [];
  const steps: PreviewStep[] = [];
  for (const askPercent of asksPercent.slice(0, 8)) {
    const d = decideNextOffer(terms, history, {
      percent: askPercent,
      tradeOffered,
    });
    steps.push({
      askNumber: d.askNumber,
      askPercent,
      askPrice: d.askPrice ?? terms.listPrice,
      action: d.action,
      price: d.price,
      percentOff: d.percentOff,
      needsTrade: d.needsTrade,
      reason: d.reason,
      explanation: d.explanation,
    });
    history.push({
      kind: 'counter_offer',
      price: d.askPrice,
      pastLimit: d.pastLimit,
    });
    if (d.action === 'offer' || d.action === 'accept')
      history.push({ kind: 'offer', price: d.price });
    if (d.action === 'hand_over' || d.action === 'accept') break;
  }
  return {
    listPrice: terms.listPrice,
    lowestAllowed: lowestAllowedPrice(terms),
    steps,
  };
}

export interface PreviewOverrides {
  listPrice: number;
  discountLimitPercent?: number;
  floorMinPrice?: number | null;
  floorMaxPercentBelowList?: number | null;
  steps?: number[];
  fullLimitNeedsTrade?: boolean;
  pushesPastLimit?: number;
  belowFloorAsk?: boolean;
  asksPercent?: number[];
  tradeOffered?: boolean;
}

/** Preview with the saved values, overridden by what the owner has typed but not saved yet. */
export function previewFromPolicy(
  values: PolicyValues,
  o: PreviewOverrides,
): NegotiationPreview {
  const v: PolicyValues = structuredClone(values);
  if (o.discountLimitPercent !== undefined)
    v.discount_limit = normalizePolicyValue('discount_limit', {
      maxPercent: o.discountLimitPercent,
    });
  if (o.floorMinPrice !== undefined || o.floorMaxPercentBelowList !== undefined)
    v.price_floor = normalizePolicyValue('price_floor', {
      ...v.price_floor,
      ...(o.floorMinPrice !== undefined ? { minPrice: o.floorMinPrice } : {}),
      ...(o.floorMaxPercentBelowList !== undefined
        ? { maxPercentBelowList: o.floorMaxPercentBelowList }
        : {}),
    });
  if (o.steps !== undefined || o.fullLimitNeedsTrade !== undefined)
    v.concession_schedule = normalizePolicyValue('concession_schedule', {
      steps: o.steps ?? v.concession_schedule.steps,
      fullLimitNeedsTrade:
        o.fullLimitNeedsTrade ?? v.concession_schedule.fullLimitNeedsTrade,
    });
  if (o.pushesPastLimit !== undefined || o.belowFloorAsk !== undefined)
    v.handover_conditions = normalizePolicyValue('handover_conditions', {
      pushesPastLimit:
        o.pushesPastLimit ?? v.handover_conditions.pushesPastLimit,
      belowFloorAsk: o.belowFloorAsk ?? v.handover_conditions.belowFloorAsk,
    });
  const listPrice = Number(o.listPrice);
  const terms: NegotiationTerms = {
    listPrice,
    limitPercent: v.discount_limit.maxPercent,
    floorPrice: floorPriceFor(v, listPrice),
    steps: v.concession_schedule.steps,
    fullLimitNeedsTrade: v.concession_schedule.fullLimitNeedsTrade,
    pushesPastLimit: v.handover_conditions.pushesPastLimit,
    belowFloorAsk: v.handover_conditions.belowFloorAsk,
  };
  return previewNegotiation(
    terms,
    o.asksPercent?.length ? o.asksPercent : DEFAULT_PREVIEW_ASKS,
    o.tradeOffered === true,
  );
}
