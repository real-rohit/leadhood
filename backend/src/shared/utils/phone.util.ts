/**
 * S4: the one phone utility. Normalise, compare, last-N match keys, SQL match key and display.
 *
 * Before S4 the code had four separate variants:
 *   - `normalizePhoneNumber` (leads/utils/phone.util): digits, drop a leading 0 / 91 on 11 / 12 digits.
 *   - `phoneLast10` (leads/utils/social-wa-merge-match.util): real phones only (no Meta PSID, no email id),
 *     at least 10 digits after normalising, then the last 10.
 *   - `phoneLast10` (operations/forms/form-lead-link.util): any answer with 8+ digits, then the last 10
 *     (an 8 or 9 digit answer keeps all its digits).
 *   - `last10Sql` (leads/form-lead-link.service): SQL, last 10 digits of a column (no length check).
 *   - `normalizeOpsPhone` (operations/utils/ops-phone.util): how a form's phone answer is stored.
 *
 * Their behaviour on stored data is kept exactly: each old name now delegates here with a named mode
 * (`real`, `answer`), proven by `phone.util.spec.ts` against frozen copies of the old code on
 * real-shaped samples. Where the modes disagree on a value is reported by `phoneVariantDisagreement`
 * (used by the data health page and the S4 dry run).
 *
 * Nothing here assumes one country beyond what the old code already encoded: an 11-digit number with
 * a leading 0 and a 12-digit number with a leading 91 are read as Indian local numbers (old rule), a
 * "+" number keeps its own country code, and the match key is the last 10 digits (old rule).
 */
import { sql, type SQL } from 'drizzle-orm';
import { CALLING_CODES_LONGEST_FIRST } from '../../modules/leads/utils/phone-country.util.js';

/** Digits only ('' for nothing). */
export function phoneDigits(raw: unknown): string {
  return String(raw ?? '').replace(/\D/g, '');
}

/**
 * Facebook / Instagram PSIDs are long numeric platform IDs (typically 15–17 digits); email channel ids
 * (`email:<address>`) are not phones either. Moved here unchanged from leads/utils/phone.util.
 */
export function isPlatformSenderId(value: string | null | undefined): boolean {
  if (!value) return false;
  const trimmed = value.trim();
  if (trimmed.startsWith('email:')) return true;
  if (trimmed.startsWith('+')) return false;

  const digits = trimmed.replace(/\D/g, '');
  if (digits.length < 14) return false;

  // Indian mobile numbers are at most 12 digits with country code.
  if (digits.length <= 13 && /^[6-9]\d{9}$/.test(digits.slice(-10))) {
    return false;
  }

  return /^\d{14,20}$/.test(digits);
}

/** Digits-only, trimming a leading 0 (11 digits) or 91 (12 digits). Moved here unchanged. */
export function normalizePhoneNumber(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('0')) {
    return digits.slice(1);
  }
  if (digits.length === 12 && digits.startsWith('91')) {
    return digits.slice(2);
  }
  return digits;
}

/** A real (non-PSID) phone as normalised digits with at least 10 digits, or null. */
export function realLocalPhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || isPlatformSenderId(trimmed)) return null;
  const normalized = normalizePhoneNumber(trimmed);
  return normalized.length >= 10 ? normalized : null;
}

/**
 * How a value becomes a match key:
 * - `real`: lead / chat phones. Platform ids and anything under 10 digits give no key. Last 10 digits.
 * - `answer`: a typed answer (form phone question, group message). 8+ digits; the last 10 (an 8–9 digit
 *   answer keeps all its digits). No platform-id check (a form answer is never a PSID).
 */
export type PhoneKeyMode = 'real' | 'answer';

/** The match key two phones are compared on (null = cannot be matched). */
export function phoneMatchKey(
  raw: unknown,
  mode: PhoneKeyMode = 'real',
): string | null {
  if (mode === 'answer') {
    const digits = phoneDigits(raw);
    return digits.length >= 8 ? digits.slice(-10) : null;
  }
  if (raw === null || raw === undefined) return null;
  const local = realLocalPhone(String(raw));
  if (!local) return null;
  const digits = normalizePhoneNumber(local);
  return digits.length >= 10 ? digits.slice(-10) : null;
}

/** True when both have a key and the keys are equal. */
export function phonesMatch(
  a: unknown,
  b: unknown,
  mode: PhoneKeyMode = 'real',
): boolean {
  const ka = phoneMatchKey(a, mode);
  const kb = phoneMatchKey(b, mode);
  return !!ka && !!kb && ka === kb;
}

/** Last `n` digits (n = 7..15), or null when shorter. For "ends with" lookups. */
export function phoneLastN(raw: unknown, n: number): string | null {
  const size = Math.min(15, Math.max(7, Math.floor(n)));
  const digits = phoneDigits(raw);
  return digits.length >= size ? digits.slice(-size) : null;
}

/**
 * SQL match key: last 10 digits of a column ('' for NULL). Same text the old `last10Sql` built, so
 * existing indexes on that expression still match.
 */
export function phoneMatchKeySql(col: unknown): SQL<string> {
  return sql<string>`right(regexp_replace(COALESCE(${col}, ''), '[^0-9]', '', 'g'), 10)`;
}

/**
 * A phone for people to read: "+91 98765 43210" for an Indian mobile, "+<digits>" for a number that
 * already carries its country code, the raw text for anything that is not a phone. Never invents a code
 * for a bare local number of another country (it is shown as typed digits).
 */
export function formatPhoneForDisplay(raw: string | null | undefined): string {
  if (!raw) return '';
  const trimmed = String(raw).trim();
  if (!trimmed || isPlatformSenderId(trimmed)) return trimmed;
  const digits = phoneDigits(trimmed);
  if (digits.length < 7) return trimmed;
  const indianLocal = /^[6-9]\d{9}$/;
  if (!trimmed.startsWith('+')) {
    if (digits.length === 10 && indianLocal.test(digits))
      return `+91 ${digits.slice(0, 5)} ${digits.slice(5)}`;
    if (
      digits.length === 11 &&
      digits.startsWith('0') &&
      indianLocal.test(digits.slice(1))
    )
      return `+91 ${digits.slice(1, 6)} ${digits.slice(6)}`;
    if (
      digits.length === 12 &&
      digits.startsWith('91') &&
      indianLocal.test(digits.slice(2))
    )
      return `+91 ${digits.slice(2, 7)} ${digits.slice(7)}`;
    if (digits.length <= 10) return digits;
  }
  if (
    digits.startsWith('91') &&
    digits.length === 12 &&
    indianLocal.test(digits.slice(2))
  )
    return `+91 ${digits.slice(2, 7)} ${digits.slice(7)}`;
  return `+${digits}`;
}

/** Where the old variants disagree on one value. Used by the duplicate report and the dry run. */
export type PhoneVariantDisagreement =
  | 'none'
  /** 8 or 9 digits: a form answer gets a key, a lead / chat phone does not. */
  | 'short_number'
  /** A Meta PSID or email id: the form matcher reads digits, the lead matcher refuses it. */
  | 'platform_id'
  /** 1 to 7 digits: only the SQL key (last 10 of whatever digits) is non-empty; no code path matches on it. */
  | 'too_short';

export function phoneVariantDisagreement(
  raw: string | null | undefined,
): PhoneVariantDisagreement {
  if (!raw || !raw.trim()) return 'none';
  const real = phoneMatchKey(raw, 'real');
  const answer = phoneMatchKey(raw, 'answer');
  const digits = phoneDigits(raw);
  if (real === answer)
    return digits.length > 0 && digits.length < 8 ? 'too_short' : 'none';
  if (isPlatformSenderId(raw.trim())) return 'platform_id';
  return 'short_number';
}

const CALLING_CODES = [...new Set(CALLING_CODES_LONGEST_FIRST)];

/** A 10-digit Indian number from 10 digits or 91 + 10 digits, else null. Moved unchanged from ops-phone.util. */
export function normalizeIndiaTenDigit(raw: string): string | null {
  let digits = String(raw).replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
  if (/^\d{10}$/.test(digits)) return digits;
  return null;
}

/**
 * How a form's phone answer is stored (moved unchanged from ops-phone.util `normalizeOpsPhone`).
 * Without a country picker: an Indian 10-digit number. With one: 10 digits as typed, an Indian number as
 * 10 digits, any other country as "+<code><number>".
 */
export function phoneAnswerForStorage(
  raw: unknown,
  allowCountrySelect: boolean,
): string | null {
  const text = String(raw ?? '').trim();
  if (!text) return null;
  if (!allowCountrySelect) return normalizeIndiaTenDigit(text);

  const digits = text.replace(/\D/g, '').replace(/^00/, '');
  if (!digits) return null;
  if (/^\d{10}$/.test(digits)) return digits;

  for (const code of CALLING_CODES) {
    if (!digits.startsWith(code)) continue;
    const national = digits.slice(code.length);
    if (national.length < 4 || national.length > 14) continue;
    if (digits.length > 15) continue;
    if (code === '91' && national.length === 10) return national;
    return `+${code}${national}`;
  }
  return null;
}
