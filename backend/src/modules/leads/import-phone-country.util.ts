/**
 * Lead import: when may the default country code (usually 91) be put in front of a phone?
 *
 * The old rule prepended it to every number of 10 digits or fewer. Foreign numbers that already
 * carry their own code but are short (Singapore "6596166111" = +65 9616 6111, Lebanon "9613254080" =
 * +961 3 254080) then became "91…" — wrong WhatsApp number, and the lead looked Indian.
 *
 * Pure functions, zero I/O.
 */

const INDIA_WORDS = /^(india|bharat|bhārat|in|ind|hindustan|भारत|इंडिया)$/i;
const COUNTRY_KEY = /^(country|country ?name|desh|nation|देश)$/i;

/** The row's country as written in the file (extra column or fact), or null. */
export function importRowCountry(row: {
  country?: unknown;
  extraFields?: Record<string, unknown> | null;
  facts?: Record<string, unknown> | null;
}): string | null {
  const pick = (v: unknown): string | null =>
    typeof v === 'string' && v.trim() ? v.trim() : null;
  const direct = pick(row.country);
  if (direct) return direct;
  for (const src of [row.extraFields, row.facts]) {
    if (!src || typeof src !== 'object') continue;
    for (const [k, v] of Object.entries(src)) {
      if (COUNTRY_KEY.test(k.trim())) {
        const val = pick(v);
        if (val) return val;
      }
    }
  }
  return null;
}

export function isIndiaCountryName(country: string | null | undefined): boolean {
  return !!country && INDIA_WORDS.test(country.trim());
}

/**
 * Should `defaultCode` be prepended to these local-looking digits?
 * - never when the file wrote the number with "+" or "00" (it already has its code)
 * - never when the row says the contact is in another country
 * - otherwise the old rule: 10 digits or fewer and not already starting with the code
 */
export function shouldPrependDefaultCountryCode(args: {
  rawPhone: string;
  digits: string;
  defaultCode: string;
  rowCountry: string | null;
}): boolean {
  const { rawPhone, digits, defaultCode, rowCountry } = args;
  if (!defaultCode) return false;
  const raw = rawPhone.trim();
  if (raw.startsWith('+') || raw.startsWith('00')) return false;
  if (rowCountry && defaultCode === '91' && !isIndiaCountryName(rowCountry)) return false;
  return digits.length <= 10 && !digits.startsWith(defaultCode);
}
