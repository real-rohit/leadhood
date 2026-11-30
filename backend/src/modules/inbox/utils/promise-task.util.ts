import {
  type BusinessHoursLike,
  businessMinutesBetween,
  msUntilBusinessMinutes,
} from './team-late-takeover.util.js';

/**
 * "Promise detected" task (owner request 31 Oct 2026).
 *
 * A team member writes "abhi bhejta hoon" / "rate bhejta" / "will send" to the customer and then
 * forgets. When a person on our side made such a promise in a chat and, within N business
 * minutes (60 by default), nobody (team or AI) sent a photo / video / document or a price
 * message in that chat, that member gets one high task:
 *   "You promised 'abhi bhejta hoon' at 4:12 PM — nothing sent yet" (English source text; the
 *   promise itself is quoted as written).
 * One open promise task per chat. Setting: followupPolicy.promiseTaskEnabled (default on) and
 * promiseTaskMinutes.
 *
 * Pure decision code — the reminder worker loads the facts and opens the task.
 */

/** Promise phrases: Hinglish, English and Devanagari. */
const PROMISE_PATTERNS: RegExp[] = [
  /\b(abhi|abi|aabhi|turant|jaldi)\s+(bhej|send|share)\w*/i,
  /\bbhej\s*(raha|rahi|rahe)\s*(hu|hoon|hun|hai|hain|h)?\b/i,
  /\bbhej(ta|ti|te)\s*(hu|hoon|hun|hai|hain|h)?\b/i,
  /\bbhej\s*(dunga|dungi|denge|deta|deti|dete|du|dun|doonga|doongi)\b/i,
  /\bsend\s*kar\s*(dunga|dungi|denge|deta|deti|dete|raha|rahi|rahe|du|dun)\b/i,
  /\bshare\s*kar\s*(dunga|dungi|denge|deta|deti|dete|raha|rahi|rahe|du|dun)\b/i,
  /\b(photo|photos|pic|pics|image|images|video|videos|rate|rates|price|quotation|quote|catalogue|catalog|details|location|pdf)\s+(abhi\s+)?(bhej|send|share)(ta|ti|te|unga|ungi|enge|ing|raha|rahi)?\b/i,
  /\b(i('| a)?m|we('| a)?re|i\s+will|we\s+will|i'll|we'll|will)\s+(be\s+)?(send|sending|share|sharing)\b/i,
  /\bsending\s+(you\s+)?(now|shortly|soon|in|the|photo|photos|rate|price|details|video|quotation)\b/i,
  /(भेज\s*रहा|भेजता|भेजती|भेज\s*दूंगा|भेज\s*दूँगा|भेज\s*देंगे|अभी\s*भेज)/,
];

/** "5 min mein" / "thodi der mein": a promise only when it is not about a visit or a call. */
const TIME_PROMISE_PATTERNS: RegExp[] = [
  /\b(\d{1,2})\s*(min|mins|minute|minutes|minat)\s*(mein|me|mai|main|in)\b/i,
  /\b(thodi|thoda|thori)\s*(der|time)\s*(mein|me|mai|main)\b/i,
  /(थोड़ी\s*देर\s*में|\d+\s*मिनट\s*में)/,
];

/**
 * Phrases that look like a promise but are not one, removed before matching:
 * - already done: "photo bhej diya", "send kar diye", "rate send kiya", "bhej chuka hoon";
 * - asking the customer: "photo bhej do", "aap bhej dijiye", "send karo", "share kijiye".
 */
const NOT_A_PROMISE: RegExp[] = [
  /\b(bhej|bhejh|send|share)\s*(kar|kr)?\s*(diya|diye|di|dia|diyaa|kiya|kiye|kia|ki|chuka|chuki|chuke)\b/gi,
  /\b(bhej|bhejh|send|share)\s*(kar|kr)?\s*(do|dijiye|dijie|dena|dein|de|karo|kro|kariye|kijiye|kijie|krdo)\b/gi,
  /\bbhej(o|iye|ie)\b/gi,
  /(भेज\s*(दिया|दिए|दी|चुका|चुकी|दो|दीजिए|दीजिये)|भेजो|भेजिए|भेजिये)/g,
];

/** A promise for another day ("kal tak bhej dunga") is not due within business minutes today. */
const LATER_DAY = /\b(kal|tomorrow|parso|parson|monday|tuesday|wednesday|thursday|friday|saturday|sunday|next week|agle hafte)\b|(कल|परसों)/i;

/** "10 min mein aa jaunga" / "5 min mein call karta hoon": a visit or a call, not something to send. */
const NOT_SENDING = /\b(aa|aata|aati|aaunga|aaungi|aaenge|pahunch\w*|call|phone|baat|milte|milta|nikal\w*)\b|(आ\s*रहा|आता|पहुँच|पहुंच|कॉल|फोन)/i;

/** The promise phrase in a team message (trimmed to ~80 chars), or null. */
export function detectSendPromise(text: string | null | undefined): string | null {
  const raw = String(text || '').replace(/\s+/g, ' ').trim();
  if (!raw || raw.length > 600) return null;
  // Questions to the customer ("kya main bhej du?") are not a promise.
  if (/\b(kya|should i|shall i)\b.*\?\s*$/i.test(raw)) return null;
  if (LATER_DAY.test(raw)) return null;
  const rest = NOT_A_PROMISE.reduce((t, re) => t.replace(re, ' '), raw);
  const sends = PROMISE_PATTERNS.some((re) => re.test(rest));
  const timed = TIME_PROMISE_PATTERNS.some((re) => re.test(rest));
  if (!sends && (!timed || NOT_SENDING.test(rest))) return null;
  return raw.length > 80 ? `${raw.slice(0, 77)}…` : raw;
}

const DELIVERY_MEDIA = new Set(['image', 'video', 'document', 'audio', 'gif', 'file', 'ptt']);

/**
 * A team message that keeps the promise: any photo / video / document (or a product card /
 * catalogue link), or a text with a price in it (₹ 120, Rs 95/sqft, 150 rs, rate 85).
 */
export function isPromiseDelivery(
  content: string | null | undefined,
  metadata?: Record<string, unknown> | null,
): boolean {
  const m = (metadata || {}) as Record<string, unknown>;
  if (m.deliveryStatus === 'failed') return false;
  const mediaType = String(m.mediaType || '').toLowerCase();
  if (mediaType && DELIVERY_MEDIA.has(mediaType)) return true;
  if (m.mediaUrl || m.storageKey || m.productId || m.productCard || m.catalogId) return true;
  const text = String(content || '');
  if (/^\[(image|video|document|file|pdf)\]/i.test(text.trim())) return true;
  if (/(₹|\brs\.?\s*\d|\binr\s*\d|\d\s*(rs|inr)\b|\d\s*(₹|\/-)|\d+\s*\/\s*(sq\.?\s*ft|sqft|ft|sft|sq)|per\s*(sq\.?\s*ft|sqft|sft|ft))/i.test(text)) {
    return true;
  }
  if (/\b(rate|price|bhav|daam|quotation)\b[^\n]{0,20}\d{2,}/i.test(text)) return true;
  if (/https?:\/\/\S+\.(pdf|jpe?g|png|mp4)\b/i.test(text)) return true;
  return false;
}

export type PromiseCheckDecision =
  | { action: 'wait'; waitMs: number }
  | { action: 'skip'; reason: string }
  | { action: 'create' };

export function decidePromiseCheck(input: {
  minutes: number;
  promiseAt: Date;
  now: Date;
  hours: Required<BusinessHoursLike>;
  timezone: string;
  /** A person on the team sent media / a price in the chat after the promise. */
  delivered: boolean;
  stoppedByLabel: boolean;
}): PromiseCheckDecision {
  if (input.delivered) return { action: 'skip', reason: 'delivered' };
  if (input.stoppedByLabel) return { action: 'skip', reason: 'stop_label' };
  const passed = businessMinutesBetween(input.promiseAt, input.now, input.hours, input.timezone);
  if (passed < input.minutes) {
    const waitMs = msUntilBusinessMinutes(input.now, input.minutes - passed, input.hours, input.timezone);
    return { action: 'wait', waitMs: Math.max(60_000, waitMs) };
  }
  return { action: 'create' };
}

/** "You promised 'abhi bhejta hoon' at 4:12 PM — nothing sent yet" */
export function promiseTaskTitle(promiseAt: Date, promiseText: string, timezone: string): string {
  let time: string;
  try {
    time = promiseAt.toLocaleTimeString('en-IN', {
      timeZone: timezone,
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    });
  } catch {
    time = promiseAt.toISOString().slice(11, 16);
  }
  const text = String(promiseText || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  return `You promised '${text}' at ${time.toUpperCase()} — nothing sent yet`;
}

/** Task description: who was promised what, and what to do now. */
export function promiseTaskDescription(leadName: string, promiseText: string): string {
  return (
    `You told ${leadName}: "${promiseText}". No photo, video, document or price has gone ` +
    'into the chat since. Send it now, or tell the customer when it will come.'
  );
}

/** Task source of promise tasks (kept out of the generic "one open task" flows). */
export const PROMISE_TASK_SOURCE = 'promise_check';

/** Emitted when a person on the team sends a customer-facing message (inbox or phone). */
export const TEAM_OUTBOUND_MESSAGE_EVENT = 'team.outbound_message';

export interface TeamOutboundMessageEvent {
  organizationId: string;
  conversationId: string;
  leadId: string | null;
  /** Team member who sent it; null when the phone sent it and we don't know who. */
  userId: string | null;
  messageId: string | null;
  content: string;
  metadata?: Record<string, unknown> | null;
  at: string;
}
