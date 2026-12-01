/**
 * Relay rules (spec section 12). A customer question is answered, in this order, from the chosen
 * quote's own data, then Stone Gyaan, then past relay answers; only then is the chosen vendor asked
 * (identity removed). A question about who / where the supplier is gets a fixed polite answer and is
 * never relayed. Pure.
 */

export type RelayTopic = 'size' | 'thickness' | 'finish' | 'stock' | 'lot' | 'photos' | 'delivery' | 'other';

/** Asking for the supplier's name, number, place or factory: never relayed. */
export function asksForIdentity(question: string): boolean {
  return /\b(which|who|kaun|konsa|kis)\b.{0,25}\b(vendor|supplier|party|factory|company|seller|dealer|mill)\b|\b(vendor|supplier|factory|party)\b.{0,12}\b(name|naam|number|contact|address|location|city)\b|\b(number|contact|address)\s+(of|do|dena|bhejo)\b.{0,20}\b(vendor|supplier|factory|party)\b|\bwhere\b.{0,20}\b(factory|godown|warehouse|from)\b/i.test(
    String(question ?? ''),
  );
}

/** Fixed answer to an identity question (English; the AI rewrites in the chat's language). */
export const IDENTITY_ANSWER_TEXT =
  'We supply this material directly from our own sourcing network, with our own invoice and quality check. I can share photos, size, thickness and stock details.';

export function relayTopic(question: string): RelayTopic {
  const q = String(question ?? '').toLowerCase();
  if (/\b(thick|thickness|mm)\b/.test(q)) return 'thickness';
  if (/\b(size|dimension|length|width|lambai|chaudai)\b/.test(q)) return 'size';
  if (/\b(finish|polish|polished|honed|leather|flamed|matt|matte)\b/.test(q)) return 'finish';
  if (/\b(stock|available|availability|kitna maal|quantity)\b/.test(q)) return 'stock';
  if (/\b(lot|batch)\b/.test(q)) return 'lot';
  if (/\b(photo|photos|pic|pics|picture|image|video)\b/.test(q)) return 'photos';
  if (/\b(deliver|delivery|dispatch|days|kab tak|when)\b/.test(q)) return 'delivery';
  return 'other';
}

export interface QuoteFacts {
  size?: string | null;
  thicknessMm?: number | null;
  finish?: string | null;
  stockQty?: number | string | null;
  unit?: string | null;
  lotNo?: string | null;
}

/** An answer from the chosen quote's own data, or null when the quote does not hold it. */
export function answerFromQuote(question: string, q: QuoteFacts | null | undefined): string | null {
  if (!q) return null;
  switch (relayTopic(question)) {
    case 'size':
      return q.size ? `The size is ${q.size}.` : null;
    case 'thickness':
      return q.thicknessMm ? `The thickness is ${q.thicknessMm} mm.` : null;
    case 'finish':
      return q.finish ? `The finish is ${q.finish}.` : null;
    case 'stock':
      return q.stockQty != null && Number(q.stockQty) > 0 ? `About ${Number(q.stockQty)} ${q.unit || 'sqft'} is in stock right now.` : null;
    case 'lot':
      return q.lotNo ? `It is from lot ${q.lotNo}.` : null;
    default:
      return null;
  }
}

/** The question as the vendor sees it: no customer name / city, framed as our own question. */
export function vendorQuestionText(question: string, itemLine: string): string {
  const q = String(question ?? '').replace(/\s+/g, ' ').trim().slice(0, 400);
  return `About ${itemLine}: ${q}`;
}

/** Normalised key for "asked before" lookups. */
export function questionKey(q: string): string {
  return String(q ?? '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2)
    .sort()
    .join(' ');
}

/** Share of words in common (0–1) between two questions. */
export function questionSimilarity(a: string, b: string): number {
  const A = new Set(questionKey(a).split(' ').filter(Boolean));
  const B = new Set(questionKey(b).split(' ').filter(Boolean));
  if (!A.size || !B.size) return 0;
  let hit = 0;
  for (const w of A) if (B.has(w)) hit++;
  return hit / Math.max(A.size, B.size);
}

export type RelayTimeoutStep = 'remind_vendor' | 'other_vendor' | 'escalate' | 'wait';

/** Asked the vendor `minutes` ago: remind at 20, then at 45 try another quoted vendor or escalate. */
export function relayTimeoutStep(minutes: number, reminders: number, hasOtherVendor: boolean, reminderMinutes = 20, fallbackMinutes = 45): RelayTimeoutStep {
  if (minutes >= fallbackMinutes) return hasOtherVendor ? 'other_vendor' : 'escalate';
  if (minutes >= reminderMinutes && reminders === 0) return 'remind_vendor';
  return 'wait';
}
