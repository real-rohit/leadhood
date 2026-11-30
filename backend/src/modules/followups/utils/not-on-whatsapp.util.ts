import { isPlatformSenderId } from '../../leads/utils/phone.util.js';

/**
 * "Not in WhatsApp" auto-tag (2026-10-29).
 *
 * Why: follow-up campaigns / broadcasts keep failing on numbers that are not on WhatsApp at all
 * (IndiaMART / imported / typo numbers). Nothing marked those leads, so the same numbers stayed in
 * every campaign, inflated the failed count and hid the real problems (24h window, banned or
 * disconnected numbers). The team wants those leads tagged `Not in WhatsApp` so they can be kept
 * out of WhatsApp campaigns and handed to telecalling.
 *
 * Rule (owner's words): tag ONLY when the number is really not on WhatsApp — never just because a
 * send failed. A send also fails when our WhatsApp number is disconnected, the 24h window is shut,
 * the provider errors, etc., and those leads ARE on WhatsApp. So:
 *   1. A failed WhatsApp send only makes the chat a *candidate*.
 *   2. The number is then checked with WhatsApp itself (Evolution `chat/whatsappNumbers`, a
 *      read-only presence lookup through a connected number).
 *   3. The tag goes on only when WhatsApp answers `exists: false` for that exact number. No
 *      connected number, a check error, or no answer → nothing is tagged; the next run retries.
 *   4. A customer who has ever written to us on WhatsApp is on WhatsApp — never tagged, and the
 *      tag comes off if they write later.
 *
 * Pure helpers — the scan lives in NotOnWhatsappTaggerService.
 */

/** The tag / chat label written on a lead whose number is not on WhatsApp. */
export const NOT_ON_WHATSAPP_LABEL = 'Not in WhatsApp';

/**
 * Provider error text that hints "this number has no WhatsApp account". Used by the missed-task
 * fallback, and by the tagger only to check these chats first — never as proof on its own.
 */
export const NOT_ON_WHATSAPP_ERROR_FRAGMENTS = [
  'does not exist on whatsapp',
  'not on whatsapp',
  'not a valid whatsapp',
  'not a whatsapp user',
  'not registered on whatsapp',
  'no whatsapp account',
  '"exists":false',
  '131026',
  'undeliverable',
] as const;

/** Errors that look similar but are not about the number (window, re-engagement, rate limits). */
const NOT_A_NUMBER_PROBLEM = [
  '24-hour',
  '24 hour',
  '24h',
  're-engagement',
  'reengagement',
  '131047',
  '2018065',
  'rate limit',
  'too many',
  '131048',
  '131056',
];

/** True when a delivery error hints the recipient has no WhatsApp account. */
export function looksLikeNotOnWhatsapp(
  error: string | null | undefined,
): boolean {
  const e = String(error || '').toLowerCase();
  if (!e) return false;
  if (NOT_A_NUMBER_PROBLEM.some((w) => e.includes(w))) return false;
  return NOT_ON_WHATSAPP_ERROR_FRAGMENTS.some((w) => e.includes(w));
}

/**
 * Digits a WhatsApp number check can use (country code + number, 11–15 digits), else null.
 * Indian numbers are written many ways in leads (0XXXXXXXXXX, +91 0XXXXXXXXXX, bare 10 digits);
 * a wrong format would make WhatsApp answer "no account" for a number that has one, so the
 * trunk 0 is dropped and 91 added. Instagram / Messenger PSIDs are never phones.
 */
export function checkableNumber(
  phone: string | null | undefined,
): string | null {
  // 00 = international dialing prefix, same as +.
  const raw = String(phone || '')
    .trim()
    .replace(/^00/, '+');
  if (!raw || isPlatformSenderId(raw)) return null;
  let d = raw.replace(/\D/g, '');
  if (d.length === 13 && d.startsWith('910')) d = `91${d.slice(3)}`; // +91 0XXXXXXXXXX
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1); // 0XXXXXXXXXX
  if (d.length === 10) {
    // Bare Indian mobile — the org's home market. Anything else of 10 digits is unclear.
    return /^[6-9]/.test(d) ? `91${d}` : null;
  }
  if (d.startsWith('0') || d.length < 11 || d.length > 15) return null;
  if (d.startsWith('91') && !/^91[6-9]\d{9}$/.test(d)) return null; // broken Indian number
  return d;
}

export type WhatsappPresence = 'not_on_whatsapp' | 'on_whatsapp' | 'unknown';

/**
 * What WhatsApp said about `number`. Only an explicit `exists: false` for the same number
 * (matched on the full digits, or the last 10 when WhatsApp rewrites the country code) is
 * "not_on_whatsapp"; anything missing or ambiguous is "unknown".
 */
export function presenceFromCheck(
  number: string,
  results: Array<{ number: string; exists: boolean; jid?: string }>,
): WhatsappPresence {
  const want = number.replace(/\D/g, '');
  const tail = want.slice(-10);
  const matches = results.filter((r) => {
    const got = String(r.number || r.jid || '')
      .split('@')[0]
      .replace(/\D/g, '');
    return got === want || (got.length >= 10 && got.slice(-10) === tail);
  });
  if (!matches.length) return 'unknown';
  if (matches.some((r) => r.exists === true)) return 'on_whatsapp';
  if (matches.every((r) => r.exists === false)) return 'not_on_whatsapp';
  return 'unknown';
}

/** True when the label list already carries the tag (case-insensitive). */
export function hasNotOnWhatsappLabel(labels: unknown): boolean {
  if (!Array.isArray(labels)) return false;
  const want = NOT_ON_WHATSAPP_LABEL.toLowerCase();
  return labels.some(
    (l) => typeof l === 'string' && l.trim().toLowerCase() === want,
  );
}

/** Labels with the tag appended once (keeps every existing label and its casing). */
export function withNotOnWhatsappLabel(labels: unknown): string[] {
  const list = Array.isArray(labels)
    ? labels.filter((l): l is string => typeof l === 'string')
    : [];
  return hasNotOnWhatsappLabel(list) ? list : [...list, NOT_ON_WHATSAPP_LABEL];
}

/** Labels with the tag removed (any casing). */
export function withoutNotOnWhatsappLabel(labels: unknown): string[] {
  const want = NOT_ON_WHATSAPP_LABEL.toLowerCase();
  return (Array.isArray(labels) ? labels : []).filter(
    (l): l is string =>
      typeof l === 'string' && l.trim().toLowerCase() !== want,
  );
}

/** Scan window: a background run looks back `minutes`; a manual backfill up to 180 days. */
export function clampScanWindowMinutes(input: {
  sinceMinutes?: number | null;
  sinceDays?: number | null;
}): number {
  const days = Number(input.sinceDays);
  if (Number.isFinite(days) && days > 0) {
    return Math.round(Math.min(days, 180) * 24 * 60);
  }
  const mins = Number(input.sinceMinutes);
  if (Number.isFinite(mins) && mins > 0) {
    return Math.round(Math.min(mins, 180 * 24 * 60));
  }
  return 120;
}

/** Numbers per WhatsApp check call, and per run — small so the checking number is never stressed. */
export const CHECK_BATCH_SIZE = 25;
export const CHECK_MAX_PER_RUN = 300;
/** Pause between two check calls. */
export const CHECK_BATCH_GAP_MS = 2_000;

/**
 * How long a check answer is remembered so the same number is not asked again every 15 minutes
 * (each lookup is load on the checking number). "On WhatsApp" holds for a week; "unknown"
 * (no clear answer) is retried after an hour.
 */
export const RECHECK_AFTER_SECONDS: Record<
  Exclude<WhatsappPresence, 'not_on_whatsapp'>,
  number
> = {
  on_whatsapp: 7 * 24 * 60 * 60,
  unknown: 60 * 60,
};

/** Redis key holding the last check answer for one number in one org. */
export function recheckKey(organizationId: string, number: string): string {
  return `not-on-whatsapp:checked:${organizationId}:${number}`;
}
