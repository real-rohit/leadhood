/**
 * Facebook / Instagram PSIDs are long numeric platform IDs (typically 15–17 digits).
 * They must not be shown as the customer's phone number.
 */
export function isPlatformSenderId(value: string | null | undefined): boolean {
  if (!value) return false;
  const trimmed = value.trim();
  if (trimmed.startsWith('+')) return false;

  const digits = trimmed.replace(/\D/g, '');
  if (digits.length < 14) return false;

  if (digits.length <= 13 && /^[6-9]\d{9}$/.test(digits.slice(-10))) {
    return false;
  }

  return /^\d{14,20}$/.test(digits);
}

function firstRealPhone(
  ...candidates: Array<string | null | undefined>
): string | null {
  for (const raw of candidates) {
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim();
    if (!trimmed || isPlatformSenderId(trimmed)) continue;
    const digits = trimmed.replace(/\D/g, '');
    if (digits.length >= 10) return trimmed;
  }
  return null;
}

/**
 * Display phone for inbox/profile/call.
 *
 * Priority — chatting WhatsApp number wins; the lead's details fill the gap:
 * 1. conversation.customerPhone when real (WhatsApp JID — never Meta PSID)
 * 2. lead.phone
 * 3. the lead's Phone field (Lead Fields — form / AI-saved numbers resolve to it)
 * 4. customer.phone
 */
export function resolveInboxDisplayPhone(params: {
  leadPhone?: string | null;
  customerPhone?: string | null;
  conversationCustomerPhone?: string | null;
  /** The lead's resolved Lead Fields (`lead.leadFields`); the lead-phone field (storage 'phone') is used. */
  leadFields?: ReadonlyArray<{ key: string; value: unknown; storage?: string }> | null;
}): string | null {
  const fieldPhone = params.leadFields?.find((f) => f.storage === 'phone')?.value;
  return firstRealPhone(
    params.conversationCustomerPhone,
    params.leadPhone,
    typeof fieldPhone === 'string' ? fieldPhone : null,
    params.customerPhone,
  );
}

/** Digits for tel:/copy — Indian 10-digit → +91… */
export function toCallablePhoneDigits(raw: string): string | null {
  const clean = raw.replace(/\D/g, '');
  if (!clean || isPlatformSenderId(clean)) return null;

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
  if (clean.length >= 8 && clean.length <= 15) {
    return clean;
  }
  return null;
}
