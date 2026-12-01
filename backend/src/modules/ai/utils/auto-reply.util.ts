import { sql, type SQL } from 'drizzle-orm';

/**
 * Inbound messages sent by the customer's own bot (WhatsApp Business greeting / away message,
 * shop welcome menus) are not a customer reply. They are saved and shown in the inbox, flagged
 * with `metadata.isAutoReply = true`, and every "did the customer reply?" check skips them: no AI
 * turn, no agent notification, no silent-lead / reply-while-paused task.
 *
 * Seen after the 9 Oct 2026 broadcast: 469 of 772 replying leads sent only messages like these.
 */
export const AUTO_REPLY_META_KEY = 'isAutoReply';

const AUTO_REPLY_PATTERNS: RegExp[] = [
  // "Thank you for contacting X! Please let us know how we can help you." (WhatsApp Business default)
  /\bthank(?:s|\s*you|u)?\s+(?:you\s+)?(?:so much\s+)?for\s+(?:contact(?:ing)?|reaching\s+out|reaching|messaging|connecting|getting\s+in\s+touch|writing\s+to|your\s+(?:message|msg|call|enquiry|inquiry))/i,
  // "We're unavailable right now, but will respond as soon as possible." (default away message)
  /\b(?:we|i)\s*(?:'re|’re|'m|’m|\s+are|\s+am)\s+(?:currently\s+)?(?:unavailable|not\s+available|away|out\s+of\s+(?:the\s+)?office|closed)\b/i,
  /\bunavailable\s+right\s+now\b/i,
  /\blet\s+us\s+know\s+how\s+we\s+(?:can|may)\s+(?:help|assist)/i,
  /\bhow\s+(?:can|may)\s+we\s+(?:help|assist)\s+you\b/i,
  /\bwe\s*(?:'ll|’ll|\s+will|\s+shall)\s+(?:get\s+back|respond|revert|reply|contact\s+you|call\s+you\s+back)/i,
  // "I will reply u soon Thank for contact to Suncity Stone Creation"
  /\b(?:i|we)\s*(?:'ll|’ll|\s+will|\s+shall)\s+reply\s+(?:to\s+)?(?:u|you)\s+(?:very\s+)?(?:soon|shortly|asap)\b/i,
  /\bwe\s+have\s+received\s+your\s+(?:message|enquiry|inquiry|query)/i,
  /\bour\s+(?:business|working|office)\s+hours\b/i,
  // …but not a person asking "Auto generated reply?"
  /\bauto[-\s]?(?:reply|response|generated)\b(?!\s*(?:reply|message|response)?\s*\?)|\bautomated\s+(?:message|reply|response)\b(?!\s*\?)/i,
  /\bthank(?:s|\s*you)?\s+for\s+choosing\b/i,
  /\byou\s*(?:'|’)?ve\s+reached\b/i,
  /^\W*greetings\s+from\b/i,
  /\bhow\s+(?:can|may)\s+i\s+(?:help|assist)\s+you\b/i,
  /\b(?:abhi|abi)\s+busy\b[^.?!]{0,40}\breply\b|\bjaldi\s+(?:hi\s+)?reply\b/i,
  // Hinglish / Hindi welcome & thanks-for-messaging bots
  /\baapka\s+(?:hardik\s+)?swagat\b|\bswagat\s+hai\b/i,
  /स्वागत/,
  /(?:मैसेज|संदेश|मेसेज)[^।]{0,60}धन्यवाद|धन्यवाद[^।]{0,60}(?:मैसेज|संदेश|मेसेज)/,
  /जल्द\s+से\s+जल्द\s+(?:आपसे\s+)?संपर्क/,
  /संपर्क\s+करने\s+के\s+लिए[^।]{0,30}धन्यवाद/,
];

/** "Welcome to …" opening a message ("🌟 Welcome 🌟 SANWRIYA STONES", "*Welcome to Greenspace*"). */
const WELCOME_OPENING = /^[^a-z0-9]{0,12}(?:(?:h+i+|hello|hey)[!,.\s]*)?(?:a\s+)?(?:warm\s+)?welcome\b[^a-z0-9]{0,12}(?:to\b)?/i;

/**
 * A reply about a specific earlier enquiry ("Aapne 13,000 sq ft Mansoon Black ke liye pucha tha")
 * or a stated requirement ("Greetings from V.B. Overseas. We are looking for Norwegian Granite")
 * is a person (or their assistant) — never treated as an auto-reply, whatever the opening.
 */
const REFERS_TO_ENQUIRY =
  /\b(?:we|i)\s+(?:are|am)\s+looking\s+for\b|\b(?:we|i)\s+have\s+(?:an?\s+)?(?:urgent\s+)?requirement\b|\b(?:we|i)\s+(?:need|require)\b|\b(?:you|aapne|apne)\s+(?:had\s+)?(?:asked|enquired|inquired|requested|pucha|poocha|puchha|maanga|manga)\b|\d[\d,.]*\s*(?:sq\.?\s*ft|sqft|square\s*f(?:ee|oo)t)/i;

/** True when a single inbound text looks like an automated business reply. */
export function looksLikeAutoReply(raw?: string | null): boolean {
  if (typeof raw !== 'string') return false;
  // WhatsApp inserts invisible marks (LRM, zero-width joiners) into names and Hindi words.
  const text = raw.replace(/[\u00AD\u200B-\u200F\u2060\uFEFF]/g, '').trim();
  if (!text || /^\[[a-z]+\]$/i.test(text)) return false; // media placeholders are not judged here
  if (REFERS_TO_ENQUIRY.test(text)) return false;
  if (WELCOME_OPENING.test(text)) return true;
  return AUTO_REPLY_PATTERNS.some((re) => re.test(text));
}

export function isAutoReplyMetadata(metadata: unknown): boolean {
  return (
    !!metadata &&
    typeof metadata === 'object' &&
    (metadata as Record<string, unknown>)[AUTO_REPLY_META_KEY] === true
  );
}

/**
 * A stored inbound message is the customer's bot: flagged at ingest, OR (for messages saved before
 * the flag existed, i.e. before 12 Oct 2026) its text matches the auto-reply patterns. Use this in
 * any path that re-reads old messages (startup backfills), where the flag alone misses history.
 */
export function isAutoReplyMessage(msg: {
  metadata?: unknown;
  content?: string | null;
}): boolean {
  return isAutoReplyMetadata(msg.metadata) || looksLikeAutoReply(msg.content);
}

/** Validate's reason says the customer's message needed no reply at all ("no reply should be sent"). */
const NO_REPLY_VERDICT =
  /\bno\s+(?:reply|response)\b|\b(?:not|never)\s+(?:require|need)s?\s+(?:a\s+)?(?:reply|response)\b|\bshould\s+not\s+(?:have\s+)?(?:been\s+)?(?:sent|send|replied|reply|respond)|\brequir\w*\s+no\s+(?:reply|response)\b|\bno\s+need\s+to\s+(?:reply|respond)\b/i;

/** Short closers only — "Ok thanks", "👍", "🙏", empty. A question or a real sentence is never skipped. */
const MAX_SILENT_ACK_LENGTH = 60;

/**
 * Validate blocked the draft because the customer's message (thanks / ok / emoji / empty) needs no
 * reply — the owner's "Auto-reply aur Thanks par jawab mat do" rule. The right outcome is silence:
 * no reply, no AI pause, no task. Before this, the block fell through to the escalation path and
 * opened an agent task for every "Ok thanks" (5 on 13–14 Oct 2026).
 */
export function validateSaysNoReplyNeeded(
  reason: string | null | undefined,
  customerMessage: string | null | undefined,
): boolean {
  if (!reason || !NO_REPLY_VERDICT.test(reason)) return false;
  const text = String(customerMessage || '').trim();
  return !text.includes('?') && text.length <= MAX_SILENT_ACK_LENGTH;
}

/** SQL: the message aliased `alias` is not a flagged auto-reply. */
export function notAutoReplySql(alias: string): SQL {
  return sql.raw(`COALESCE(${alias}.metadata->>'${AUTO_REPLY_META_KEY}', '') <> 'true'`);
}
