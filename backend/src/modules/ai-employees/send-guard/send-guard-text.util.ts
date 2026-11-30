/**
 * Text checks of the customer send guard (plan §4): payment details, unbacked claims (the promise
 * hook), details that must never go in a public reply, and the human contact line. Pure, no
 * network. The bot's own checks (banned words, sales guards, later-action promises) are reused
 * from their util files, never copied or edited.
 */
import { rupeeFiguresIn } from '../../ai/utils/sales-guards.util.js';
import { findUnkeepablePromise } from '../../followups/utils/followup-rule-guard.util.js';

// ───────────────────────────── Payment details (templates only) ─────────────────────────────

/** A UPI handle: "name@okaxis", "98xxxxxx@ybl". An email has a dot in its domain, a VPA does not. */
const UPI_RE =
  /(?<![\w.@-])[\w.-]{2,64}@(?:ok[a-z]{2,10}|ybl|ibl|axl|apl|upi|paytm|ptyes|ptaxis|pthdfc|ptsbi|axisbank|icici|hdfcbank|sbi|kotak|yesbank|freecharge|jupiteraxis|fbl|waaxis|wahdfcbank|waicici|wasbi|[a-z]{2,15})(?![\w.@-]*\.[a-z])(?![\w@-])/i;
/** IFSC code: 4 letters, a 0, 6 letters or digits. */
const IFSC_RE = /\b[A-Z]{4}0[A-Z0-9]{6}\b/;
/** "A/c no 123456789012", "account number: 1234 5678 9012", "khata 1234567890". */
const ACCOUNT_RE =
  /\b(?:a\/c|ac|acc|acct|account|khata|bank\s+account)\s*(?:no\.?|number|num|#)?\s*[:-]?\s*(?:\d[\s-]?){9,18}\b/i;
/** Payment links and QR words. */
const PAY_LINK_RE =
  /\b(?:rzp\.io|razorpay\.me|pages\.razorpay\.com|paytm\.me|p\.paytm\.me|phon\.pe|upi:\/\/pay|pay\.google\.com|cashfree\.com\/p|payu\.in\/pay|instamojo\.com)\b|\bupi\s*(?:id|pin)\b|\bscan\s+(?:the\s+)?qr\b/i;

/** The payment detail found in a free text, or null. Payment details may only come from a template. */
export function findPaymentDetails(
  text: string | null | undefined,
): string | null {
  const t = String(text || '');
  if (!t) return null;
  for (const re of [PAY_LINK_RE, UPI_RE, IFSC_RE, ACCOUNT_RE]) {
    const m = t.match(re);
    if (m) return m[0].trim().slice(0, 80);
  }
  return null;
}

// ───────────────────────────── Unbacked claims (promise hook) ─────────────────────────────

export type ClaimKind =
  'delivery' | 'warranty' | 'return' | 'discount' | 'later_action';

export interface ClaimHit {
  kind: ClaimKind;
  phrase: string;
}

/** Delivery promised by a date or a number of days / hours ("delivery in 2 days", "kal tak pahunch jayega"). */
const DELIVERY_RE: RegExp[] = [
  /\b(?:deliver(?:y|ed)?|dispatch(?:ed)?|ship(?:ped|ping)?|pahunch(?:a|e|ega|egi|jayega|jaayega|jayegi|ja\s*ga)?|reach(?:es)?)\b[^.!?\n]{0,40}?\b(?:in|within|by|tak|mein|me)\s+(?:\d{1,2}|one|two|three|four|five|ek|do|teen|char|paanch)\s*(?:-\s*\d{1,2}\s*)?(?:days?|din|hours?|hrs?|ghante|weeks?|hafte)\b/i,
  /\b(?:\d{1,2}|ek|do|teen)\s*(?:days?|din|hours?|ghante)\s*(?:mein|me|main|in)\s+(?:delivery|dispatch|pahunch\w*|deliver\w*)\b/i,
  /\b(?:delivery|dispatch)\s+(?:by\s+)?(?:today|tomorrow|kal|aaj|parso|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i,
  /\b(?:guaranteed|pakki|pakka|sure(?:ly)?)\s+(?:delivery|dispatch)\b|\b(?:delivery|dispatch)\s+(?:guaranteed|pakki|pakka|confirm(?:ed)?)\b/i,
  /(?:डिलीवरी|पहुँच|पहुंच)[^।.!?]{0,30}(?:\d+|एक|दो|तीन)\s*(?:दिन|घंटे)/,
];
/** Warranty or guarantee on the goods ("10 year warranty", "lifetime guarantee", "no crack guarantee"). */
const WARRANTY_RE: RegExp[] = [
  /\b(?:\d{1,2}\s*(?:years?|saal|yrs?)|lifetime|life\s*time)\s+(?:ki\s+|ka\s+)?(?:warranty|warrantee|guarantee|gaurantee)\b/i,
  /\b(?:warranty|guarantee|gaurantee)\s+(?:of\s+|for\s+)?(?:\d{1,2}\s*(?:years?|saal|yrs?)|lifetime)\b/i,
  /\b(?:no|zero|koi)\s+(?:crack|break(?:age)?|damage|toot\w*|stain)\w*\s+(?:ki\s+)?(?:guarantee|warranty)\b/i,
  /\b(?:guarantee|warranty)\s+(?:dete|dete\s+hain|milegi|milega|hai|included)\b/i,
  /(?:\d+\s*साल|लाइफटाइम)\s*(?:की\s+)?(?:वारंटी|गारंटी)/,
];
/** Return, refund or replacement offers ("free replacement", "easy return", "paisa wapas"). */
const RETURN_RE: RegExp[] = [
  /\b(?:free|easy|full|100\s*%|no\s+questions?\s+asked)\s+(?:replacement|return|refund|exchange)s?\b/i,
  /\b(?:replace|return|refund|exchange)\s+(?:kar\s+)?(?:denge|dege|dunga|dungi|karenge|kar\s+dete)\b/i,
  /\b(?:we\s+will|we'll|will)\s+(?:replace|refund|exchange|take\s+(?:it\s+)?back)\b/i,
  /\b(?:money|paisa|paise)\s*(?:back|wapas|vapas)\b/i,
  /\b(?:replacement|refund|return)\s+(?:guaranteed|pakka|milega|milegi)\b/i,
  /(?:मुफ्त|फ्री)\s*(?:रिप्लेसमेंट|बदल)|पैसे\s*वापस/,
];
/** A discount promised with its size ("10% off", "₹500 discount", "flat 5%"). */
const DISCOUNT_RE: RegExp[] = [
  /\b\d{1,2}(?:\.\d+)?\s*%\s*(?:ka\s+|ki\s+|of\s+|extra\s+|tak\s+)?(?:discount|chhoot|chhut|off|kam)\b/i,
  /\bflat\s+\d{1,2}\s*%/i,
  /\b(?:discount|chhoot|chhut)\s+(?:of\s+)?(?:₹|rs\.?\s*|inr\s*)\d/i,
  /(?:₹|\brs\.?\s*)\d[\d,]*\s+(?:ka\s+|ki\s+)?(?:discount|chhoot|chhut)\b/i,
  /\d+\s*%\s*(?:की\s+|का\s+)?(?:छूट|डिस्काउंट)/,
];
/** GST / tax percentages are not discounts. */
const TAX_NEAR = /\b(?:gst|igst|cgst|sgst|tax|cess|vat|tds)\b/i;

const firstMatch = (text: string, res: RegExp[]) => {
  for (const re of res) {
    const m = text.match(re);
    if (m) return m[0].trim();
  }
  return null;
};

/**
 * Claims an AI may not make on its own: a delivery date, a warranty, a return / replacement /
 * refund, a sized discount, or a later action nobody will do (the follow-up rule guard). Text that
 * comes from an approved template is backed (the caller skips this); `backedText` (the active offer
 * brief, org rules) backs any claim whose phrase it contains.
 */
export function findUnbackedClaims(
  text: string | null | undefined,
  opts: { backedText?: string | null } = {},
): ClaimHit[] {
  const t = String(text || '');
  if (!t.trim()) return [];
  const backed = String(opts.backedText || '').toLowerCase();
  const isBacked = (phrase: string) =>
    backed.length > 0 && backed.includes(phrase.toLowerCase());
  const out: ClaimHit[] = [];
  const push = (kind: ClaimKind, phrase: string | null) => {
    if (phrase && !isBacked(phrase))
      out.push({ kind, phrase: phrase.slice(0, 80) });
  };
  push('delivery', firstMatch(t, DELIVERY_RE));
  push('warranty', firstMatch(t, WARRANTY_RE));
  push('return', firstMatch(t, RETURN_RE));
  const discount = firstMatch(t, DISCOUNT_RE);
  if (discount && !TAX_NEAR.test(discount)) push('discount', discount);
  push('later_action', findUnkeepablePromise(t));
  return out;
}

// ───────────────────────────── Public replies ─────────────────────────────

const PHONE_RE = /(?:\+?\d[\s-]?){10,13}/;
const EMAIL_RE = /\b[\w.+-]+@[\w-]+\.[\w.-]+\b/;
const ORDER_RE =
  /\b(?:order|invoice|bill|proforma|pi|quotation|quote|po)\s*(?:no\.?|number|#|id)\s*[:-]?\s*[\w-]*\d[\w-]*|\b(?:your|aapka|aapki)\s+(?:order|invoice|bill|proforma|payment|delivery)\b|\b(?:tracking|awb|lr)\s*(?:no\.?|number|id)?\s*[:-]?\s*\w*\d/i;
const PRICE_WORD_RE = /\b(?:price|rate|daam|bhav|cost)\s*(?:is|hai|:)?\s*\d/i;

export type PublicDetailKind = 'price' | 'contact' | 'order';

/** Price, contact or order details in a public (social comment) reply. */
export function findPublicReplyDetails(
  text: string | null | undefined,
): { kind: PublicDetailKind; phrase: string } | null {
  const t = String(text || '');
  if (!t) return null;
  const money = rupeeFiguresIn(t)[0];
  if (money) return { kind: 'price', phrase: money.text };
  const priceWord = t.match(PRICE_WORD_RE);
  if (priceWord) return { kind: 'price', phrase: priceWord[0] };
  const phone = t.match(PHONE_RE);
  if (phone) return { kind: 'contact', phrase: phone[0].trim() };
  const email = t.match(EMAIL_RE);
  if (email) return { kind: 'contact', phrase: email[0] };
  const order = t.match(ORDER_RE);
  if (order) return { kind: 'order', phrase: order[0].trim().slice(0, 60) };
  return null;
}

// ───────────────────────────── Opt-out line (intro templates) ─────────────────────────────

const OPT_OUT_LINE_RE =
  /\bstop\b|\bopt[\s-]?out\b|\bunsubscribe\b|\bband\s+kar|\bmat\s+bhej|\bno\s+more\s+messages\b|बंद|रोकें|स्टॉप/i;

/** An intro template tells the contact how to stop messages ("Reply STOP to opt out"). */
export function hasOptOutLine(text: string | null | undefined): boolean {
  return OPT_OUT_LINE_RE.test(String(text || ''));
}

// ───────────────────────────── Human contact line ─────────────────────────────

/** A first message from the business carries a way to reach a person: a phone number. */
export function hasContactLine(text: string | null | undefined): boolean {
  return PHONE_RE.test(String(text || ''));
}
