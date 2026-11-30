import { normalizePhoneNumber } from './phone.util.js';

export function importPhoneKey(
  digits: string,
  includesCountryCode: boolean,
): string {
  return includesCountryCode ? digits : normalizePhoneNumber(digits);
}

/** Conversation phones are E.164; legacy lead phones may be local Indian mobiles. */
export function existingInternationalImportKey(
  phone: string,
  conversationPhone?: string | null,
): string {
  const full = (conversationPhone || '').replace(/\D/g, '');
  if (full) return full;
  const digits = phone.replace(/\D/g, '');
  if (phone.trim().startsWith('+')) return digits;
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 11 && digits.startsWith('0'))
    return `91${digits.slice(1)}`;
  return digits;
}
