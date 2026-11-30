import {
  EMPTY_BUSINESS_VOCABULARY,
  guessFamilyFromText,
  mentionsUnit,
  mentionsUse,
  namesUnit,
  productTermsInText,
  type BusinessVocabulary,
} from '../../products/business-vocabulary/business-vocabulary.util.js';
import type {
  BehaviourDef,
  ConversationRecord,
  ReflectorMessage,
} from './reflector.types.js';

/**
 * Behaviours measured by code on the seller messages before the outcome (no model call, so the
 * weekly run is free and the same input always gives the same counts). Labels say exactly what was
 * compared; the action is the move the AI could make, written as a suggestion for the owner to judge.
 */
export const BEHAVIOURS: BehaviourDef[] = [
  {
    key: 'photo_or_video_sent',
    label: 'the seller sent at least one photo or video',
    action:
      'When the customer names a product or a use, send a photo or video of a matching product early in the chat.',
    inverseAction: null,
    kind: 'style',
    outcomeAdjacent: false,
  },
  {
    key: 'three_plus_photos',
    label: 'the seller sent three or more photos',
    action:
      'Offer a few options with photos (about three) rather than a single picture, when the catalogue has them.',
    inverseAction: null,
    kind: 'style',
    outcomeAdjacent: false,
  },
  {
    key: 'video_sent',
    label: 'the seller sent a video',
    action:
      'When a product has a video, send it after the customer shows interest in that product.',
    inverseAction: null,
    kind: 'style',
    outcomeAdjacent: false,
  },
  {
    key: 'price_in_first_two_replies',
    label: 'a price or rate appeared in the first two seller messages',
    action:
      'When the customer asks the rate, give a price or price range from the catalogue within the first two replies.',
    inverseAction:
      'Do not lead with a price before knowing what the customer needs, unless they asked for the rate.',
    kind: 'style',
    outcomeAdjacent: false,
  },
  {
    key: 'freight_info',
    label: 'the seller gave freight or delivery information',
    action:
      'When the customer is in another city, mention how freight is worked out for their city (no fixed date promises).',
    inverseAction: null,
    kind: 'objection_move',
    outcomeAdjacent: false,
  },
  {
    key: 'need_question_before_price',
    label:
      'the seller asked about the need (area, use, size, city) before the first price',
    action:
      'Ask one short question about the need (area, use or city) before or together with the first price.',
    inverseAction: null,
    kind: 'qualification',
    outcomeAdjacent: false,
  },
  {
    key: 'followup_after_silence',
    label:
      'the seller wrote again after the customer was silent for 24 hours or more',
    action:
      'After a day of silence, follow up once and refer to what the customer last asked.',
    inverseAction: null,
    kind: 'followup_timing',
    outcomeAdjacent: false,
  },
  {
    key: 'repeated_seller_message',
    label: 'the seller sent the same message twice in one chat',
    action: null,
    inverseAction: 'Never send the same message twice in one chat.',
    kind: 'style',
    outcomeAdjacent: false,
  },
  {
    key: 'first_reply_within_5_min',
    label: 'the first seller reply came within 5 minutes',
    // The AI already replies at once; staff speed is a team matter, not a move to teach the AI.
    action: null,
    inverseAction: null,
    kind: 'followup_timing',
    outcomeAdjacent: false,
  },
  {
    key: 'voice_note_sent',
    label: 'the seller sent a voice note',
    // The AI does not send voice notes: observed for the owner only.
    action: null,
    inverseAction: null,
    kind: 'style',
    outcomeAdjacent: false,
  },
  {
    key: 'video_call_offered',
    label: 'the seller offered a video call',
    action: null,
    inverseAction: null,
    kind: 'qualification',
    outcomeAdjacent: true,
  },
  {
    key: 'visit_invited',
    label: 'the seller invited the customer to visit',
    action: null,
    inverseAction: null,
    kind: 'qualification',
    outcomeAdjacent: true,
  },
];

export const BEHAVIOUR_BY_KEY = new Map(BEHAVIOURS.map((b) => [b.key, b]));

// Language-level words only; the business's own units and uses come from its vocabulary.
const PRICE_RE =
  /(₹\s?\d|rs\.?\s?\d|\d+\s?(\/-|rs\b|rupees|रुपये|₹)|\brate\b|\bprice\b|रेट|प्राइस|दाम|कीमत)/i;
const FREIGHT_RE =
  /(freight|transport|delivery charge|shipping|truck|लोडिंग|भाड़ा|भाडा|bhada|ट्रांसपोर्ट|डिलीवरी)/i;
const NEED_Q_RE =
  /(\?|kitne|kitna|kaha|kahan|kaun|which|what|how much|area|size|quantity|city|शहर|कितना|कितने|कहां|कहाँ|साइज|एरिया)/i;
const NEED_WORD_RE =
  /(area|size|quantity|qty|city|site|use|room|hall|budget|शहर|साइज|एरिया)/i;
const VIDEO_CALL_RE = /(video\s?call|वीडियो कॉल|vc\b)/i;
const VISIT_RE =
  /(visit|showroom|factory|godown|warehouse|aaiye|aaye|aao|padharo|आइए|आइये|पधारें|विजिट|शोरूम|फैक्ट्री)/i;

const DAY_MS = 24 * 3600 * 1000;

function sellers(c: ConversationRecord): ReflectorMessage[] {
  return c.messages.filter((m) => m.role === 'seller');
}

function normalizeForRepeat(t: string): string {
  return t
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Need words: built-in language words, plus the business's own uses and units. */
function hasNeedWord(text: string, vocab: BusinessVocabulary): boolean {
  return NEED_WORD_RE.test(text) || mentionsUse(text, vocab) || namesUnit(text, vocab);
}

/**
 * Which behaviours this conversation shows. Pure; used for every count and every probe. `vocab` is the
 * business's own words (units, uses); without it only language-level words count.
 */
export function conversationBehaviours(
  c: ConversationRecord,
  vocab: BusinessVocabulary = EMPTY_BUSINESS_VOCABULARY,
): Set<string> {
  const out = new Set<string>();
  const s = sellers(c);
  const media = (k: string) => s.filter((m) => m.media === k).length;
  const photos = media('image');
  const videos = media('video');
  if (photos + videos > 0) out.add('photo_or_video_sent');
  if (photos >= 3) out.add('three_plus_photos');
  if (videos > 0) out.add('video_sent');
  if (media('audio') > 0) out.add('voice_note_sent');

  const textSellers = s.filter((m) => (m.text || '').trim());
  const firstPriceIdx = textSellers.findIndex(
    (m) => PRICE_RE.test(m.text) || mentionsUnit(m.text, vocab),
  );
  if (firstPriceIdx >= 0 && firstPriceIdx <= 1)
    out.add('price_in_first_two_replies');
  if (textSellers.some((m) => FREIGHT_RE.test(m.text))) out.add('freight_info');
  const beforePrice =
    firstPriceIdx >= 0 ? textSellers.slice(0, firstPriceIdx + 1) : textSellers;
  if (
    beforePrice.some(
      (m) =>
        (NEED_Q_RE.test(m.text) || hasNeedWord(m.text, vocab)) &&
        hasNeedWord(m.text, vocab) &&
        /\?|kitn|kaha|kaun|which|what|how|कितन|कहा/i.test(m.text),
    )
  )
    out.add('need_question_before_price');
  if (textSellers.some((m) => VIDEO_CALL_RE.test(m.text)))
    out.add('video_call_offered');
  if (textSellers.some((m) => VISIT_RE.test(m.text))) out.add('visit_invited');

  // Repeat: two seller texts of 25+ characters that are the same after normalizing.
  const seen = new Set<string>();
  for (const m of textSellers) {
    const n = normalizeForRepeat(m.text);
    if (n.length < 25) continue;
    if (seen.has(n)) {
      out.add('repeated_seller_message');
      break;
    }
    seen.add(n);
  }

  // Speed of the first seller answer to the first customer message.
  const firstCustomer = c.messages.find((m) => m.role === 'customer');
  if (firstCustomer) {
    const answer = s.find((m) => m.at >= firstCustomer.at);
    if (answer && answer.at - firstCustomer.at <= 5 * 60_000)
      out.add('first_reply_within_5_min');
  }

  // Follow-up after silence: a seller message 24 h or more after the last customer message before it,
  // with no customer message in between.
  let lastCustomerAt: number | null = null;
  let lastAnyAt: number | null = null;
  for (const m of c.messages) {
    if (m.role === 'customer') lastCustomerAt = m.at;
    else if (
      lastCustomerAt != null &&
      lastAnyAt != null &&
      m.at - lastAnyAt >= DAY_MS &&
      m.at - lastCustomerAt >= DAY_MS
    ) {
      out.add('followup_after_silence');
    }
    lastAnyAt = m.at;
  }
  return out;
}

/** Number of customer messages (used to match chats of similar length in the falsification probe). */
export function customerMessageCount(c: ConversationRecord): number {
  return c.messages.filter((m) => m.role === 'customer').length;
}

// ───────────────────────────── Customer requests (report only) ─────────────────────────────

export interface RequestDef {
  kind: string;
  label: string;
  re: RegExp;
}

/**
 * Things customers ask for. Counted for the owner report only: a request is evidence of demand, never
 * permission to change how the AI sells or what it may offer.
 */
export const REQUESTS: RequestDef[] = [
  {
    kind: 'discount_ask',
    label: 'asked for a discount or a lower price',
    re: /(discount|disc\b|kam\s?(karo|kar\s?do|kijiye|hoga|ho\s?sakta)|less\s?(price|rate)|last\s?(price|rate)|best\s?(price|rate)|final\s?(price|rate)|thoda\s?kam|कम\s?(करो|कीजिए|होगा)|डिस्काउंट|छूट|लास्ट\s?रेट)/i,
  },
  {
    kind: 'sample_ask',
    label: 'asked for a sample piece',
    re: /(sample|सैंपल|नमूना)/i,
  },
  {
    kind: 'installation_ask',
    label: 'asked whether fitting or installation is done',
    re: /(install|fitting|fitter|lagwa|lagana|लगवा|फिटिंग|मिस्त्री|mistri)/i,
  },
  {
    kind: 'credit_ask',
    label: 'asked for credit, EMI or pay-later',
    re: /(\bemi\b|credit|udhar|udhaar|baad\s?me\s?(payment|paise)|उधार|किस्त)/i,
  },
];

/**
 * Product words customers use, from the business's own vocabulary (categories, other names, names it
 * does not stock); the data source tells which ones the business does not stock. No vocabulary → none.
 */
export function customerProductTerms(
  c: ConversationRecord,
  vocab: BusinessVocabulary = EMPTY_BUSINESS_VOCABULARY,
): Set<string> {
  const out = new Set<string>();
  if (!vocab.productTerms.length) return out;
  for (const m of c.messages) {
    if (m.role !== 'customer') continue;
    for (const t of productTermsInText(m.text || '', vocab)) out.add(t);
  }
  return out;
}

export function conversationRequests(c: ConversationRecord): Set<string> {
  const out = new Set<string>();
  for (const m of c.messages) {
    if (m.role !== 'customer') continue;
    for (const r of REQUESTS) if (r.re.test(m.text || '')) out.add(r.kind);
  }
  return out;
}

// ───────────────────────────── Segment helpers ─────────────────────────────

/** Lead sources that are marketplaces (lead source keys, not product words). */
// business-words: ok (lead source keys of marketplace integrations)
const MARKETPLACE_SOURCES = new Set(['easystone', 'indiamart']);

export function sourceGroupOf(src: string | null | undefined): string {
  if (!src) return 'Unknown source';
  if (
    /^(meta_form|meta_ctwa|instagram|messenger|facebook|instagram_comment|facebook_comment)/.test(
      src,
    )
  )
    return 'Meta ads / social';
  if (src === 'whatsapp') return 'WhatsApp direct';
  if (MARKETPLACE_SOURCES.has(src)) return 'Marketplace';
  return 'Other source';
}

/**
 * Guess of the product family from the chat text (fallback when the lead has no products): the org's
 * own category that the text names most (business-vocabulary.util.ts). No categories → null.
 */
export function guessFamily(
  text: string,
  vocab: BusinessVocabulary = EMPTY_BUSINESS_VOCABULARY,
): string | null {
  return guessFamilyFromText(text, vocab);
}
