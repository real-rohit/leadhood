/**
 * Negotiation engine (chat brain v3 P3; docs/ai/top-seller-agent-deep-dive-2026-11.md §4.3): code decides
 * the number, the model says it. Pure functions: no DB, no clock, no model.
 *
 * Given the list price, the owner's discount limit and floor, the concession schedule, what we already
 * offered this lead and what the customer asks now, it returns the next allowed move:
 *
 *  - `hold`      no new concession (first ask, no room left, or the next step needs something in return);
 *  - `offer`     a new, lower price, one measured step;
 *  - `accept`    the customer's ask is inside what this step allows (or at / above our standing offer);
 *  - `hand_over` second push past the limit, or a price below the floor: no promise, a person takes over.
 *
 * Owner rules (2026-11-24): no discount on the first ask; measured steps; never the full limit without
 * something in return; second push past the limit or a price below the floor → hand over.
 */

export interface NegotiationTerms {
  /** List price per unit (catalogue base price). */
  listPrice: number;
  /** Most the AI may give by itself, % off list. */
  limitPercent: number;
  /** Absolute lowest price from the price-floor policy (null = none). */
  floorPrice: number | null;
  /** Share of the limit (0-100) reachable on ask 1, 2, 3…; the last one repeats. */
  steps: number[];
  fullLimitNeedsTrade: boolean;
  /** Hand over on this many asks past the limit (owner: 2). */
  pushesPastLimit: number;
  /** Hand over at once when the customer names a price below the floor. */
  belowFloorAsk: boolean;
}

/** One earlier move in this lead's negotiation, from the ledger (deal memory) or the caller. */
export interface NegotiationHistoryItem {
  kind: 'offer' | 'counter_offer';
  /** Price per unit; null for a plain "any discount?" ask. */
  price: number | null;
  /** For counter offers: was it past the limit (as decided when it was recorded)? */
  pastLimit?: boolean;
}

export interface CustomerAsk {
  /** Price per unit the customer named ("150 mein do"). */
  price?: number | null;
  /** Or a percent off list ("10% kam karo"). */
  percent?: number | null;
  /** The customer offers something in return: bigger quantity, quick confirmation, advance. */
  tradeOffered?: boolean;
}

export type NegotiationAction = 'hold' | 'offer' | 'accept' | 'hand_over';

export type NegotiationReason =
  | 'no_list_price'
  | 'first_ask'
  | 'no_discount_allowed'
  | 'no_more_room'
  | 'trade_needed'
  | 'step'
  | 'accept_ask'
  | 'accept_standing'
  | 'past_limit_hold'
  | 'past_limit_step'
  | 'past_limit_handover'
  | 'below_floor';

export interface NegotiationDecision {
  action: NegotiationAction;
  /** Price per unit to say now (the standing price on hold / hand over). */
  price: number;
  /** % off list of `price`. */
  percentOff: number;
  /** Lowest price the AI may ever reach for this product: max(floor, list × (1 − limit)). */
  lowestAllowed: number;
  /** Lowest our earlier offers went (list price when none). */
  standingPrice: number;
  /** The customer's ask as a price per unit (null when they gave no number). */
  askPrice: number | null;
  /** This is the customer's nth discount ask. */
  askNumber: number;
  /** Was this ask past the limit (or below the floor)? Stored on the counter_offer event. */
  pastLimit: boolean;
  /** Asks past the limit so far, this one included. */
  pushesPastLimit: number;
  /** The model must ask for something in return (quantity, quick confirmation, advance). */
  needsTrade: boolean;
  reason: NegotiationReason;
  /** One plain English line for the model and the decision trace. */
  explanation: string;
}

const EPS = 1e-9;
const round2 = (n: number) => Math.round(n * 100) / 100;

/** Round a price up (never below what the rule allows): whole units at ₹100+, paise below. */
export function ceilPrice(p: number, listPrice: number): number {
  if (listPrice >= 100) return Math.ceil(p - EPS);
  return Math.ceil(p * 100 - EPS) / 100;
}

/** Lowest price the AI may reach: the higher of the floor and list × (1 − limit), never above list. */
export function lowestAllowedPrice(
  t: Pick<NegotiationTerms, 'listPrice' | 'limitPercent' | 'floorPrice'>,
): number {
  const limit = Math.min(Math.max(t.limitPercent || 0, 0), 100);
  const byLimit = t.listPrice * (1 - limit / 100);
  const floor = t.floorPrice && t.floorPrice > 0 ? t.floorPrice : 0;
  return Math.max(
    0,
    Math.min(t.listPrice, ceilPrice(Math.max(byLimit, floor), t.listPrice)),
  );
}

/** Price after giving `share` % of the limit. */
function stepPrice(t: NegotiationTerms, share: number, lowest: number): number {
  const p = t.listPrice * (1 - (t.limitPercent * share) / 10_000);
  return Math.max(ceilPrice(p, t.listPrice), lowest);
}

/** Customer ask → price per unit (null when they gave no number). */
export function askToPrice(ask: CustomerAsk, listPrice: number): number | null {
  if (ask.price != null && Number.isFinite(ask.price) && ask.price > 0)
    return ask.price;
  if (ask.percent != null && Number.isFinite(ask.percent) && ask.percent > 0)
    return listPrice * (1 - Math.min(ask.percent, 100) / 100);
  return null;
}

const pct = (price: number, list: number) =>
  list > 0 ? round2(((list - price) / list) * 100) : 0;

export function decideNextOffer(
  t: NegotiationTerms,
  history: NegotiationHistoryItem[],
  ask: CustomerAsk,
): NegotiationDecision {
  const list = Number(t.listPrice);
  const priorAsks = history.filter((h) => h.kind === 'counter_offer');
  const priorPushes = priorAsks.filter((h) => h.pastLimit).length;
  const askNumber = priorAsks.length + 1;
  const askPrice =
    Number.isFinite(list) && list > 0 ? askToPrice(ask, list) : null;

  if (!Number.isFinite(list) || list <= 0) {
    return {
      action: 'hand_over',
      price: 0,
      percentOff: 0,
      lowestAllowed: 0,
      standingPrice: 0,
      askPrice: null,
      askNumber,
      pastLimit: false,
      pushesPastLimit: priorPushes,
      needsTrade: false,
      reason: 'no_list_price',
      explanation:
        'There is no list price for this product, so the AI cannot negotiate. A person takes over.',
    };
  }

  const lowest = lowestAllowedPrice(t);
  const offers = history
    .filter((h) => h.kind === 'offer' && h.price != null && h.price > 0)
    .map((h) => h.price as number);
  // Never go back up: the standing price is the lowest we already said (a word given stays given).
  const standing = offers.length ? Math.min(list, ...offers) : list;
  const base = {
    lowestAllowed: lowest,
    standingPrice: standing,
    askPrice: askPrice == null ? null : round2(askPrice),
    askNumber,
  };
  const at = (price: number) => ({ price, percentOff: pct(price, list) });

  // The customer already agrees with our standing price.
  if (askPrice != null && askPrice >= standing - EPS) {
    return {
      ...base,
      ...at(standing),
      action: 'accept',
      pastLimit: false,
      pushesPastLimit: priorPushes,
      needsTrade: false,
      reason: 'accept_standing',
      explanation: `The customer's ask is at or above our current price ${standing}; confirm it at ${standing}.`,
    };
  }

  const hardFloor = t.floorPrice && t.floorPrice > 0 ? t.floorPrice : 0;
  if (
    askPrice != null &&
    t.belowFloorAsk &&
    hardFloor > 0 &&
    askPrice < hardFloor - EPS
  ) {
    return {
      ...base,
      ...at(standing),
      action: 'hand_over',
      pastLimit: true,
      pushesPastLimit: priorPushes + 1,
      needsTrade: false,
      reason: 'below_floor',
      explanation: `The customer named ${round2(askPrice)}, below the floor ${hardFloor}. Make no promise; say the team will check and hand over.`,
    };
  }

  const limitOpen = t.limitPercent > 0 && lowest < list - EPS;
  const pastLimit = askPrice != null ? askPrice < lowest - EPS : !limitOpen;
  const pushes = priorPushes + (pastLimit ? 1 : 0);
  if (pastLimit && pushes >= Math.max(1, t.pushesPastLimit)) {
    return {
      ...base,
      ...at(standing),
      action: 'hand_over',
      pastLimit,
      pushesPastLimit: pushes,
      needsTrade: false,
      reason: 'past_limit_handover',
      explanation: `The customer asked past the limit ${pushes} times (lowest allowed ${lowest}). Make no promise; say the team will check and hand over.`,
    };
  }

  if (!limitOpen) {
    return {
      ...base,
      ...at(standing),
      action: 'hold',
      pastLimit,
      pushesPastLimit: pushes,
      needsTrade: false,
      reason: pastLimit ? 'past_limit_hold' : 'no_discount_allowed',
      explanation: `No discount is allowed: keep the price at ${standing}, sell the value (lot, inspection, video call) and show options near their budget.`,
    };
  }

  const steps = t.steps.length ? t.steps : [0];
  const idx = Math.min(askNumber - 1, steps.length - 1);
  let share = steps[idx];
  let tradeCapped = false;
  if (share >= 100 - EPS && t.fullLimitNeedsTrade && !ask.tradeOffered) {
    const lower = steps.slice(0, idx + 1).filter((s) => s < 100 - EPS);
    share = lower.length ? Math.max(...lower) : 0;
    tradeCapped = true;
  }
  const allowed = stepPrice(t, share, lowest);

  // The customer asks for less than this step allows: agree to their number.
  if (askPrice != null && askPrice >= allowed - EPS) {
    const price = ceilPrice(askPrice, list);
    return {
      ...base,
      ...at(price),
      action: 'accept',
      pastLimit,
      pushesPastLimit: pushes,
      needsTrade: false,
      reason: 'accept_ask',
      explanation: `The customer's ask ${price} is inside what this step allows (${allowed}); agree to it, and ask for the order.`,
    };
  }

  const next = Math.min(allowed, standing);
  if (next >= standing - EPS) {
    const reason: NegotiationReason = pastLimit
      ? 'past_limit_hold'
      : askNumber === 1 && share <= EPS
        ? 'first_ask'
        : tradeCapped
          ? 'trade_needed'
          : 'no_more_room';
    const why =
      reason === 'first_ask'
        ? 'First ask: no discount. Sell the value first (single-block lot, inspection, video call) and ask what rate they have in mind.'
        : reason === 'trade_needed'
          ? 'The rest of the room is only for something in return: ask for a bigger quantity, a quick confirmation or an advance.'
          : reason === 'past_limit_hold'
            ? `They asked below what the AI may give (lowest ${lowest}). Hold at ${standing}, give a reason, and offer options near their budget.`
            : `No more room at this step: hold at ${standing} and give a reason.`;
    return {
      ...base,
      ...at(standing),
      action: 'hold',
      pastLimit,
      pushesPastLimit: pushes,
      needsTrade: tradeCapped,
      reason,
      explanation: why,
    };
  }

  return {
    ...base,
    ...at(next),
    action: 'offer',
    pastLimit,
    pushesPastLimit: pushes,
    needsTrade: tradeCapped || ask.tradeOffered === true,
    reason: pastLimit ? 'past_limit_step' : 'step',
    explanation: `Offer ${next} (${pct(next, list)}% off ${list}) with a reason, and ask for something in return (quantity, quick confirmation, advance).`,
  };
}
