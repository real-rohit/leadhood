/**
 * Privacy filter for every outgoing trade message (CONTRACT.md "Privacy filter"). Customer and vendor
 * never learn each other: a message that carries a phone number, a wa.me link, an email, a GSTIN or
 * the other party's name / company / city is blocked (not rewritten), and photos flagged with a
 * watermark or contact details are dropped. Pure: no Nest, no database.
 */

export type PrivacyBlockReason = 'phone' | 'whatsapp_link' | 'email' | 'gstin' | 'party_name';

export interface PrivacyMedia {
  storageKey?: string;
  url?: string;
  messageId?: string;
  mediaType?: string;
  /** Quote / photo flags: watermark | contact_in_photo | … */
  flags?: string[];
}

export interface PrivacyCheckInput {
  text: string;
  /** The other party's name, company, contact name, city (only whole phrases of 3+ letters count). */
  blockedNames?: (string | null | undefined)[];
  media?: PrivacyMedia[];
}

export interface PrivacyCheckResult {
  ok: boolean;
  reasons: PrivacyBlockReason[];
  /** Which blocked name matched (for the event log, never sent anywhere). */
  matchedNames: string[];
  /** Photos that may go out (EXIF is stripped by the send service before upload). */
  media: PrivacyMedia[];
  /** Photos dropped because of a watermark / contact flag. */
  droppedMedia: number;
}

/** Media flags that keep a photo from ever being forwarded. */
export const BLOCKING_MEDIA_FLAGS = ['watermark', 'contact_in_photo'];

const WA_LINK = /\b(?:wa\.me|api\.whatsapp\.com|chat\.whatsapp\.com|whatsapp\.com\/send)\b/i;
const EMAIL = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i;
const GSTIN = /\b\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]\b/i;
/** 10+ digits, optionally split by single spaces / dashes / dots, optionally starting with + (phones). */
const LONG_DIGITS = /\+?\d(?:[\s.-]?\d){9,}/g;
/** +91 / 0091 followed by digits. */
const INDIA_PREFIX = /(?:\+|00)\s?91[\s-]?\d{4,}/;

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** True when the text contains something that looks like a phone number. */
export function hasPhoneNumber(text: string): boolean {
  if (INDIA_PREFIX.test(text)) return true;
  for (const m of text.match(LONG_DIGITS) ?? []) {
    const digits = m.replace(/\D/g, '');
    if (digits.length >= 10 && digits.length <= 15) return true;
  }
  return false;
}

/** Names worth matching: trimmed, 3+ letters, de-duplicated (case-insensitive). */
export function cleanBlockedNames(names: (string | null | undefined)[] = []): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of names) {
    const n = String(raw ?? '').trim().replace(/\s+/g, ' ');
    if (n.replace(/[^\p{L}]/gu, '').length < 3) continue;
    const k = n.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(n);
  }
  return out;
}

/** Whole-phrase, case-insensitive match (so "Ram" does not hit "Ramesh"). */
export function findNames(text: string, names: string[]): string[] {
  return names.filter((n) => new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRe(n)}($|[^\\p{L}\\p{N}])`, 'iu').test(text));
}

export function checkPrivacy(input: PrivacyCheckInput): PrivacyCheckResult {
  const text = String(input.text ?? '');
  const reasons: PrivacyBlockReason[] = [];
  if (WA_LINK.test(text)) reasons.push('whatsapp_link');
  if (hasPhoneNumber(text)) reasons.push('phone');
  if (EMAIL.test(text)) reasons.push('email');
  if (GSTIN.test(text)) reasons.push('gstin');
  const matchedNames = findNames(text, cleanBlockedNames(input.blockedNames));
  if (matchedNames.length) reasons.push('party_name');
  const media: PrivacyMedia[] = [];
  let droppedMedia = 0;
  for (const m of input.media ?? []) {
    if ((m.flags ?? []).some((f) => BLOCKING_MEDIA_FLAGS.includes(f))) droppedMedia++;
    else media.push(m);
  }
  return { ok: reasons.length === 0, reasons, matchedNames, media, droppedMedia };
}

/** One English line for the approvers / event log. */
export function privacyReasonLine(reasons: PrivacyBlockReason[]): string {
  const words: Record<PrivacyBlockReason, string> = {
    phone: 'a phone number',
    whatsapp_link: 'a WhatsApp link',
    email: 'an email address',
    gstin: 'a GSTIN',
    party_name: "the other party's name",
  };
  return reasons.map((r) => words[r]).join(', ');
}
