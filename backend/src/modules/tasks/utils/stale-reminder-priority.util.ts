import { matchStopLabel } from '../../inbox/ai-stop-labels/ai-stop-labels.service.js';
import {
  DEFAULT_IGNORE_WORDS,
  GREETING_IMAGE_META_KEY,
  IMAGE_CHECK_META_KEY,
  isFestivalGreetingText,
  isLowSignalCustomerMessage,
  resolveMediaType,
} from './paused-reply-gate.util.js';

/**
 * Priority of the "Stale: <lead> — no customer reply 2d" task (owner request 31 Oct 2026).
 *
 * Before this every stale reminder was `urgent`, so a chat whose last customer message was
 * "ok 👍" sat at the top of the board next to a customer who asked the rate and got no answer.
 *
 * - `urgent` ONLY when the customer's last real message directly asked for rate / price /
 *   quotation / visit / address / location / a call (Hindi / Hinglish too) and nobody on our
 *   side answered after it.
 * - `low` when that last message carries nothing to act on: ok / thanks / yes / noted, emoji,
 *   reaction, sticker, a photo with no caption, a greeting, a Meta form / click-to-WhatsApp
 *   default text, or our own template record — or there is no customer message at all.
 * - `medium` otherwise.
 * - no task at all when the chat carries an AI stop label (Opted Out, Auto-Reply,
 *   Non-Stone Business …): the label means "don't work this chat".
 *
 * Pure decision code — escalation-reminder.processor.ts loads the facts.
 */

export type StalePriority = 'urgent' | 'medium' | 'low';

export type StaleReminderDecision =
  | { create: true; priority: StalePriority; reason: string }
  | { create: false; reason: string };

export interface StaleCustomerMessage {
  content: string | null;
  metadata?: Record<string, unknown> | null;
}

/**
 * Direct asks for price / visit / address / a call. English, Hinglish and Devanagari. Word
 * boundaries keep "rate" out of "separate" and "call" out of "recall".
 */
const DIRECT_ASK_PATTERNS: RegExp[] = [
  /\b(rate|rates|price|prices|pricing|quotation|quote|qoutation|cost|bhav|bhaw|bhaav|kitna|kitne|kitni|kitne ka|kya rate|best rate|last rate|final rate)\b/i,
  /\b(address|addres|adress|location|loc|google map|kahan (hai|ho|pe|par)|kidhar (hai|ho))\b/i,
  /\b(visit|aana|aana hai|aaun|aau|aa jau|aa jaun|aa sakta|aa sakte|aa jaye|aa jayenge|milne|showroom|factory (aa|dekh))\b/i,
  /\b(call (karo|kariye|kijiye|kar do|kar dena|me|back)|phone (karo|kariye|kijiye|kar do)|callback|call back|number (do|dijiye|bhejo|send)|contact number|mobile number|ring me)\b/i,
  /(रेट|भाव|कितना|कितने|कीमत|दाम|कोटेशन|एड्रेस|लोकेशन|विजिट|आ सकते|आना है|कॉल कर|फोन कर|नंबर दो|नंबर भेज)/,
];

/**
 * Short acknowledgements that answer nothing new. Wider than the paused-chat gate's list on
 * purpose: here it only lowers a reminder's priority ("baad mein bataunga" → low), it never
 * drops a task.
 */
const ACK_WORDS = new Set([
  ...DEFAULT_IGNORE_WORDS,
  'ok', 'okay', 'okk', 'okkk', 'oky', 'k', 'kk', 'yes', 'yess', 'yeah', 'yep', 'ya', 'haan', 'han',
  'ha', 'haa', 'hn', 'hmm', 'hm', 'ji', 'noted', 'note', 'done', 'sure', 'fine', 'acha', 'accha',
  'achha', 'achcha', 'theek', 'thik', 'thick', 'hai', 'he', 'h', 'sahi', 'right', 'got', 'it',
  'received', 'mil', 'gaya', 'gya', 'liya', 'dekh', 'lunga', 'lenge', 'baad', 'mein', 'me',
  'bataunga', 'batata', 'hoon', 'hu', 'ok.', 'thnx', 'tnx', 'tq', 'thanku', 'thnks', 'thanx',
  'ठीक', 'है', 'हाँ', 'हां', 'ओके', 'जी', 'धन्यवाद',
]);

function isAckOnly(text: string): boolean {
  const words = text
    .toLowerCase()
    .split(/[^\p{L}\p{M}]+/u)
    .filter(Boolean);
  if (!words.length) return true;
  if (words.length > 6) return false;
  return words.every((w) => ACK_WORDS.has(w));
}

/** Meta click-to-WhatsApp ad default texts (the customer only tapped the ad). */
const CTWA_DEFAULT_TEXT: RegExp[] = [
  /^(hello|hi|hey)?[!,. ]*can i get (more )?(info|information|details)( (on|about) this)?[?.! ]*$/i,
  /^(hello|hi|hey)?[!,. ]*i('| a)?m interested( in this)?[?.! ]*$/i,
  /^(hello|hi|hey)?[!,. ]*i want to know more( about this)?[?.! ]*$/i,
  /^(hello|hi|hey)?[!,. ]*(please )?tell me more( about this)?[?.! ]*$/i,
  /^(hello|hi|hey)?[!,. ]*i('d| would) like (more )?(info|information|details)( (on|about) this)?[?.! ]*$/i,
  /^(नमस्ते)?[!,. ]*(मुझे )?(इसके बारे में )?(और )?जानकारी चाहिए[?.! ]*$/,
];

/** Meta lead-form submission text pasted into the chat. */
const META_FORM_TEXT = /(filled out your form|full name:|phone number:|form submitted|lead form)/i;

/** Customer text (or caption) that asks for rate / visit / address / call. */
export function isDirectAsk(text: string | null | undefined): boolean {
  const t = String(text || '').trim();
  if (!t) return false;
  return DIRECT_ASK_PATTERNS.some((re) => re.test(t));
}

export function isCtwaDefaultText(text: string | null | undefined): boolean {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  return !!t && CTWA_DEFAULT_TEXT.some((re) => re.test(t));
}

/** A row that is really our own template (DoubleTick mirror saved on the customer side). */
function isOwnTemplateRecord(meta: Record<string, unknown>): boolean {
  return Boolean(
    meta.templateName ||
      meta.whatsappTemplateId ||
      meta.isTemplate === true ||
      String(meta.type || '').toLowerCase() === 'template',
  );
}

/** Why the customer's last message gives the agent nothing to act on, or null. */
export function lowSignalReason(msg: StaleCustomerMessage | null | undefined): string | null {
  if (!msg) return 'no_customer_message';
  const meta = (msg.metadata || {}) as Record<string, unknown>;
  if (isOwnTemplateRecord(meta)) return 'own_template_record';
  // The vision check already called this photo a greeting card (saved on the message).
  if (
    meta[GREETING_IMAGE_META_KEY] === true ||
    meta[IMAGE_CHECK_META_KEY] === 'greeting_or_forward'
  ) {
    return 'greeting_image';
  }
  if (meta.isReaction === true || meta.reaction || String(meta.messageType || '') === 'reaction') {
    return 'reaction';
  }
  const content = (msg.content || '').trim();
  const mediaType = resolveMediaType(content, {
    mediaType: typeof meta.mediaType === 'string' ? meta.mediaType : null,
  });
  const text = /^\[[a-z_ ]+\]$/i.test(content) ? '' : content;
  if (mediaType && !text) {
    if (['audio', 'ptt', 'voice', 'document'].includes(mediaType)) return null; // voice note / BOQ
    return mediaType === 'sticker' || mediaType === 'reaction' ? mediaType : 'media_without_caption';
  }
  if (META_FORM_TEXT.test(text)) return 'meta_form_text';
  if (isCtwaDefaultText(text)) return 'ctwa_default_text';
  if (isLowSignalCustomerMessage(text)) return 'greeting_or_emoji';
  if (isFestivalGreetingText(text)) return 'festival_greeting';
  if (isAckOnly(text)) return 'acknowledgement';
  return null;
}

/**
 * Owner rule (2026-11-02, widened 2026-11-10): the customer's last message is a greeting, a
 * forwarded festival wish, a greeting card, an emoji, sticker or reaction → no lead task at all.
 * Shared by the stale reminder and the silent-lead scanner.
 */
export const NO_TASK_LOW_SIGNAL: ReadonlySet<string> = new Set([
  'greeting_or_emoji',
  'festival_greeting',
  'greeting_image',
  'reaction',
  'sticker',
]);

export function decideStaleReminder(input: {
  chatLabels: unknown;
  stopLabels: string[];
  /** The customer's last non-internal message, or null when they never wrote. */
  lastCustomerMessage: StaleCustomerMessage | null;
  /** A person (or the AI) sent a real reply after that message — not a template / follow-up. */
  answeredAfterCustomer: boolean;
}): StaleReminderDecision {
  const stop = matchStopLabel(input.chatLabels, input.stopLabels);
  if (stop) return { create: false, reason: `stop_label:${stop}` };

  const msg = input.lastCustomerMessage;
  const meta = (msg?.metadata || {}) as Record<string, unknown>;
  const text = (msg?.content || '').trim();
  if (msg && !isOwnTemplateRecord(meta) && isDirectAsk(text) && !isCtwaDefaultText(text)) {
    return input.answeredAfterCustomer
      ? { create: true, priority: 'medium', reason: 'ask_answered' }
      : { create: true, priority: 'urgent', reason: 'ask_unanswered' };
  }
  const low = lowSignalReason(msg);
  // Owner rule (2026-11-02): a greeting, festival wish, emoji, sticker or reaction gets no task at all.
  if (low && NO_TASK_LOW_SIGNAL.has(low)) {
    return { create: false, reason: low };
  }
  if (low) return { create: true, priority: 'low', reason: low };
  return { create: true, priority: 'medium', reason: 'default' };
}

/**
 * Our outbound row that counts as answering the customer: a person's reply or the AI's own
 * reply — not a template, follow-up, holding message or an API mirror of our template.
 */
export function isRealAnswer(metadata: Record<string, unknown> | null | undefined): boolean {
  const m = (metadata || {}) as Record<string, unknown>;
  if (m.templateName || m.whatsappTemplateId || m.broadcast === true) return false;
  if (m.isFollowup === true || m.isEscalationHolding === true) return false;
  if (m.deliveryStatus === 'failed') return false;
  return true;
}
