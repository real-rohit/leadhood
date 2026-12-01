import { isPlatformSenderId, normalizePhoneNumber, realLocalPhone } from '../../../shared/utils/phone.util.js';

/** S4: these two live in the one shared phone utility now; re-exported so every import keeps working. */
export { isPlatformSenderId, normalizePhoneNumber };

/** Process goals and form parser both write phone under this key in extractedData. */
const EXTRACTED_PHONE_KEY = 'phone';

/**
 * Identity keys written by social→WhatsApp merge. `leads.ai_memory` is often
 * fully replaced (sales extraction, "Lead details updated" PATCH) — never let
 * those writes drop the PSID / origin channel.
 */
export const SOCIAL_IDENTITY_MEMORY_KEYS = [
  'social_sender_id',
  'origin_channel',
  'whatsapp_thread_phone',
  'merged_from_conversation_id',
  'merged_from_lead_id',
  'evolution_bridge_from_channel',
] as const;

export function preserveSocialIdentityMemory<
  T extends Record<string, unknown>,
>(
  incoming: T | Record<string, unknown> | null | undefined,
  existing: Record<string, unknown> | null | undefined,
): T {
  const next = { ...(incoming || {}) } as Record<string, unknown>;
  const prev = existing || {};
  for (const key of SOCIAL_IDENTITY_MEMORY_KEYS) {
    const nextVal = next[key];
    const prevVal = prev[key];
    const nextEmpty = nextVal === undefined || nextVal === null || nextVal === '';
    const prevPresent = prevVal !== undefined && prevVal !== null && prevVal !== '';
    if (nextEmpty && prevPresent) {
      next[key] = prevVal;
    }
  }
  return next as T;
}

const EXTRACTED_PHONE_ALIASES = [
  EXTRACTED_PHONE_KEY,
  'mobileNumber',
  'whatsappNumber',
  'phoneNumber',
  'mobile',
  'whatsapp',
] as const;

/** Coerce a raw string to a real (non-PSID) phone, or null. */
export function coerceRealPhoneString(
  raw: string | null | undefined,
): string | null {
  return realLocalPhone(raw);
}

export function extractPhoneFromExtractedData(
  data: Record<string, unknown> | null | undefined,
): string | null {
  if (!data) return null;

  for (const key of EXTRACTED_PHONE_ALIASES) {
    const val = data[key];
    if (typeof val !== 'string') continue;
    const coerced = coerceRealPhoneString(val);
    if (coerced) return coerced;
  }

  return null;
}

/**
 * Phone for Inbox / Tasks / Escalations / Call-Copy.
 *
 * Priority: the number the customer is actually chatting from wins.
 * 1. conversation.customerPhone when it is a real WhatsApp number (never PSID)
 * 2. leads.phone
 * 3. extracted / form fields (phone / mobileNumber / …)
 */
export function resolveDisplayPhone(params: {
  leadPhone?: string | null;
  conversationCustomerPhone?: string | null;
  extractedData?: Record<string, unknown> | null;
}): string | null {
  return (
    coerceRealPhoneString(params.conversationCustomerPhone) ||
    coerceRealPhoneString(params.leadPhone) ||
    extractPhoneFromExtractedData(params.extractedData)
  );
}

export const DEFAULT_PHONE_COUNTRY_CODE = '91';

/** Digits-only calling code; empty/invalid input falls back to 91. */
export function normalizeDefaultCountryCode(
  raw?: string | null,
): string {
  const digits = String(raw ?? '').replace(/\D/g, '');
  if (digits.length >= 1 && digits.length <= 4) return digits;
  return DEFAULT_PHONE_COUNTRY_CODE;
}

/**
 * Canonical form for `leads.phone`: digits only, always WITH the country code
 * (e.g. 919876543210, 971501234567, 14155550123).
 *
 * Why: `normalizePhoneNumber` strips "91" so Indian leads ended up stored as a
 * bare 10-digit local number. The AI prompt / Validate rule judge then saw a
 * number that does not start with 91 and treated home buyers as international
 * buyers (USD quote, "first time importing?", replies blocked). Lookups match
 * on the last 10 digits, so storing the full number does not break matching.
 *
 * - 10 digits → defaultCountryCode + digits. With no org code given, only an
 *   Indian mobile (6-9 start) gets "91"; other 10-digit locals stay as they are.
 * - 0 + 10 digits → drop the 0, then as above.
 * - "00" / "+" prefix or any other 8–15 digit number → kept (already has its code).
 * - Platform PSIDs, IDs with letters / ":" and out-of-range lengths → null.
 */
export function toStoredLeadPhone(
  raw: string | null | undefined,
  defaultCountryCode?: string | null,
): string | null {
  if (!raw) return null;
  let trimmed = String(raw).trim();
  // "00" is an international dialing prefix — treat it like "+" (otherwise a
  // long 00-number looks like a Meta PSID below).
  if (/^00[1-9]/.test(trimmed)) trimmed = `+${trimmed.slice(2)}`;
  if (!trimmed || isPlatformSenderId(trimmed)) return null;
  // WhatsApp internal IDs like "217158529331237:14" or text are not phones.
  if (/[^\d\s+().-]/.test(trimmed)) return null;

  let digits = trimmed.replace(/\D/g, '');
  // "+" means the number already carries its country code — never prepend 91
  // (+65 9185 3080 is a Singapore number, not the Indian mobile 6591853080).
  if (trimmed.startsWith('+')) return storedPhoneWithOwnCode(digits);
  if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);

  if (digits.length === 10) {
    if (defaultCountryCode) {
      return `${normalizeDefaultCountryCode(defaultCountryCode)}${digits}`;
    }
    return /^[6-9]/.test(digits)
      ? `${DEFAULT_PHONE_COUNTRY_CODE}${digits}`
      : digits;
  }
  if (digits.length >= 8 && digits.length <= 15) return digits;
  return null;
}

/**
 * `leads.phone` for digits that already include their country code (typed with "+", or the
 * customer's own WhatsApp id). A 10-digit result keeps its "+": bare, every reader (country filter,
 * AI country, segment phone rules, toStoredLeadPhone itself) takes 10 digits for an Indian/US local
 * number, so Singapore 6596166111 would turn into 916596166111 again.
 */
export function storedPhoneWithOwnCode(digits: string): string | null {
  if (digits.length < 8 || digits.length > 15) return null;
  return digits.length === 10 ? `+${digits}` : digits;
}

/**
 * Digits Evolution stores as `conversations.customerPhone` (JID local part).
 * Local 10-digit mobiles get `defaultCountryCode` prepended (org default 91).
 */
export function toEvolutionCustomerPhone(
  raw: string,
  defaultCountryCode: string | null = DEFAULT_PHONE_COUNTRY_CODE,
): string | null {
  const cc = normalizeDefaultCountryCode(defaultCountryCode);
  const clean = raw.replace(/\D/g, '');
  if (!clean || isPlatformSenderId(clean)) return null;
  // "+6596166111" already has its code (Singapore) — no default code in front.
  if (raw.trim().startsWith('+')) {
    return clean.length >= 8 && clean.length <= 15 ? clean : null;
  }

  if (clean.length === 10) {
    return `${cc}${clean}`;
  }
  if (clean.length === 11 && clean.startsWith('0')) {
    return `${cc}${clean.slice(1)}`;
  }
  if (
    clean.startsWith(cc) &&
    clean.length > cc.length + 7 &&
    clean.length <= 15
  ) {
    return clean;
  }
  if (clean.length >= 8 && clean.length <= 15) {
    return clean;
  }
  return null;
}

/**
 * Resolve a real WhatsApp-reachable phone for cross-channel bridge
 * (Messenger/IG → Evolution). Never returns a PSID.
 */
export function resolvePhoneForWhatsAppBridge(params: {
  leadPhone?: string | null;
  extractedData?: Record<string, unknown> | null;
  defaultCountryCode?: string | null;
}): string | null {
  const display = resolveDisplayPhone({
    leadPhone: params.leadPhone,
    extractedData: params.extractedData,
  });
  return display
    ? toEvolutionCustomerPhone(display, params.defaultCountryCode)
    : null;
}

export interface FacebookLeadFormFields {
  fullName?: string;
  phone?: string;
  city?: string;
  rawFields: Record<string, string>;
}

/**
 * Parse Facebook / Instagram lead-ad form submissions delivered as a text block.
 * Example: "Phone number: 098370 20390"
 */
export function parseFacebookLeadFormMessage(
  text: string,
): FacebookLeadFormFields | null {
  if (!text?.trim()) return null;

  const isLeadForm =
    /filled out your form/i.test(text) ||
    /phone number:/i.test(text) ||
    /full name:/i.test(text);

  if (!isLeadForm) return null;

  const result: FacebookLeadFormFields = { rawFields: {} };

  const phoneMatch = text.match(
    /phone\s*(?:number|no\.?)?\s*:\s*([+\d][\d\s().-]{8,20})/i,
  );
  if (phoneMatch) {
    const normalized = normalizePhoneNumber(phoneMatch[1]);
    if (normalized.length >= 10) {
      result.phone = normalized;
      result.rawFields.phone = normalized;
    }
  }

  const nameMatch = text.match(/full\s*name\s*:\s*(.+?)(?:\n|$)/i);
  if (nameMatch) {
    result.fullName = nameMatch[1].trim();
    result.rawFields.full_name = result.fullName;
  }

  const cityMatch = text.match(/city\s*:\s*(.+?)(?:\n|$)/i);
  if (cityMatch) {
    result.city = cityMatch[1].trim();
    result.rawFields.city = result.city;
  }

  return result.phone || result.fullName ? result : null;
}

export function resolveLeadPhoneForStorage(
  channel: string | undefined,
  customerIdentifier: string,
  messageContent?: string,
  extractedData?: Record<string, unknown>,
  defaultCountryCode?: string | null,
  /** The id came from the customer's own inbound WhatsApp message: it always has its country code. */
  customerSentIt = false,
): string | null {
  // WhatsApp (including Double Tick form-on-WA): chatting JID is source of truth.
  if (customerIdentifier && !isPlatformSenderId(customerIdentifier)) {
    if (customerSentIt) {
      const own = storedPhoneWithOwnCode(customerIdentifier.replace(/\D/g, ''));
      if (own) return own;
    }
    return (
      toEvolutionCustomerPhone(customerIdentifier, defaultCountryCode) ||
      normalizePhoneNumber(customerIdentifier)
    );
  }

  const fromExtracted = extractPhoneFromExtractedData(extractedData);
  if (fromExtracted) {
    return (
      toEvolutionCustomerPhone(fromExtracted, defaultCountryCode) ||
      fromExtracted
    );
  }

  if (messageContent) {
    const parsed = parseFacebookLeadFormMessage(messageContent);
    if (parsed?.phone) {
      return (
        toEvolutionCustomerPhone(parsed.phone, defaultCountryCode) ||
        parsed.phone
      );
    }
  }

  if (channel === 'messenger' || channel === 'instagram' || channel === 'email') {
    return null;
  }

  return customerIdentifier || null;
}

/**
 * The one phone number a customer typed in a chat message, or null.
 * Indian mobiles (6-9 + 9 digits, optional +91 / 91 / 0, spaces or dashes)
 * come back as 10 digits; a '+' international number as its digits.
 * Two different numbers in one message is ambiguous → null (never guess).
 */
export function extractPhoneFromChatText(text: string | null | undefined): string | null {
  if (!text) return null;
  const found = new Set<string>();
  for (const match of text.matchAll(/(?<![\d+])(\+?\d[\d\s-]{8,16}\d)(?!\d)/g)) {
    const raw = match[1];
    const digits = raw.replace(/\D/g, '');
    if (digits.length < 10 || digits.length > 15) continue;
    const local = normalizePhoneNumber(digits);
    if (local.length === 10 && /^[6-9]/.test(local)) {
      found.add(local);
    } else if (raw.startsWith('+') && !isPlatformSenderId(raw)) {
      found.add(digits);
    }
  }
  return found.size === 1 ? [...found][0] : null;
}

/** Prompt value when an Instagram/Messenger lead has no real phone yet. */
export const SOCIAL_PHONE_MISSING =
  'Not provided yet (Instagram/Messenger chat — ask for their WhatsApp number)';

/**
 * Phone shown to the AI for country / is_international detection.
 * Prefer conversation.customerPhone (keeps country calling code) over lead.phone
 * (normalizePhoneNumber may store Indian numbers as 10-digit local form).
 */
export function resolvePhoneForAiPrompt(params: {
  conversationCustomerPhone?: string | null;
  leadPhone?: string | null;
  extractedData?: Record<string, unknown> | null;
  channel: string;
}): string {
  const { conversationCustomerPhone, leadPhone, extractedData, channel } =
    params;
  // Always hand the model the number WITH its country code: a bare 10-digit
  // Indian mobile made the reply prompt and the Validate judge treat the
  // customer as "non +91" → international.
  const withCode = (phone: string) => toStoredLeadPhone(phone) || phone;

  // "+6596166111" on the lead is a checked foreign number; the bare chat id would read as Indian.
  if (leadPhone?.trim().startsWith('+') && !isPlatformSenderId(leadPhone)) {
    return withCode(leadPhone);
  }

  if (
    conversationCustomerPhone &&
    !isPlatformSenderId(conversationCustomerPhone)
  ) {
    return withCode(conversationCustomerPhone);
  }

  if (leadPhone && !isPlatformSenderId(leadPhone)) {
    return withCode(leadPhone);
  }

  for (const val of Object.values(extractedData || {})) {
    if (typeof val !== 'string' || isPlatformSenderId(val)) continue;
    const fromExtracted = extractPhoneFromExtractedData({ phone: val });
    if (fromExtracted) return withCode(fromExtracted);
  }

  if (channel === 'messenger' || channel === 'instagram') {
    return SOCIAL_PHONE_MISSING;
  }

  return leadPhone || 'Unknown';
}

/** Build SQL-friendly digit-only string for fuzzy phone search. */
export function phoneDigitsForSearch(query: string): string {
  return query.replace(/\D/g, '');
}

export function shouldSyncPhoneToLead(
  currentPhone: string | null | undefined,
  newPhone: string | null | undefined,
): boolean {
  if (!newPhone) return false;
  if (!currentPhone) return true;
  if (isPlatformSenderId(currentPhone)) return true;
  return normalizePhoneNumber(currentPhone) !== normalizePhoneNumber(newPhone);
}

/**
 * Form / AI-extracted phone may fill `leads.phone` only when we do not already
 * have a real number (empty or Meta PSID). Never overwrite a chatting number.
 */
export function shouldFillLeadPhoneGap(
  currentPhone: string | null | undefined,
  newPhone: string | null | undefined,
): boolean {
  if (!newPhone) return false;
  if (!currentPhone) return true;
  return isPlatformSenderId(currentPhone);
}

export function resolveCustomerWaMeUrl(
  channel: string | undefined,
  conversationCustomerId: string | null | undefined,
  leadPhone: string | null | undefined,
  extractedData?: Record<string, unknown> | null,
): {
  url: string | null;
  source: 'whatsapp_number' | 'extracted_phone' | 'lead_phone' | null;
} {
  const toWaMeDigits = (raw: string): string | null => {
    const clean = raw.replace(/\D/g, '');
    if (!clean) return null;

    // Common India local formats -> convert to E.164 digits for wa.me.
    if (clean.length === 10 && /^[6-9]\d{9}$/.test(clean)) {
      return `91${clean}`;
    }
    if (
      clean.length === 11 &&
      clean.startsWith('0') &&
      /^[6-9]\d{9}$/.test(clean.slice(1))
    ) {
      return `91${clean.slice(1)}`;
    }
    if (
      clean.length === 12 &&
      clean.startsWith('91') &&
      /^[6-9]\d{9}$/.test(clean.slice(2))
    ) {
      return clean;
    }

    // For international/non-India numbers, avoid forcing +91.
    if (clean.length >= 8 && clean.length <= 15) {
      return clean;
    }

    return null;
  };

  if (
    channel === 'whatsapp' &&
    conversationCustomerId &&
    !isPlatformSenderId(conversationCustomerId)
  ) {
    const waMeDigits = toWaMeDigits(conversationCustomerId);
    if (waMeDigits) {
      return { url: `https://wa.me/${waMeDigits}`, source: 'whatsapp_number' };
    }
  }

  const extracted = extractPhoneFromExtractedData(extractedData);
  if (extracted) {
    const waMeDigits = toWaMeDigits(extracted);
    if (waMeDigits) {
      return { url: `https://wa.me/${waMeDigits}`, source: 'extracted_phone' };
    }
  }

  if (leadPhone && !isPlatformSenderId(leadPhone)) {
    const waMeDigits = toWaMeDigits(leadPhone);
    if (waMeDigits) {
      return { url: `https://wa.me/${waMeDigits}`, source: 'lead_phone' };
    }
  }

  return { url: null, source: null };
}
