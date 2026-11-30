/**
 * Which template offer applies to this turn (§10bd). A customer often gets several broadcasts
 * (e.g. Breccia on Monday, Lasa White on Wednesday) and then talks about the earlier one. Taking
 * only the LAST template made the AI quote Lasa White's rate to a customer who had just said
 * "breccia pasand aaya". Order of evidence:
 *   1. WhatsApp reply-to on a specific template message (the customer pointed at it);
 *   2. the product the customer named — current message first, then their recent messages, then the
 *      material we already know — matched against each offer's template name, title and product names;
 *   3. otherwise the most recent template (the old behaviour).
 */

/** Words too generic to identify one broadcast (they appear in many product / template names). */
const GENERIC_WORDS = new Set([
  'marble', 'granite', 'stone', 'stock', 'update', 'offer', 'process', 'double', 'tick', 'italian',
  'indian', 'imported', 'white', 'black', 'beige', 'grey', 'gray', 'green', 'brown', 'block',
  'slab', 'slabs', 'tiles', 'tile', 'onyx', 'template', 'broadcast', 'new', 'sale', 'price',
  'rate', 'final', 'best', 'premium', 'polished', 'natural', 'quartz', 'collection', 'lot',
]);

export function normalizeText(s: string): string {
  return ` ${s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;
}

/** Distinctive words that identify an offer's product, e.g. "breccia", "onichita", "lasa", "agora". */
export function offerKeywords(offer: {
  templateName: string;
  title?: string | null;
  productNames?: string[];
}): string[] {
  const words = [offer.templateName, offer.title || '', ...(offer.productNames || [])]
    .join(' ')
    .toLowerCase()
    .split(/[^\p{L}]+/u)
    .filter((w) => w.length >= 4 && !GENERIC_WORDS.has(w));
  return [...new Set(words)];
}

export interface OfferCandidate<T> {
  /** Candidate payload returned when picked (offer + template context). */
  value: T;
  templateName: string;
  title?: string | null;
  productNames?: string[];
  /** The customer used WhatsApp reply-to on this template's message. */
  explicitReply?: boolean;
}

export type OfferPickReason = 'reply_to' | 'named_product' | 'latest_template';

/**
 * @param candidates newest first
 * @param mentions   newest first — current message, then earlier customer messages, then known facts
 */
export function pickOfferForTurn<T>(
  candidates: OfferCandidate<T>[],
  mentions: string[],
): { picked: OfferCandidate<T>; reason: OfferPickReason; matchedWord?: string } | null {
  if (!candidates.length) return null;
  const explicit = candidates.find((c) => c.explicitReply);
  if (explicit) return { picked: explicit, reason: 'reply_to' };
  const keyed = candidates.map((c) => ({ c, words: offerKeywords(c) }));
  for (const mention of mentions) {
    const text = normalizeText(mention || '');
    if (!text.trim()) continue;
    for (const { c, words } of keyed) {
      const hit = words.find((w) => text.includes(` ${w} `));
      if (hit) return { picked: c, reason: 'named_product', matchedWord: hit };
    }
  }
  return { picked: candidates[0], reason: 'latest_template' };
}
