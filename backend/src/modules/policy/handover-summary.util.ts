/**
 * Three-line hand-over summary (owner decision 2026-11-24, docs/ai/continuous-learning-memory-architecture-2026-11.md
 * §12.1): what was offered, what the customer wants, the gap. Pure. Staff-facing English (numbers carry the
 * meaning; the web and app show the lines as data).
 */
import type {
  NegotiationDecision,
  NegotiationHistoryItem,
} from './negotiation-engine.js';

export interface HandoverSummaryInput {
  productName?: string | null;
  listPrice: number;
  /** "₹" by default. */
  currencySymbol?: string | null;
  /** "sq ft" → "per sq ft"; empty = no unit. */
  unit?: string | null;
  history: NegotiationHistoryItem[];
  decision: Pick<
    NegotiationDecision,
    | 'askPrice'
    | 'lowestAllowed'
    | 'standingPrice'
    | 'reason'
    | 'pushesPastLimit'
  >;
  /** What else the customer said they want (quantity, delivery), short. */
  customerWants?: string | null;
}

export interface HandoverSummary {
  lines: [string, string, string];
  offered: number[];
  standingPrice: number;
  askPrice: number | null;
  lowestAllowed: number;
  /** standing − ask (null without an ask). */
  gapToStanding: number | null;
  /** lowestAllowed − ask; > 0 means the ask is below what the AI may give. */
  gapToLowest: number | null;
}

const fmt = (n: number) =>
  Number.isInteger(n)
    ? n.toLocaleString('en-IN')
    : n.toLocaleString('en-IN', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });

const round2 = (n: number) => Math.round(n * 100) / 100;

export function buildHandoverSummary(i: HandoverSummaryInput): HandoverSummary {
  const cur = i.currencySymbol ?? '₹';
  const per = i.unit ? ` per ${i.unit}` : '';
  const money = (n: number) => `${cur}${fmt(round2(n))}${per}`;
  const off = (n: number) =>
    i.listPrice > 0
      ? Math.round(((i.listPrice - n) / i.listPrice) * 1000) / 10
      : 0;
  const what = i.productName ? `${i.productName}: ` : '';

  const offered = i.history
    .filter((h) => h.kind === 'offer' && h.price != null)
    .map((h) => h.price as number);
  const standing = i.decision.standingPrice;
  const line1 = offered.length
    ? `Offered: ${what}list ${money(i.listPrice)}, then ${offered.map((p) => money(p)).join(' → ')} (${off(standing)}% off, ${offered.length} offer${offered.length === 1 ? '' : 's'}).`
    : `Offered: ${what}list price ${money(i.listPrice)}, no discount given.`;

  const ask = i.decision.askPrice;
  const extra = i.customerWants
    ? ` ${i.customerWants.replace(/\s+/g, ' ').trim().slice(0, 120)}`
    : '';
  const line2 =
    ask != null
      ? `Customer wants: ${money(ask)} (${off(ask)}% off).${extra}`
      : `Customer wants: a bigger discount, no number given.${extra}`;

  const gapToStanding = ask != null ? round2(standing - ask) : null;
  const gapToLowest =
    ask != null ? round2(i.decision.lowestAllowed - ask) : null;
  const line3 =
    ask != null
      ? `Gap: ${money(gapToStanding as number)} below our last price; ${
          (gapToLowest as number) > 0
            ? `${money(gapToLowest as number)} below the lowest the AI may go (${money(i.decision.lowestAllowed)}).`
            : `inside the AI's limit (lowest ${money(i.decision.lowestAllowed)}).`
        }`
      : `Gap: unknown; the AI may go down to ${money(i.decision.lowestAllowed)}. Asked past the limit ${i.decision.pushesPastLimit} time${i.decision.pushesPastLimit === 1 ? '' : 's'}.`;

  return {
    lines: [line1, line2, line3],
    offered,
    standingPrice: standing,
    askPrice: ask,
    lowestAllowed: i.decision.lowestAllowed,
    gapToStanding,
    gapToLowest,
  };
}
