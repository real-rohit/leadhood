import {
  coerceRealPhoneString,
  extractPhoneFromExtractedData,
  isPlatformSenderId,
  toEvolutionCustomerPhone,
} from './phone.util.js';
import { phoneMatchKey } from '../../../shared/utils/phone.util.js';

/** Phone match window for form-phone–based social↔WA twin merges. */
export const SOCIAL_WA_FORM_PHONE_MATCH_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/** Match key of a lead / chat phone (S4: the shared utility's `real` mode). */
export function phoneLast10(raw: string | null | undefined): string | null {
  return phoneMatchKey(raw, 'real');
}

export function phonesMatchLast10(
  a: string | null | undefined,
  b: string | null | undefined,
): boolean {
  const la = phoneLast10(a);
  const lb = phoneLast10(b);
  return !!la && !!lb && la === lb;
}

/**
 * Customer-declared phone from lead row + extractedData (form / process goals).
 * Never returns a Meta PSID.
 */
export function resolveCustomerDeclaredPhone(params: {
  leadPhone?: string | null;
  extractedData?: Record<string, unknown> | null;
}): string | null {
  const fromExtracted = extractPhoneFromExtractedData(params.extractedData);
  if (fromExtracted) return fromExtracted;
  return coerceRealPhoneString(params.leadPhone);
}

/**
 * Phone to keep on the surviving lead after a social↔WA merge.
 * Prefer the WhatsApp thread we are chatting on; form phone is fallback only
 * when the conversation has no real number (PSID / missing).
 */
export function resolveSurvivingLeadPhoneAfterMerge(params: {
  socialLeadPhone?: string | null;
  socialExtractedData?: Record<string, unknown> | null;
  waLeadPhone?: string | null;
  waExtractedData?: Record<string, unknown> | null;
  waConversationPhone?: string | null;
  /** Phone that triggered the merge (often the newly collected form phone). */
  mergeTriggerPhone?: string | null;
}): string | null {
  const waJid = coerceRealPhoneString(params.waConversationPhone);
  if (waJid) return waJid;

  const declared =
    resolveCustomerDeclaredPhone({
      leadPhone: params.socialLeadPhone,
      extractedData: params.socialExtractedData,
    }) ||
    resolveCustomerDeclaredPhone({
      leadPhone: params.waLeadPhone,
      extractedData: params.waExtractedData,
    }) ||
    coerceRealPhoneString(params.mergeTriggerPhone);

  if (declared) return declared;

  return coerceRealPhoneString(params.waLeadPhone);
}

export function toEvoOrNull(raw: string | null | undefined): string | null {
  if (!raw || isPlatformSenderId(raw)) return null;
  return toEvolutionCustomerPhone(raw);
}

/**
 * Whether two open leads are a safe auto-merge twin pair.
 * Requires shared customer-declared phone (form/extracted/lead.phone) —
 * name-only is never enough.
 */
export function isFormPhoneTwinMatch(params: {
  socialDeclaredPhone?: string | null;
  waDeclaredPhone?: string | null;
  waConversationPhone?: string | null;
}): boolean {
  const social = phoneLast10(params.socialDeclaredPhone);
  if (!social) return false;

  const waDeclared = phoneLast10(params.waDeclaredPhone);
  if (waDeclared && waDeclared === social) return true;

  const waJid = phoneLast10(params.waConversationPhone);
  return !!waJid && waJid === social;
}
