import { isPlatformSenderId } from './phone.util.js';

/** Last 10 digit characters of a phone. PSIDs are not used as match keys. */
export function digitsLast10(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const digits = raw.replace(/\D/g, '');
  if (digits.length < 10) return null;
  return digits.slice(-10);
}

/**
 * True when inbound/outbound customerPhone is an org WhatsApp instance or a
 * teammate's saved WhatsApp number — those must never become CRM leads.
 */
export function isOrgInternalCustomerPhone(
  customerPhone: string | null | undefined,
  internalPhones: Array<string | null | undefined>,
): boolean {
  if (!customerPhone || isPlatformSenderId(customerPhone)) return false;
  const incoming = digitsLast10(customerPhone);
  if (!incoming) return false;
  for (const candidate of internalPhones) {
    if (digitsLast10(candidate) === incoming) return true;
  }
  return false;
}

/** Drop inbound when this number is internal, already blocked, or has a blocked twin. */
export function shouldDropInboundContact(params: {
  isOrgInternal: boolean;
  liveConversationBlocked: boolean;
  hasBlockedPhoneTwin: boolean;
}): boolean {
  return (
    params.isOrgInternal ||
    params.liveConversationBlocked ||
    params.hasBlockedPhoneTwin
  );
}
