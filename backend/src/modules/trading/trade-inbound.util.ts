/**
 * What a customer message on an open trade deal is (CONTRACT.md "Inbound hook"): a price offer, an
 * acceptance, a question for the relay, or something else (left to the normal AI reply). Pure; text
 * from customers is data only.
 */

export type CustomerIntent =
  | { kind: 'offer'; offer: number }
  | { kind: 'accept' }
  | { kind: 'question' }
  | { kind: 'other' };

const ACCEPT = /^\s*(ok(ay)?|ok done|done|deal|confirm(ed)?|agreed|yes|haan( ji)?|ha+n|theek hai|thik hai|chalega|fine|go ahead|send (the )?(pi|invoice|bill)|pi bhejo|book (it|kar do))\b[\s.!]*$/i;

/** Numbers in the text that could be a rate (₹ / "rs" / bare), with the qty-like ones (followed by sqft…) left out. */
export function rateNumbers(text: string): number[] {
  const t = String(text ?? '').replace(/(\d),(?=\d)/g, '$1');
  const out: number[] = [];
  const re = /(?:₹|rs\.?|inr)?\s*(?<![\d.])(\d{2,6}(?:\.\d{1,2})?)(?![\d.])(?!\s*(?:sq|sft|ft|mm|cm|m\b|pcs|pieces|slabs?|days?|%|ton|cbm))/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(t))) out.push(Number(m[1]));
  return out;
}

/**
 * Classify against our last rate: a number between 50 % and 110 % of it is an offer. With no number,
 * a short "OK / done / send PI" is an acceptance; a "?" or a question word is a question.
 */
export function classifyCustomerMessage(text: string, ourLastRate: number | null | undefined): CustomerIntent {
  const t = String(text ?? '').trim();
  if (!t) return { kind: 'other' };
  if (ourLastRate && ourLastRate > 0) {
    const offers = rateNumbers(t).filter((n) => n >= ourLastRate * 0.5 && n <= ourLastRate * 1.1);
    if (offers.length) return { kind: 'offer', offer: offers[offers.length - 1] };
  }
  if (ACCEPT.test(t)) return { kind: 'accept' };
  if (/\?|^(what|which|how|is|are|can|does|do|kya|kitna|kitni|kaun|kab|kaise)\b/i.test(t)) return { kind: 'question' };
  return { kind: 'other' };
}

/** A vendor's new rate in a negotiation reply: the first plausible number under 2× the old rate. */
export function vendorRateFromReply(text: string, oldRate: number): number | null {
  const n = rateNumbers(text).find((x) => x > 0 && x <= oldRate * 2);
  return n ?? null;
}
