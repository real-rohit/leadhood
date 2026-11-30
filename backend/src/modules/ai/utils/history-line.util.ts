/**
 * The one "what this stored row says" renderer for every AI reader except the summariser (which
 * keeps messageText so existing summaries and specs do not change).
 *
 * Before this each reader rendered rows its own way: the reply engine passed the AI's own earlier
 * replies as raw JSON (message + image URLs + captions), customer photos as "[Image]" and voice
 * notes without their transcript; the brief, drafts and the follow-up polish each had another
 * variant. Here: JSON {message} unwrapped, voice transcript attached, the AI's own sent photos
 * reduced to product names, media named (what the paused-reply vision check saw), never a URL.
 */
import { messageText } from './memory-input.util.js';
import { parseOutboundMessageContent } from '../../inbox/utils/parse-outbound-content.util.js';
import { stripHomeCurrencyFromCaption } from '../../products/export-price.util.js';
import { IMAGE_NOTE_META_KEY, resolveMediaType } from '../../tasks/utils/paused-reply-gate.util.js';

export const MAX_HISTORY_LINE_CHARS = 600;
/** The customer's current turn is never clipped to a history line: a long voice note or a pasted list reaches the model whole. */
export const MAX_CURRENT_TURN_CHARS = 6000;
export const MAX_SENT_PHOTO_NAMES = 6;
/** Longest stored name per sent photo (metadata.sentProductNames). */
export const MAX_SENT_PHOTO_NAME_CHARS = 40;

/**
 * Names of the photos a reply sent, for metadata.sentProductNames: a product photo's caption is its
 * product name, but a model-written caption carries a price ("Black Granite - ₹185/sqft") and a
 * marketing caption is a sentence — the price is stripped (a stale rate must not be re-quoted from
 * the history line) and each entry capped at MAX_SENT_PHOTO_NAME_CHARS.
 */
export function sentPhotoNames(images: Array<{ caption?: unknown; productName?: unknown } | null | undefined>): string[] {
  const out: string[] = [];
  for (const i of images || []) {
    const name =
      typeof i?.productName === 'string' && i.productName.trim()
        ? i.productName.trim()
        : stripHomeCurrencyFromCaption(String(i?.caption || '')).trim();
    if (!name) continue;
    const short = name.length > MAX_SENT_PHOTO_NAME_CHARS ? `${name.slice(0, MAX_SENT_PHOTO_NAME_CHARS - 1)}…` : name;
    if (!out.includes(short)) out.push(short);
    if (out.length >= 8) break;
  }
  return out;
}

export interface HistoryLineOpts {
  /** Longest rendered line; MAX_HISTORY_LINE_CHARS for older history, MAX_CURRENT_TURN_CHARS for the current customer turn. */
  maxChars?: number;
  /** Keep URLs as written (a product link's slug carries the name) instead of "[link]". */
  keepUrls?: boolean;
}

export interface HistoryRow {
  senderType: string;
  content: unknown;
  metadata?: Record<string, any> | null;
  isInternal?: boolean | null;
}

const PLACEHOLDER_RE = /^\[[a-z_ ]+\]$/i;
const URL_RE = /https?:\/\/\S+/g;

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);

const MEDIA_TAG: Record<string, string> = {
  image: '[Photo]',
  video: '[Video]',
  gif: '[GIF]',
  sticker: '[Sticker]',
};

function mediaKind(mt: string | null): 'image' | 'video' | 'gif' | 'audio' | 'document' | 'sticker' | null {
  if (!mt) return null;
  const t = mt.toLowerCase();
  if (t === 'image' || t.startsWith('image/')) return 'image';
  if (t === 'video' || t.startsWith('video/')) return 'video';
  if (t === 'gif') return 'gif';
  if (t === 'audio' || t === 'ptt' || t === 'voice' || t.startsWith('audio/')) return 'audio';
  if (t === 'document' || t === 'application/pdf' || t.startsWith('application/')) return 'document';
  if (t === 'sticker') return 'sticker';
  return null;
}

/** Our side of the chat: `{message, images, documents}` → text + "[sent photos: …]". */
function outboundLine(raw: string, text: string, metadata: Record<string, any>): string {
  const { parsedPayload } = parseOutboundMessageContent(raw);
  const parts: string[] = [];
  if (text) parts.push(text);
  if (parsedPayload) {
    const images = Array.isArray(parsedPayload.images) ? parsedPayload.images : [];
    const fromMeta = Array.isArray(metadata.sentProductNames)
      ? (metadata.sentProductNames as unknown[]).map((n) => String(n || '').trim()).filter(Boolean)
      : [];
    const names = fromMeta.length
      ? [...new Set(fromMeta)]
      : [
          ...new Set(
            images
              .map((i: any) => (i && typeof i === 'object' ? String(i.caption || '').trim() : ''))
              .filter(Boolean),
          ),
        ];
    if (names.length) {
      const shown = names.slice(0, MAX_SENT_PHOTO_NAMES);
      const more = names.length - shown.length;
      parts.push(`[sent photos: ${shown.join(', ')}${more > 0 ? `, +${more} more` : ''}]`);
    } else if (images.length) {
      parts.push(`[sent ${images.length} photo(s)]`);
    }
    const docs = Array.isArray(parsedPayload.documents) ? parsedPayload.documents.length : 0;
    if (docs) parts.push(`[sent ${docs} document(s)]`);
  }
  const material =
    metadata.decisionTrace?.marketingMaterial?.name ?? metadata.marketingMaterial?.name ?? null;
  if (typeof material === 'string' && material.trim()) parts.push(`[sent: ${material.trim()}]`);
  return parts.join(' ');
}

/** The customer's side: a bare media placeholder becomes a named tag with what the vision check saw. */
function customerLine(raw: string, text: string, metadata: Record<string, any>): string {
  const mt = resolveMediaType(raw, { mediaType: metadata.mediaType });
  const kind = mediaKind(mt);
  const hasTranscript = typeof metadata.transcript === 'string' && metadata.transcript.trim();
  let out = text;
  if (PLACEHOLDER_RE.test(raw.trim()) && !hasTranscript) {
    if (kind === 'image' || kind === 'video' || kind === 'gif') {
      const note =
        typeof metadata[IMAGE_NOTE_META_KEY] === 'string' ? String(metadata[IMAGE_NOTE_META_KEY]).trim() : '';
      out = `${MEDIA_TAG[kind]}${note ? `: ${note}` : ''}`;
    } else if (kind === 'audio' || raw.trim().toLowerCase() === '[audio]') {
      out =
        typeof metadata.transcriptionError === 'string' && metadata.transcriptionError
          ? '[Voice note: could not be transcribed]'
          : metadata.mediaIngestPending === true
            ? '[Voice note: not transcribed yet]'
            : '[Voice note]';
    } else if (kind === 'document') {
      const name = typeof metadata.fileName === 'string' ? metadata.fileName.trim() : '';
      out = `[Document${name ? `: ${name}` : ''}]`;
    } else if (kind === 'sticker') {
      out = '[Sticker]';
    } else {
      out = text || raw.trim();
    }
  } else if (text && !PLACEHOLDER_RE.test(raw.trim()) && (kind === 'image' || kind === 'video' || kind === 'gif')) {
    // A real caption: keep it and prefix the media tag.
    out = `${MEDIA_TAG[kind]} ${text}`;
  }
  if (metadata.shareUrl) out = `${out} [shared post]`.trim();
  return out;
}

/**
 * JSON {message} unwrapped, voice transcript attached, the AI's own sent photos reduced to product
 * names, media named, never a URL. Clipped to MAX_HISTORY_LINE_CHARS unless `opts` says otherwise
 * (the reply engine passes the current customer turn whole, URLs kept).
 */
export function historyLineText(m: HistoryRow, opts: HistoryLineOpts = {}): string {
  const raw = typeof m.content === 'string' ? m.content : '';
  const metadata = (m.metadata || {}) as Record<string, any>;
  const text = messageText(raw, metadata);
  let out: string;
  if (m.senderType === 'customer') {
    out = customerLine(raw, text, metadata);
  } else if (raw.trim().startsWith('{')) {
    out = outboundLine(raw, text, metadata);
  } else {
    out = text;
    const material =
      metadata.decisionTrace?.marketingMaterial?.name ?? metadata.marketingMaterial?.name ?? null;
    if (typeof material === 'string' && material.trim()) out = `${out} [sent: ${material.trim()}]`.trim();
  }
  if (!opts.keepUrls) out = out.replace(URL_RE, '[link]');
  out = out.replace(/\s+/g, ' ').trim();
  return clip(out, opts.maxChars ?? MAX_HISTORY_LINE_CHARS);
}

/**
 * The customer's burst text with voice-note transcripts unwrapped, for the opt-out check — a
 * spoken "STOP" opts out like a typed one.
 */
export function optOutProbeText(content: string | null | undefined): string {
  return String(content || '')
    .split('\n')
    .map((l) => l.replace(/^\[voice note: "([\s\S]*)"\]$/, '$1'))
    .join('\n');
}

/** Prefix on a chat line a person on the team sent by hand (web, app or their own phone). */
export const TEAM_REPLY_MARKER = '[Team reply]';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * True when a stored outbound row was typed by a team member, not written by the AI. Both are
 * sender_type "user"; the AI's rows carry sentBy "system_agent" / "system", a person's rows carry
 * their user id. Without this the reply model took a human's answer for its own and "corrected"
 * it (prod 2026-11-19: it retracted the team's AI-credits answer to a prospect).
 */
export function isTeamSentRow(m: { senderType?: string | null; metadata?: unknown }): boolean {
  if (m.senderType !== 'user') return false;
  const meta = (m.metadata || {}) as Record<string, unknown>;
  if (meta.isCallRecording) return false;
  return typeof meta.sentBy === 'string' && UUID_RE.test(meta.sentBy);
}
