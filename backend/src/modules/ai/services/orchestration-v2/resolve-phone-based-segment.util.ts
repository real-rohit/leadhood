/**
 * Segmentation rebuild, slice 5 (see ai-orchestration-redesign/02-plan.md §4 and
 * ai-orchestration-redesign/06-current-state-and-resume-guide.md §6c-§6g).
 *
 * Deterministic, phone-number-based segment resolution — for segments whose signal is structural
 * (e.g. "international_buyer" = any non-+91 number) rather than something to infer from chat text.
 * The old Goal Engine node hardcoded this as a one-off shortcut ("if is_international, set lead_type
 * and STOP, skip the text-based checks below"). This makes the same kind of rule expressible as data
 * on `nurture_segments.classification_criteria.phoneRule` (see schema/nurture.ts) instead of code, and
 * checked BEFORE the LLM is asked to guess — a phone number is ground truth, an LLM guess is not.
 *
 * Pure functions, zero I/O. Additive — not wired into NurtureClassifierService yet.
 */
import type { SegmentPhoneRule } from '../../../../core/database/schema/nurture.js';

/** Strips '+', spaces, hyphens and parentheses so "+91 98765 43210" and "919876543210" match the same. */
export function normalizePhoneForCountryCode(phone: string): string {
  return phone.replace(/[\s+()-]/g, '');
}

/**
 * True when the value is a real phone number (E.164: 7–15 digits after normalising).
 * Messenger PSIDs / Instagram IGSIDs are stored in `phone` for social leads; they are 16+ digit ids,
 * not phone numbers, so a phone rule must never read a country code from them (a PSID like
 * "2483…" used to match `not_country_code ['91']` and put Indian Messenger leads in International Buyer).
 */
export function isRealPhoneNumber(phone: string | null | undefined): boolean {
  if (!phone) return false;
  return /^\d{7,15}$/.test(normalizePhoneForCountryCode(phone));
}

function startsWithAnyCode(normalized: string, codes: string[]): boolean {
  // Longest code first — a real, disjoint calling-code list shouldn't need this, but it's a one-line
  // guard against a future org accidentally configuring an ambiguous prefix (e.g. '9' and '91' both).
  return [...codes]
    .sort((a, b) => b.length - a.length)
    .some((code) => normalized.startsWith(code));
}

export function matchesPhoneRule(
  phone: string | null | undefined,
  rule: SegmentPhoneRule,
): boolean {
  if (!isRealPhoneNumber(phone)) return false;
  let normalized = normalizePhoneForCountryCode(phone!);
  // A bare 10-digit Indian mobile (6–9 first digit, no country code) is an Indian number.
  // With "+" the digits already start with their code (+6596166111 is Singapore).
  if (!phone!.trim().startsWith('+') && /^[6-9]\d{9}$/.test(normalized)) {
    normalized = `91${normalized}`;
  }
  const matchesAnyCode = startsWithAnyCode(normalized, rule.countryCodes);
  return rule.type === 'country_code_in' ? matchesAnyCode : !matchesAnyCode;
}

/**
 * Hard guard: may a lead with this phone carry a segment that has this phone rule?
 * A segment defined by phone (e.g. International Buyer = not_country_code ['91']) can never be given
 * to a number that contradicts it — whoever sets it (LLM classifier, CSV import, manual/MCP edit).
 * So a +91 number is never International Buyer. Unknown / non-phone ids (Messenger, Instagram) are
 * allowed: we cannot tell their country.
 */
export function isSegmentAllowedForPhone(
  phone: string | null | undefined,
  rule: SegmentPhoneRule | null | undefined,
): boolean {
  if (!rule || !rule.countryCodes?.length) return true;
  if (!isRealPhoneNumber(phone)) return true;
  return matchesPhoneRule(phone, rule);
}

export interface SegmentWithPhoneRule {
  slug: string;
  phoneRule?: SegmentPhoneRule | null;
}

/**
 * Resolves which segment (if any) a phone number deterministically matches, when more than one
 * segment in this org has a phoneRule configured. `country_code_in` (specific — matches only listed
 * codes) takes priority over `not_country_code` (broad — matches everything except listed codes),
 * since a broad "not X" rule and a specific "is Y" rule are both expected to match the same number
 * for a segment like international+CIS/Poland (not-91 is true, and also in-the-CIS-list is true) —
 * that's normal overlap, not ambiguity, so the more specific rule should win. Genuine ambiguity (two
 * equally-specific rules both matching, or two equally-broad rules both matching) returns null rather
 * than guessing — the caller should fall back to the LLM classifier in that case.
 */
export function resolvePhoneBasedSegment(
  phone: string | null | undefined,
  segments: SegmentWithPhoneRule[],
): string | null {
  const matched = segments.filter(
    (s): s is SegmentWithPhoneRule & { phoneRule: SegmentPhoneRule } =>
      !!s.phoneRule && matchesPhoneRule(phone, s.phoneRule),
  );
  if (matched.length === 0) return null;

  const specific = matched.filter((s) => s.phoneRule.type === 'country_code_in');
  if (specific.length === 1) return specific[0].slug;
  if (specific.length > 1) return null;

  return matched.length === 1 ? matched[0].slug : null;
}
