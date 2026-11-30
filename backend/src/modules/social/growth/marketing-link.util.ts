import { randomInt } from 'crypto';

/**
 * Ref codes in tracked WhatsApp links ("ref P7K2Q"). No 0/O/1/I/L so a customer who retypes
 * one can't get it wrong; 5 characters = 28.6M codes, unique per database.
 */
export const REF_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
export const REF_LENGTH = 5;

export function newRefCode(): string {
  let code = '';
  for (let i = 0; i < REF_LENGTH; i++) {
    code += REF_ALPHABET[randomInt(REF_ALPHABET.length)];
  }
  return code;
}

/** "ref P7K2Q" / "Ref: p7k2q" / "(ref-P7K2Q)" anywhere in a message. */
const REF_IN_TEXT = new RegExp(
  `\\bref\\s*[:#-]?\\s*([${REF_ALPHABET}]{${REF_LENGTH}})\\b`,
  'i',
);

/** The ref code a customer's first message carries, if any (upper-cased). */
export function findRefCode(text: string | null | undefined): string | null {
  if (!text) return null;
  const match = REF_IN_TEXT.exec(text);
  if (!match) return null;
  const code = match[1].toUpperCase();
  // The case-insensitive match lets 'o'/'i'/'l' through as lower-case look-alikes; refuse them.
  return [...code].every((c) => REF_ALPHABET.includes(c)) ? code : null;
}

/** Digits only, the form wa.me wants (country code, no +). Null when it can't be a phone. */
export function waDigits(phone: string | null | undefined): string | null {
  const digits = (phone || '').replace(/\D/g, '');
  if (digits.length === 10) return `91${digits}`; // bare Indian mobile
  return digits.length >= 11 && digits.length <= 15 ? digits : null;
}

/** The chat a tracked link opens: the business's WhatsApp with a message that keeps the ref. */
export function whatsappRedirectUrl(
  phoneDigits: string,
  message: string,
  code: string,
): string {
  const text = `${message.trim()} (ref ${code})`;
  return `https://wa.me/${phoneDigits}?text=${encodeURIComponent(text)}`;
}

/** Default first message for a post link: short, natural, names the business. */
export function defaultLinkMessage(businessName: string | null): string {
  return businessName
    ? `Hi ${businessName}, I saw your post and would like to know more`
    : 'Hi, I saw your post and would like to know more';
}

/** "+91 98765 43210" for Indian numbers, "+<digits>" otherwise. */
export function displayPhone(digits: string): string {
  if (digits.length === 12 && digits.startsWith('91')) {
    return `+91 ${digits.slice(2, 7)} ${digits.slice(7)}`;
  }
  return `+${digits}`;
}

/** Room each channel leaves for the caption (the link is skipped rather than cut off). */
const CAPTION_LIMITS: Record<string, number> = {
  instagram: 2200,
  linkedin: 3000,
  youtube: 5000,
  facebook: 63206,
};

/**
 * The caption with a tracked "chat on WhatsApp" line. Instagram captions can't hold
 * clickable links, so there the number and the ref are written out. Returns the caption
 * unchanged when the line would push it over the channel's limit.
 */
export function withTrackedLink(
  caption: string,
  channel: string,
  link: { url: string; code: string; phoneDigits: string },
): string {
  const text = caption.trimEnd();
  const line =
    channel === 'instagram'
      ? `WhatsApp us on ${displayPhone(link.phoneDigits)} and mention ref ${link.code}`
      : `Chat with us on WhatsApp: ${link.url}`;
  const next = text ? `${text}\n\n${line}` : line;
  return next.length <= (CAPTION_LIMITS[channel] ?? 2200) ? next : caption;
}
