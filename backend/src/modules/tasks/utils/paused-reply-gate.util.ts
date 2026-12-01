import { matchStopLabel } from '../../inbox/ai-stop-labels/ai-stop-labels.service.js';

/**
 * Should a customer message in an AI-paused chat open (or bump) an agent task?
 *
 * Before this gate every inbound message in a paused chat made an urgent task, so
 * devotional "good morning" videos, a lone 🙏, and supplier promotions on chats the
 * team had already labelled Junk / Vendor all landed on the sales board (27 Oct 2026:
 * most of an agent's 30+ open tasks were these).
 *
 * Rules:
 * 1. The lead's customer type decides first (segment_playbooks.reply_task): ignore mode or
 *    `off` → no task; `low` / `normal` → a task of that priority even on a stop-labelled
 *    chat (a supplier type the team wants to hear from); `auto` → the rules below.
 * 2. A chat carrying an AI stop label (Junk, Invalid Number, Not Interested, Vendor…)
 *    gets no task — the label means "don't work this chat".
 * 3. Text that carries nothing (emoji only, a bare greeting / thanks) gets no task. Short
 *    answers ("yes", "ok", "haan ji") get one only when our newest outbound message (any kind,
 *    templates and follow-ups too) asked a question, asked to confirm or had quick-reply
 *    buttons, or when there is no outbound message (org setting ackTaskOnlyAfterQuestion, on by default);
 *    with the setting off they always get one.
 * 4. Media is judged on its caption first. With no useful caption, a photo or a
 *    video thumbnail goes to a vision check: the business's products / site / drawing / catalogue →
 *    task; good-morning, god, festival or meme forward → no task. Voice notes and
 *    documents always get a task. If the picture can't be checked, the task is made.
 */

/** Customer type setting for replies on an AI-off chat (segment_playbooks.reply_task). */
export type TypeReplyTask = 'auto' | 'off' | 'low' | 'normal';

/** Pause reason the AI writes when the lead's customer type is set to ignore. */
const IGNORE_TYPE_PAUSE = /customer type is set to ignore/i;

/** Media saved without a caption: "[Image]", "[Video]", "[Audio]", "[sticker]"… */
const MEDIA_PLACEHOLDER = /^\[[a-z_ ]+\]$/i;

/**
 * Default ignore words: greetings, thanks and devotional wishes that carry no requirement on
 * their own. Each org can replace this list (organizations.settings.pausedReplyIgnoreWords,
 * AI Orchestration screen / MCP update_paused_reply_ignore_words).
 * Answers ("yes", "no", "ok", "haan", "done") are NOT here: on a paused chat a person
 * is talking to the customer, and "Haan ji" can be the reply to "kal visit karoge?".
 */
export const DEFAULT_IGNORE_WORDS: readonly string[] = [
  'thanks', 'thank', 'thankyou', 'thx', 'ty', 'you', 'u', 'dhanyavad', 'dhanyawad', 'shukriya',
  'hi', 'hii', 'hiii', 'hello', 'helo', 'hey', 'namaste', 'namaskar', 'pranam', 'ram', 'radhe',
  'jai', 'jay', 'shri', 'shree', 'sri', 'siya', 'hare', 'krishna', 'mahadev', 'har', 'om',
  'good', 'morning', 'gm', 'night', 'gn', 'evening', 'afternoon', 'day', 'sir', 'bhai', 'ji',
  'nice', 'great', 'super', 'welcome', 'happy', 'diwali', 'holi', 'navratri',
  'dhanteras', 'wishes', 'wish', 'to', 'all', 'and', 'family', 'aapko', 'apko', 'subh', 'shubh',
  'suprabhat', 'prabhat', 'sat', 'akal', 'ramram', 'radheradhe',
  'जी', 'धन्यवाद', 'नमस्ते', 'जय', 'श्री', 'राम', 'राधे', 'सुप्रभात', 'शुभ', 'प्रभात',
];

const DEFAULT_IGNORE_SET = new Set(DEFAULT_IGNORE_WORDS);

/** One word per entry, lowercased, deduped; an entry with spaces adds each of its words. */
export function cleanIgnoreWords(raw: unknown): string[] {
  const out: string[] = [];
  for (const entry of Array.isArray(raw) ? raw : []) {
    if (typeof entry !== 'string') continue;
    for (const w of entry.toLowerCase().split(/[^\p{L}\p{M}]+/u)) {
      const v = w.slice(0, 40);
      if (v && !out.includes(v)) out.push(v);
    }
  }
  return out.slice(0, 500);
}

/** The org's saved list, or the default list when it never saved one. */
export function resolveIgnoreWords(saved: unknown): string[] {
  return Array.isArray(saved) ? cleanIgnoreWords(saved) : [...DEFAULT_IGNORE_WORDS];
}

/** Words that only pad a greeting. On their own ("ji", "sir") they are an answer, not a greeting. */
const FILLER_WORDS = new Set(['ji', 'जी', 'sir', 'bhai', 'you', 'u', 'to', 'all', 'and']);

/** True when the text has letters or digits in any script. */
const HAS_WORD = /[\p{L}\p{N}]/u;

/**
 * Words that make a wish say something we can act on (a need, a rate, a size, an order).
 * Stone words alone ("marble", "granite") are NOT here: shop cards are signed
 * "Sharma Marble House" / "Shree Vrindawan Stone Industries".
 */
const WORK_ASK_IN_WISH =
  /\b(sq\.?\s?ft|sqft|square\s*f(ee|oo)t|rate|price|quotation|quote|order|requirement|bhav|chahiye|kitna|catalog(ue)?|send|bhejo|bhejna)\b|रेट|भाव|चाहिए|कितना|ऑर्डर|भेजो|भेजना/i;

/** Festival / day wishes, in English, Hinglish and Hindi. */
const WISH_MARKERS: RegExp[] = [
  /\bhappy\s+(diwali|deepawali|dipawali|dhanteras|holi|navratri|dussehra|dasara|new\s*year|birthday|anniversary|independence\s*day|republic\s*day|lohri|pongal|onam|janmashtami|raksha\s*bandhan|bhai\s*dooj|govardhan|chhath|makar\s*sankranti|ganesh\s*chaturthi|christmas|eid)\b/i,
  /\b(diwali|deepawali|dipawali|dhanteras|holi|navratri|dussehra|eid|christmas|new\s*year)\s+(ki|ke|ka)?\s*(hardik\s*)?(shubh\s*kamna\w*|shubhkamna\w*|badhai|mubarak|wishes|greetings)\b/i,
  /\bshubh\s*(prabhat|ratri|sandhya|deepawali|diwali|dhanteras|somvar|mangalwar|budhwar|guruwar|shukrawar|shaniwar|ravivar)\b/i,
  /\b(eid|ramzan|ramadan)\s+mubarak\b/i,
  /\bhardik\s+(shubh\s*kamna\w*|shubhkamna\w*|badhai)\b/i,
  /\bseason'?s\s+greetings\b/i,
  /शुभकामना|शुभ\s*कामना|शुभ\s*प्रभात|सुप्रभात|शुभ\s*रात्रि|हार्दिक\s*बधाई|दीपावली|दिवाली|धनतेरस|नववर्ष|ईद\s*मुबारक|दीपोत्सव/,
];

/**
 * A forwarded festival / day wish ("Happy Diwali", a Sanskrit shloka with "दीपावली की हार्दिक
 * शुभकामनाएं", a shop's Dhanteras card text). Long text is fine — these cards often are — but a
 * question, or any word asking for stone, size, rate or an order, makes it a real message.
 */
export function isFestivalGreetingText(raw?: string | null): boolean {
  if (typeof raw !== 'string') return false;
  const text = raw.replace(/[­​-‏⁠﻿]/g, '').trim();
  if (!text || text.length > 1500) return false;
  if (/\?/.test(text)) return false;
  if (WORK_ASK_IN_WISH.test(text)) return false;
  return WISH_MARKERS.some((re) => re.test(text));
}

/**
 * A message that, on its own, gives the agent nothing to act on.
 * Product photos WITH a caption ("ye chahiye", "rate?") are not low-signal.
 */
export function isLowSignalCustomerMessage(
  raw?: string | null,
  ignoreWords: ReadonlySet<string> = DEFAULT_IGNORE_SET,
): boolean {
  if (typeof raw !== 'string') return true;
  const text = raw.replace(/[­​-‏⁠﻿]/g, '').trim();
  if (!text) return true;
  if (MEDIA_PLACEHOLDER.test(text)) return true;
  if (!HAS_WORD.test(text)) return true; // emoji / punctuation only
  if (text.length > 60) return false;
  if (/\?|\d/.test(text)) return false; // a question or a number is worth a look
  const words = text
    .toLowerCase()
    .split(/[^\p{L}\p{M}]+/u)
    .filter(Boolean);
  if (!words.length || words.length > 6) return false;
  return words.every((w) => ignoreWords.has(w)) && words.some((w) => !FILLER_WORDS.has(w));
}

/**
 * The paused-chat gate's own acknowledgement words: only bare "ok / yes / ji / theek hai".
 * Kept tight on purpose: "baad mein bataunga", "dekh lenge", "mil gaya" say something (a
 * promise, a receipt) and must still reach the agent. The stale-reminder priority keeps its
 * own wider list.
 */
const GATE_ACK_WORDS = new Set([
  'ok', 'okay', 'k', 'kk', 'ji', 'haan', 'han', 'ha', 'yes', 'yeah', 'yep', 'done', 'noted',
  'theek', 'thik', 'thk', 'hai', 'h', 'acha', 'accha', 'achha', 'sure', 'fine', 'alright', 'hmm',
  'ठीक', 'हाँ', 'हां', 'जी', 'ओके', 'है',
]);

/** Links in our message: a "?id=" inside a catalogue URL is not a question. */
const URL_PATTERN = /https?:\/\/\S+|www\.\S+/gi;

/**
 * Request / confirmation phrases in English, Hinglish and Devanagari. "confirm" alone is not
 * enough ("order confirm ho gaya" is a statement): it needs a request word after it. English
 * "can you / do you…" counts at the start of a sentence or before a request verb ("…sir, can
 * you share the photo"); "Thank you, can you believe it" is not an ask.
 */
const ASK_PATTERNS: RegExp[] = [
  /\b(batao|bataye|bataiye|bataye?n|btao|bta do|bata do|bata dijiye|bata dena)\b/i,
  /\b(confirm (karo|kare|karein|kariye|kijiye|kar do|kar dijiye|kar dena)|please confirm|pls confirm|plz confirm|kindly confirm|confirm please|confirm karenge|confirm kariyega)\b/i,
  /\b(kar dijiye|kar dijie|kar do ge|kar doge|kar dena|bhej dijiye|bhej do ge|bhej doge|bhejiye)\b/i,
  /\b(kya aap|kya ap|aap kab|ap kab|kab tak|kab aa|kab aaoge|kab aayenge|kitne baje|chalega|chalegi|theek rahega|thik rahega)\b/i,
  /(^|[.!;:\n]\s*)(shall i|should i|can you|could you|would you|will you|do you|are you|tell me)\b/i,
  /\b(shall i|should i|can you|could you|would you|will you|do you) (please |pls |kindly )?(send|share|confirm|tell|come|visit|call|check|book|give|let|need|want|like|have|prefer|finali[sz]e|approve)\b/i,
  /\b(let me know|please let me know|please share|please send|please tell)\b/i,
  /(बताइए|बताइये|बताओ|बताएं|बताएँ|बता दीजिए|कन्फर्म करें|कन्फर्म करो|कन्फर्म कीजिए|कन्फर्म कर दीजिए|पुष्टि करें|पुष्टि कीजिए|कर दीजिए|भेज दीजिए|क्या आप|कब तक|कब आ|चलेगा)/,
];

/**
 * Our message asked the customer something or asked them to confirm: it contains "?" (also
 * "？", "؟") outside a link, or carries a request phrase ("batao", "please confirm", "kya aap").
 */
export function isQuestionOrConfirmAsk(text: string | null | undefined): boolean {
  const t = String(text || '')
    .replace(URL_PATTERN, ' ')
    .replace(/[ \t]+/g, ' ')
    .trim();
  if (!t) return false;
  if (/[?？؟]/.test(t)) return true;
  return ASK_PATTERNS.some((re) => re.test(t));
}

/**
 * A customer text that is only an acknowledgement: no "?" or digit (a customer "ok?" or
 * "ok 5 baje" says something), short, and made only of the gate's acknowledgement words.
 */
export function isPlainAcknowledgement(text: string | null | undefined): boolean {
  const t = String(text || '').replace(/[\u00AD\u200B-\u200F\u2060\uFEFF]/g, '').trim();
  if (!t || t.length > 60 || /[?？؟\d]/.test(t)) return false;
  if (!/[\p{L}]/u.test(t)) return false;
  const words = t
    .toLowerCase()
    .split(/[^\p{L}\p{M}]+/u)
    .filter(Boolean);
  if (!words.length || words.length > 6) return false;
  return words.every((w) => GATE_ACK_WORDS.has(w));
}

/** Our newest outbound message, as the acknowledgement rule needs it. */
export interface LastOutboundForAck {
  text: string | null;
  /** A template / interactive message with quick-reply buttons: it asks for a tap. */
  hasQuickReply?: boolean;
}

/** A button list carries a quick reply ("Yes" / "Call me" buttons). */
export function hasQuickReplyButton(buttons: unknown): boolean {
  if (!Array.isArray(buttons)) return false;
  return buttons.some((b) => {
    if (typeof b === 'string') return !!b.trim();
    const type = String((b as Record<string, unknown> | null)?.type || '').toUpperCase().replace(/[\s-]/g, '_');
    return type === 'QUICK_REPLY' || type === 'REPLY';
  });
}

/**
 * Did our newest outbound message ask something? No outbound message at all → true (we
 * can't tell, so the task is made).
 */
export function outboundAskedSomething(last: LastOutboundForAck | null | undefined): boolean {
  if (!last) return true;
  if (last.hasQuickReply) return true;
  return isQuestionOrConfirmAsk(last.text);
}

/** organizations.settings.ackTaskOnlyAfterQuestion: on unless the org switched it off. */
export function resolveAckTaskOnlyAfterQuestion(saved: unknown): boolean {
  return saved !== false;
}

/** Decision reason: the customer only acknowledged and our last message asked nothing. */
export const ACK_WITHOUT_QUESTION = 'ack_without_question';

export type PausedReplyDecision =
  | { create: true; priority: 'urgent' | 'low'; reason?: string }
  | { create: false; reason: string };

/** What the gate needs to know about the inbound media, if the message is media. */
export interface InboundMediaInfo {
  /** image | video | audio | document | sticker | … (metadata.mediaType / normalized type) */
  mediaType?: string | null;
  /** Something the vision model can look at: data: URL thumbnail or a stable http(s) media URL. */
  imageRef?: string | null;
  /** Our own stored copy of an image (after media ingest). */
  storageKey?: string | null;
  /** Media download still running: the picture will exist shortly. */
  pending?: boolean;
}

/** Vision verdict for a photo / video thumbnail. */
export type InboundImageKind = 'work_related' | 'greeting_or_forward' | 'other';

/** Decision reason: wait for the media download, then decide. Not a skip. */
export const AWAITING_MEDIA = 'awaiting_media';

/** Kinds of media that are always worth an agent's look, whatever they show. */
const ALWAYS_TASK_MEDIA = new Set(['audio', 'ptt', 'voice', 'document']);
/** Kinds of media that never carry an enquiry on their own. */
const NEVER_TASK_MEDIA = new Set(['sticker', 'reaction']);
/** Kinds of media the vision model can judge from a picture. */
const LOOKABLE_MEDIA = new Set(['image', 'video', 'gif']);

/** Media type from metadata, or from a caption-less placeholder like "[Video]". */
export function resolveMediaType(content?: string | null, media?: InboundMediaInfo): string | null {
  const fromMeta = (media?.mediaType || '').trim().toLowerCase();
  if (fromMeta) return fromMeta;
  const m = MEDIA_PLACEHOLDER.exec((content || '').trim());
  return m ? (content || '').trim().slice(1, -1).trim().toLowerCase() : null;
}

/**
 * Rules 1–2 (labels, ignored type) plus the message rule. A media message is judged on its
 * caption first; a media message with no useful caption returns `needsImageCheck` for an
 * image / video the caller can show to a vision model. Anything uncertain creates the task.
 */
export function decidePausedReplyTask(input: {
  chatLabels: unknown;
  stopLabels: string[];
  pauseReason?: string | null;
  lastCustomerMessage?: string | null;
  media?: InboundMediaInfo;
  /** The org's ignore words (resolveIgnoreWords); the default list when omitted. */
  ignoreWords?: string[];
  /** The lead's customer type setting; `auto` when untyped. */
  typeReplyTask?: TypeReplyTask;
  /**
   * Org setting ackTaskOnlyAfterQuestion (owner decision 2026-11-03): an acknowledgement only
   * opens a task when our newest outbound message asked a question. Off / omitted = old rule.
   */
  ackTaskOnlyAfterQuestion?: boolean;
  /**
   * Our newest outbound message of any kind (agent, AI, template, follow-up, broadcast; not a
   * failed send or internal note). Null / omitted = none found → the task is made.
   */
  lastOutbound?: LastOutboundForAck | null;
}): PausedReplyDecision & { needsImageCheck?: boolean } {
  const ignore = input.ignoreWords ? new Set(input.ignoreWords) : DEFAULT_IGNORE_SET;
  const labels = Array.isArray(input.chatLabels) ? input.chatLabels : [];
  const typeSetting = input.typeReplyTask ?? 'auto';

  if (input.pauseReason && IGNORE_TYPE_PAUSE.test(input.pauseReason)) {
    return { create: false, reason: 'customer_type_ignored' };
  }
  if (typeSetting === 'off') return { create: false, reason: 'customer_type_off' };

  const stopLabel = matchStopLabel(labels, input.stopLabels);
  const typeWantsTask = typeSetting === 'low' || typeSetting === 'normal';
  if (stopLabel && !typeWantsTask) {
    return { create: false, reason: `stop_label:${stopLabel}` };
  }

  const yes: PausedReplyDecision =
    typeSetting === 'low'
      ? { create: true, priority: 'low', reason: 'customer_type_low' }
      : { create: true, priority: 'urgent' };

  const content = input.lastCustomerMessage;
  const mediaType = resolveMediaType(content, input.media);

  if (!mediaType) {
    if (isLowSignalCustomerMessage(content, ignore)) return { create: false, reason: 'low_signal_message' };
    if (
      input.ackTaskOnlyAfterQuestion &&
      isPlainAcknowledgement(content) &&
      !outboundAskedSomething(input.lastOutbound)
    ) {
      return { create: false, reason: ACK_WITHOUT_QUESTION };
    }
    return yes;
  }

  // Media: read the caption first. A real caption ("ye chahiye", "rate?") is enough.
  const caption = MEDIA_PLACEHOLDER.test((content || '').trim()) ? '' : (content || '').trim();
  if (caption && !isLowSignalCustomerMessage(caption, ignore)) return yes;

  if (ALWAYS_TASK_MEDIA.has(mediaType)) return yes; // voice note, BOQ / drawing PDF
  if (NEVER_TASK_MEDIA.has(mediaType)) return { create: false, reason: 'low_signal_message' };
  if (LOOKABLE_MEDIA.has(mediaType)) {
    const canLook = !!input.media?.imageRef || (mediaType === 'image' && !!input.media?.storageKey);
    if (canLook) return { ...yes, needsImageCheck: true };
    // Picture not downloaded yet: decide when media ingest finishes (see onInboundMediaSettled).
    if (input.media?.pending) return { create: false, reason: AWAITING_MEDIA };
  }
  // Nothing to look at (media not downloaded yet, unknown type): never drop a possible enquiry.
  return yes;
}

/** Apply the vision verdict to a decision that asked for an image check. */
export function applyImageVerdict(
  decision: PausedReplyDecision,
  kind: InboundImageKind | null,
): PausedReplyDecision {
  if (!decision.create) return decision;
  if (kind === 'greeting_or_forward') return { create: false, reason: 'greeting_image' };
  return { create: true, priority: decision.priority, reason: decision.reason };
}

/**
 * One message of the customer's latest burst, judged for "is this burst only greeting cards?"
 * (AI-active chats: a good-morning / god / festival card must get no reply, no photo-search).
 * - `real`: something the AI must answer — any text message (a bare "hi" from a new lead still
 *   gets a reply), a caption with content, a voice note / document, or media we can't look at.
 * - `skip`: carries nothing on its own (sticker, reaction) — neither a greeting nor an enquiry.
 * - `look`: a caption-less photo / video thumbnail the vision check must call a greeting.
 */
export type GreetingBurstItem = 'real' | 'skip' | 'look';

export function greetingBurstItem(
  content: string | null | undefined,
  media: InboundMediaInfo | undefined,
  ignoreWords?: string[],
): GreetingBurstItem {
  const ignore = ignoreWords ? new Set(ignoreWords) : DEFAULT_IGNORE_SET;
  const mediaType = resolveMediaType(content, media);
  if (!mediaType) return 'real';
  const caption = MEDIA_PLACEHOLDER.test((content || '').trim()) ? '' : (content || '').trim();
  // A festival-wish caption (a Diwali shloka under a card) is not a real message: the photo still
  // goes to the vision check below, which decides greeting or work.
  if (
    caption &&
    !isLowSignalCustomerMessage(caption, ignore) &&
    !isFestivalGreetingText(caption)
  ) {
    return 'real';
  }
  if (NEVER_TASK_MEDIA.has(mediaType)) return 'skip';
  if (!LOOKABLE_MEDIA.has(mediaType)) return 'real';
  const canLook = !!media?.imageRef || (mediaType === 'image' && !!media?.storageKey);
  return canLook ? 'look' : 'real';
}

/** messages.metadata flag: a greeting card the AI deliberately did not answer. */
export const GREETING_IMAGE_META_KEY = 'greetingImage';

/** What the vision check is told about the business (from its business profile). */
export interface ImageCheckBusiness {
  companyName?: string | null;
  industry?: string | null;
  description?: string | null;
}

/**
 * Prompt for the vision check. No industry words here: what counts as "work" comes from the
 * org's business profile (industry + description), so a sanitary or furniture business gets
 * its own products judged.
 */
export function buildInboundImagePrompt(business?: ImageCheckBusiness | null): string {
  const clean = (v?: string | null, max = 400) => (v || '').replace(/\s+/g, ' ').trim().slice(0, max);
  const name = clean(business?.companyName, 120);
  const industry = clean(business?.industry, 120);
  const description = clean(business?.description);
  const who = [
    `A customer of ${name || 'a business'}${industry ? ` (industry: ${industry})` : ''} sent this photo on WhatsApp.`,
    description ? `What the business does: ${description}` : '',
  ]
    .filter(Boolean)
    .join(' ');
  return [
    who,
    'Classify what it shows. Reply in JSON with "kind" and "reason".',
    'kind = "work_related" when it could be about buying from or working with this business:',
    'its products or materials, something similar from another seller, a site, room or building',
    'where such work is needed, a drawing / plan / measurement, a catalogue, a price list, a bill,',
    'or a screenshot with a requirement — anything a salesperson should look at.',
    'kind = "greeting_or_forward" ONLY when it is clearly a forwarded wish: good morning / good night',
    'cards, god / deity images, festival wishes, quotes, memes, "aaj ke darshan" style posts.',
    'Read the text written on the image first: words like Good Morning, Shubh Prabhat, शुभ प्रभात,',
    'सुप्रभात, Happy Monday…Sunday, Jai Shree Ram, a festival name or a date on a decorated card',
    'mean "greeting_or_forward", even when the background looks like a product, gold or a temple.',
    'A real photo of a temple, house or room is "work_related", not a greeting.',
    'kind = "other" for anything else. When unsure, choose "work_related".',
  ].join(' ');
}

/** messages.metadata key holding the vision verdict for an inbound photo / video. */
export const IMAGE_CHECK_META_KEY = 'pausedReplyImageCheck';
/** messages.metadata key holding the vision model's few words on what the photo shows. */
export const IMAGE_NOTE_META_KEY = 'pausedReplyImageNote';

/** Media facts from a saved message's metadata (see conversation.resolver inbound save). */
export function mediaInfoFromMetadata(metadata: unknown): InboundMediaInfo | undefined {
  if (!metadata || typeof metadata !== 'object') return undefined;
  const m = metadata as Record<string, unknown>;
  const mediaType = typeof m.mediaType === 'string' ? m.mediaType : null;
  if (!mediaType) return undefined;
  const thumb = typeof m.thumbnailDataUrl === 'string' ? m.thumbnailDataUrl : null;
  const url = typeof m.mediaUrl === 'string' && /^https?:\/\//i.test(m.mediaUrl) ? m.mediaUrl : null;
  const isImage = mediaType.toLowerCase() === 'image';
  // A video's own URL / file is not a picture: only its thumbnail can be looked at.
  const imageRef = (isImage ? url : null) || thumb;
  const storageKey = isImage && typeof m.storageKey === 'string' ? m.storageKey : null;
  return { mediaType, imageRef, storageKey, pending: m.mediaIngestPending === true };
}

/** Emitted by media ingest when an inbound message's media is stored, skipped or failed. */
export const INBOUND_MEDIA_SETTLED_EVENT = 'inbound_media.settled';
/**
 * Emitted by the inbound pipeline (message-processing) when a customer TEXT message (no media) is
 * saved, AI on or off. Payload: { organizationId, conversationId, messageId }.
 */
export const INBOUND_TEXT_SAVED_EVENT = 'inbound_text.saved';
/** Redis key prefix (per conversation) for a task decision waiting on a media download. */
export const MEDIA_DEFER_KEY = 'paused_reply_media_defer';
/** Safety net only: the sweep below finishes every parked decision long before this. */
export const MEDIA_DEFER_TTL_SECONDS = 6 * 60 * 60;
/** Redis hash: conversationId → when its decision was parked (ms). Read by the sweep. */
export const MEDIA_DEFER_INDEX_KEY = 'paused_reply_media_defer_index';
/** A download still not settled after this long: make the task anyway (never drop an enquiry). */
export const MEDIA_DEFER_MAX_WAIT_MS = 30 * 60 * 1000;
