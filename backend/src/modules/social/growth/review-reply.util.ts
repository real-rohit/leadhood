import type { ReviewPhoto } from '../../../core/database/schema/marketing_growth.js';
import { messageText, scrubPersonal } from './inbox-questions.util.js';

/** Replies are read once the customer has been quiet this long (photo first, words later). */
export const REVIEW_QUIET_MS = 30 * 60_000;
/** Replies after this long are no longer tied to the request. */
export const REVIEW_REPLY_DAYS = 14;
/** Won deals older than this (past the delay) are never asked: switching on doesn't reach old customers. */
export const REVIEW_CATCHUP_DAYS = 7;
/** The same customer is asked at most once in this many days, whatever they buy. */
export const REVIEW_CUSTOMER_GAP_DAYS = 90;
/** Requests sent per org per hourly sweep. */
export const REVIEWS_PER_SWEEP = 20;
export const REVIEW_PHOTOS_PER_POST = 4;

const NO =
  /(\bno\b|\bnope\b|\bnot\b|\bdon['’]?t\b|\bnahi+n?\b|\bnhi\b|\bmat\b|नहीं|नही|मत)/i;
const YES =
  /(\byes\b|\byess+\b|\byeah\b|\bsure\b|\bshare\b|\bhaa+n\b|\bhan\b|हाँ|हां)/i;

/** Did the customer say we may share it? Any "no" wins over a "yes". */
export function saysYesToShare(text: string): boolean {
  if (!text.trim()) return false;
  if (NO.test(text)) return false;
  return YES.test(text);
}

export interface ReplyMessage {
  content: string;
  metadata: Record<string, unknown> | null;
}

export interface ReviewReply {
  /** The customer's words, personal details removed, without the bare "yes, share". */
  text: string;
  photos: ReviewPhoto[];
  consent: boolean;
}

const CONSENT_ONLY =
  /^[\s,.!]*(yes|yeah|sure|ok(ay)?|ha+n|ji|हाँ|हां)?[\s,.!]*(share|you can share|share it)?[\s,.!🙏👍]*$/iu;

export function readReviewReply(rows: ReplyMessage[]): ReviewReply {
  const words: string[] = [];
  const photos: ReviewPhoto[] = [];
  for (const row of rows) {
    const meta = row.metadata || {};
    const key = typeof meta.storageKey === 'string' ? meta.storageKey : '';
    const mime = typeof meta.mimeType === 'string' ? meta.mimeType : '';
    if (key && (meta.mediaType === 'image' || /^image\//i.test(mime))) {
      photos.push({
        storageKey: key,
        mimeType: mime || 'image/jpeg',
        fileName:
          typeof meta.fileName === 'string' && meta.fileName
            ? meta.fileName
            : `photo-${photos.length + 1}.jpg`,
      });
    }
    // Image captions arrive as the message text; bare media placeholders don't.
    const text = messageText(row.content).trim();
    if (
      text &&
      !/^\[(image|photo|video|audio|document|sticker)[^\]]*\]$/i.test(text)
    ) {
      words.push(text);
    }
  }
  const all = words.join('\n');
  const story = words
    .filter((w) => !CONSENT_ONLY.test(w))
    .map((w) => scrubPersonal(w))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 1000);
  return { text: story, photos, consent: saysYesToShare(all) };
}

/** Fill {first_name}, {business} and {product} in the owner's message. */
export function fillReviewMessage(
  message: string,
  values: {
    firstName: string | null;
    business: string | null;
    product: string | null;
  },
): string {
  return message
    .replace(/\{first_name\}/g, values.firstName || '')
    .replace(/\{business\}/g, values.business || 'us')
    .replace(/\{product\}/g, values.product || 'order')
    .replace(/\s+([,!?.])/g, '$1')
    .replace(/ {2,}/g, ' ')
    .trim();
}
