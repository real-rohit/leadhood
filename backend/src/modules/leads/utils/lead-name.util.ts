/**
 * Lead display-name helpers.
 * Profile name first when it looks like a real person; AI/chat can upgrade
 * placeholders, mojibake, and business/shop WA display names.
 */

/** Used when a lead is first created from an outbound (fromMe) WhatsApp message. */
export const OUTBOUND_LEAD_PLACEHOLDER_NAME = 'WhatsApp Contact';

const PLACEHOLDER_LEAD_NAMES = new Set([
  'new lead',
  'whatsapp contact',
  'unknown',
  'null',
  'undefined',
  'customer',
  'user',
  'guest',
  'unnamed',
  'unnamed customer',
  'no name',
  // Evolution/Baileys quirks — never customer identity
  'você',
  'voce',
  'you',
]);

const BUSINESS_NAME_RE =
  /\b(pvt\.?|ltd\.?|llp|inc\.?|llc|co\.|company|traders?|trading|enterprise|industries|marble|granite|stone|tiles?|sanitary|hardware|motors?|electronics|store|shop|agency|solutions|services|group|international|exports?|imports?|fabricat|minerals?|quarry|ceramics?)\b/i;

/**
 * Repair classic UTF-8→Latin-1→UTF-8 mojibake (e.g. Devanagari showing as à¤…).
 */
export function repairMojibakeName(
  name: string | null | undefined,
): string | null {
  if (name == null) return null;
  const trimmed = name.trim();
  if (!trimmed) return null;

  if (!hasMojibakeArtifacts(trimmed)) return trimmed;

  try {
    const bytes = Uint8Array.from(trimmed, (c) => c.charCodeAt(0) & 0xff);
    const decoded = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    if (
      decoded &&
      decoded !== trimmed &&
      !decoded.includes('\uFFFD') &&
      (!hasMojibakeArtifacts(decoded) ||
        /[\u0900-\u097F]/.test(decoded))
    ) {
      return decoded.trim() || trimmed;
    }
  } catch {
    /* keep original */
  }
  return trimmed;
}

export function hasMojibakeArtifacts(name: string): boolean {
  return /à¤|Ã[\x80-\xbf]|Â[\x80-\xbf]|[\u0080-\u009F]/.test(name);
}

export function isPlaceholderLeadName(
  name: string | null | undefined,
): boolean {
  if (name == null) return true;
  const trimmed = name.trim();
  if (!trimmed) return true;
  if (PLACEHOLDER_LEAD_NAMES.has(trimmed.toLowerCase())) return true;
  if (trimmed.startsWith('Messenger User')) return true;
  if (trimmed.startsWith('Instagram User')) return true;
  // Phone-only "names" from channel push junk
  if (/^[\d+\-\s()]{6,}$/.test(trimmed)) return true;
  // F4: an email, a phone with a stray letter or a link is not a name ("Namaste rabi@x.com ji").
  if (looksLikeContactNotName(trimmed)) return true;
  return false;
}

/**
 * F4: an email ("rabidhas2016@gmail.Com"), a phone written with symbols or a letter ("~ 98290 12345",
 * "Ph 9829012345") or a link ("www.shop.in", "https://…") — never a person's name.
 */
export function looksLikeContactNotName(name: string | null | undefined): boolean {
  const s = String(name ?? '').trim();
  if (!s) return false;
  if (/[^@\s]+@[^@\s]+\.[a-z]{2,}/i.test(s)) return true;
  if (/(https?:\/\/|www\.)/i.test(s)) return true;
  if (/\.(com|in|net|org|co|io)(\/|\s|$)/i.test(s)) return true;
  const digits = s.replace(/\D/g, '');
  if (digits.length >= 7 && digits.length / s.replace(/\s/g, '').length > 0.6) return true;
  return false;
}

/**
 * True when the string looks like a person's name (not shop/business/mojibake).
 */
export function looksLikeRealPersonName(
  name: string | null | undefined,
): boolean {
  const repaired = repairMojibakeName(name);
  if (!repaired || isPlaceholderLeadName(repaired)) return false;
  if (hasMojibakeArtifacts(repaired)) return false;
  if (repaired.length > 50) return false;
  if (BUSINESS_NAME_RE.test(repaired)) return false;
  if (/[&@|/\\]/.test(repaired)) return false;
  if (!/[a-zA-Z\u0900-\u097F]/.test(repaired)) return false;

  const words = repaired.split(/\s+/).filter(Boolean);
  if (words.length === 0 || words.length > 5) return false;

  // Reject strings that are mostly digits
  const letterCount = (repaired.match(/[a-zA-Z\u0900-\u097F]/g) || []).length;
  if (letterCount < 2) return false;

  return true;
}

/** Placeholder, mojibake, or business/shop display — safe to overwrite with a person name. */
export function isUnreliableLeadName(
  name: string | null | undefined,
): boolean {
  if (isPlaceholderLeadName(name)) return true;
  const repaired = repairMojibakeName(name);
  if (!repaired) return true;
  return !looksLikeRealPersonName(repaired);
}

/**
 * Normalize WhatsApp profile name; returns null for empty/placeholder/business/mojibake.
 */
export function sanitizeWhatsAppProfileName(
  name: string | null | undefined,
): string | null {
  const repaired = repairMojibakeName(name);
  if (!repaired || isPlaceholderLeadName(repaired)) return null;
  if (!looksLikeRealPersonName(repaired)) return null;
  return repaired;
}

/**
 * Inbox/lead display name from WA profile — allows shop/business display names
 * (e.g. "Hyd Sb granite") so the conversation isn't blank/"Private Buyer".
 * Still rejects placeholders, phones, and mojibake.
 */
export function sanitizeWhatsAppDisplayName(
  name: string | null | undefined,
): string | null {
  const repaired = repairMojibakeName(name);
  if (!repaired || isPlaceholderLeadName(repaired)) return null;
  if (hasMojibakeArtifacts(repaired)) return null;
  if (repaired.length > 80) return null;
  if (/^[\d+\-\s()]{6,}$/.test(repaired)) return null;
  if (!/[a-zA-Z\u0900-\u097F]/.test(repaired)) return null;
  return repaired;
}

/** Person name safe to seed into extractedData.contact_name. */
export function personNameForExtractionSeed(
  name: string | null | undefined,
): string | null {
  return sanitizeWhatsAppProfileName(name);
}

/**
 * Pick lead.name from inbound channel profile / form / Evolution lookup.
 */
export function resolveInboundLeadName(opts: {
  fromMe: boolean;
  customerName?: string | null;
  resolvedProfileName?: string | null;
  formFullName?: string | null;
}): string {
  const form = opts.formFullName?.trim();
  if (form) {
    return repairMojibakeName(form)?.trim() || form;
  }
  if (opts.fromMe) {
    return (
      sanitizeWhatsAppProfileName(opts.resolvedProfileName) ||
      sanitizeWhatsAppDisplayName(opts.resolvedProfileName) ||
      OUTBOUND_LEAD_PLACEHOLDER_NAME
    );
  }
  // Prefer real person name; else keep WA display name (shop ok for inbox identity).
  return (
    sanitizeWhatsAppProfileName(opts.customerName) ||
    sanitizeWhatsAppDisplayName(opts.customerName) ||
    ''
  );
}

/** Whether extracted / inbound name may replace the current leads.name value. */
export function shouldReplaceLeadName(
  current: string | null | undefined,
  next: string | null | undefined,
): boolean {
  const nextNorm = repairMojibakeName(next)?.trim();
  if (!nextNorm || !looksLikeRealPersonName(nextNorm)) return false;
  if (isUnreliableLeadName(current)) return true;
  return false;
}

/**
 * Reject a newly proposed contact name unless a customer-role message
 * contains it. Prevents agent self-intros from becoming contact_name.
 * Unchanged names (same as previous) are kept without re-checking.
 */
export function groundContactNameInCustomerMessages(
  proposed: string | null | undefined,
  previous: string | null | undefined,
  messages: { role: string; content: string }[],
): string | null {
  if (proposed == null) return null;
  const next = String(proposed).trim();
  if (!next || next.toLowerCase() === 'null') return null;

  const prev = previous != null ? String(previous).trim() : '';
  if (prev && next.toLowerCase() === prev.toLowerCase()) {
    return next;
  }

  const needle = next.toLowerCase();
  const inCustomer = messages.some(
    (m) =>
      m.role === 'customer' &&
      typeof m.content === 'string' &&
      m.content.toLowerCase().includes(needle),
  );
  return inCustomer ? next : null;
}
