/**
 * Customer country, decided in code (Fix Spec "Country Detection & Greeting Reopen Guard", Fix 1).
 *
 * The Validate judge once blocked a ₹/sqft reply to 918118861668 as "International customer (non
 * +91)": it was left to guess the country itself. Now the phone is parsed here (same calling-code
 * logic as the leads phone-country filter) and both the reply prompt and the Validate prompt get
 * one verified line instead. A country the customer stated (lead field "country", filled by a
 * person or by extraction) beats the phone number. Home = the org's settings.defaultCountryCode.
 *
 * Rule gating reads only each rule's `audience` (all | domestic | international), set by the
 * owner in the rule editor or on MCP — never the rule's name, tags or text. When the country is
 * unknown (no phone yet), every rule is sent.
 *
 * Pure functions, zero I/O.
 */
import {
  CALLING_CODE_LABELS,
  phoneCallingCode,
} from '../../../leads/utils/phone-country.util.js';
import { normalizeDefaultCountryCode } from '../../../leads/utils/phone.util.js';

export type CustomerCountrySource =
  'phone_parse' | 'customer_stated' | 'unknown';

export interface CustomerCountry {
  /** Calling code without "+" ("91", "971"); null when unknown or only a name was stated. */
  callingCode: string | null;
  /** "India", "UAE", or the customer's own words for a stated country. */
  countryName: string | null;
  /** null = unknown (no phone, unreadable code): treat as before, gate nothing. */
  isInternational: boolean | null;
  source: CustomerCountrySource;
}

function cleanStated(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const v = raw.replace(/\s+/g, ' ').trim();
  return v && v.length <= 60 ? v : null;
}

/** A stated country is home when it names the home code's country ("India", "Jaipur, India", "+91"). */
function statedIsHome(stated: string, home: string): boolean {
  const s = stated.toLowerCase();
  if (s.replace(/[^0-9]/g, '') === home && /^\+?\s*\d+$/.test(s)) return true;
  const label = (CALLING_CODE_LABELS[home] || '').toLowerCase();
  if (!label) return false;
  return (
    s === label ||
    ` ${s.replace(/[^\p{L}\p{N}]+/gu, ' ')} `.includes(` ${label} `)
  );
}

/**
 * @param phone the number shown to the AI (resolvePhoneForAiPrompt: keeps the country code)
 * @param statedCountry lead field "country" (extracted or typed by the team)
 * @param homeCallingCode the org's settings.defaultCountryCode (normalized; 91 when unset)
 */
export function resolveCustomerCountry(params: {
  phone?: string | null;
  statedCountry?: unknown;
  homeCallingCode?: string | null;
}): CustomerCountry {
  const home = normalizeDefaultCountryCode(params.homeCallingCode);
  const stated = cleanStated(params.statedCountry);
  if (stated) {
    const isHome = statedIsHome(stated, home);
    return {
      callingCode: isHome ? home : null,
      countryName: isHome ? CALLING_CODE_LABELS[home] || stated : stated,
      isInternational: !isHome,
      source: 'customer_stated',
    };
  }
  const code = phoneCallingCode(params.phone);
  if (!code || code === 'unknown') {
    return {
      callingCode: null,
      countryName: null,
      isInternational: null,
      source: 'unknown',
    };
  }
  return {
    callingCode: code,
    countryName: CALLING_CODE_LABELS[code] || `+${code}`,
    isInternational: code !== home,
    source: 'phone_parse',
  };
}

/** The one line the reply prompt and the Validate prompt carry; '' when the country is unknown. */
export function customerCountryPromptLine(country: CustomerCountry): string {
  if (country.isInternational === null || !country.countryName) return '';
  const how =
    country.source === 'customer_stated'
      ? 'stated by the customer'
      : 'system verified';
  const kind = country.isInternational
    ? 'international buyer'
    : 'domestic customer';
  return `Customer country: ${country.countryName} (${how}, ${kind} — do not re-derive from phone number)`;
}

/** Does a rule with this audience apply to this customer? Unknown country → every rule applies. */
export function ruleAppliesToCountry(
  audience: string | null | undefined,
  country: CustomerCountry,
): boolean {
  if (country.isInternational === null) return true;
  if (audience === 'international') return country.isInternational;
  if (audience === 'domestic') return !country.isInternational;
  return true;
}

/**
 * The behavior rules this customer's prompt and Validate may see: rules whose audience does not
 * match are left out. Rule text is never changed; the caller's list is never mutated.
 */
export function gateRulesForCountry<T extends { audience?: string | null }>(
  rules: T[] | null | undefined,
  country: CustomerCountry,
): T[] {
  return (rules || []).filter((r) => ruleAppliesToCountry(r.audience, country));
}
