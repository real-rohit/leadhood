/**
 * Export pricing: customers whose phone is outside the org's home country see product prices
 * converted to an export price (e.g. FOB USD per sqm) instead of the home price (₹ per sqft).
 * Pure functions — no DB — so behaviour is unit-tested. Settings live in
 * `organizations.settings.productSharing` (exportPricing* fields); the home country is the org's
 * one country code, `organizations.settings.defaultCountryCode` (AI Orchestration → Business
 * Identity), not a setting of its own.
 *
 * Export price = (basePrice + addPerUnit) × unitFactor ÷ exchangeRate, rounded to 2 decimals.
 * Stone Expert: (₹/sqft + 45) × 10.76 ÷ 90 = USD/sqm FOB.
 */

import {
  DEFAULT_PHONE_COUNTRY_CODE,
  normalizeDefaultCountryCode,
} from '../leads/utils/phone.util.js';

export type ExportPricingSettings = {
  /** Off by default: no org gets converted prices until it turns this on. */
  enabled: boolean;
  /** The org's defaultCountryCode (digits). Numbers starting with it see the home price. */
  homeCountryCode: string;
  /** Added to basePrice (home currency, per home unit) before conversion — packing, inland freight… */
  addPerUnit: number;
  /** Home unit → export unit (sqft → sqm = 10.76). */
  unitFactor: number;
  /** Home currency per 1 export currency (₹ per USD). */
  exchangeRate: number;
  currency: string;
  unit: string;
  /** Price term shown with the price (FOB, CIF…). */
  term: string;
};

export const DEFAULT_EXPORT_PRICING: ExportPricingSettings = {
  enabled: false,
  homeCountryCode: DEFAULT_PHONE_COUNTRY_CODE,
  addPerUnit: 0,
  unitFactor: 1,
  exchangeRate: 1,
  currency: 'USD',
  unit: 'sqm',
  term: 'FOB',
};

/** A string/number as text; anything else (objects, null) as ''. */
function scalar(raw: unknown): string {
  return typeof raw === 'string' || typeof raw === 'number' ? String(raw) : '';
}

function num(raw: unknown, min: number, max: number, fallback: number): number {
  const n = typeof raw === 'number' ? raw : Number.parseFloat(scalar(raw));
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function text(raw: unknown, fallback: string, maxLen = 12): string {
  const s = typeof raw === 'string' ? raw.trim() : '';
  return s ? s.slice(0, maxLen) : fallback;
}

/**
 * Reads the flat exportPricing* fields of productSharing settings, defaults filled in.
 * `defaultCountryCode` is organizations.settings.defaultCountryCode (falls back to 91).
 */
export function resolveExportPricing(
  raw: unknown,
  defaultCountryCode?: string | null,
): ExportPricingSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<
    string,
    unknown
  >;
  const d = DEFAULT_EXPORT_PRICING;
  return {
    enabled:
      typeof r.exportPricingEnabled === 'boolean'
        ? r.exportPricingEnabled
        : d.enabled,
    homeCountryCode: normalizeDefaultCountryCode(defaultCountryCode),
    addPerUnit: num(r.exportPriceAddPerUnit, 0, 1_000_000, d.addPerUnit),
    unitFactor: num(r.exportPriceUnitFactor, 0.0001, 10_000, d.unitFactor),
    exchangeRate: num(
      r.exportPriceExchangeRate,
      0.0001,
      1_000_000,
      d.exchangeRate,
    ),
    currency: text(r.exportPriceCurrency, d.currency),
    unit: text(r.exportPriceUnit, d.unit),
    term: text(r.exportPriceTerm, d.term),
  };
}

/**
 * True when the phone is clearly outside the home country. A number starting with the home code is
 * domestic; so is a bare local number (≤ 10 digits, no "+"/"00") and no phone (e.g. Instagram) —
 * when in doubt, the customer sees the normal price. A "+"/"00" prefix marks the country code
 * explicitly, so a short foreign number (Singapore +65 9123 4567 = 10 digits) still counts.
 */
export function isExportPhone(
  phone: string | null | undefined,
  homeCountryCode: string,
): boolean {
  const raw = String(phone ?? '').trim();
  let digits = raw.replace(/\D/g, '');
  const explicitCode = raw.startsWith('+') || digits.startsWith('00');
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.length < 7 || (!explicitCode && digits.length <= 10)) return false;
  return !digits.startsWith(homeCountryCode);
}

/** Currencies treated as the home currency (no currency on a product = home). */
const HOME_CURRENCIES = new Set(['', 'INR']);

/**
 * basePrice in the home currency/unit → export price, or null when there is no price. A product
 * priced in another currency is not converted again: already in the export currency → that price
 * as is; any other currency → null ("Price on Request"), never a wrong number.
 */
export function toExportPrice(
  basePrice: unknown,
  s: Pick<
    ExportPricingSettings,
    'addPerUnit' | 'unitFactor' | 'exchangeRate' | 'currency'
  >,
  productCurrency?: string | null,
): number | null {
  const p = Number.parseFloat(scalar(basePrice));
  if (!Number.isFinite(p) || p <= 0) return null;
  const cur = String(productCurrency ?? '')
    .trim()
    .toUpperCase();
  if (!HOME_CURRENCIES.has(cur)) {
    return cur === s.currency.toUpperCase() ? Math.round(p * 100) / 100 : null;
  }
  return (
    Math.round((((p + s.addPerUnit) * s.unitFactor) / s.exchangeRate) * 100) /
    100
  );
}

/** Follow-up text for an export buyer: sentences with a home-currency price dropped. */
export function followupTextForExportBuyer(
  text: string,
  fallback: string,
): string {
  if (findHomeCurrencyFigures(text).length === 0) return text;
  return withoutHomePrices(text) || fallback;
}

/** "27.86 USD/sqm FOB" */
export function formatExportPrice(
  value: number,
  s: ExportPricingSettings,
): string {
  return `${value.toFixed(2)} ${s.currency}/${s.unit} ${s.term}`.trim();
}

// ₹ 185 · Rs. 185 · INR 185 · 185 rupees · 185/- — with an optional "/sqft"-style unit after it.
const HOME_MONEY =
  /(?:₹|\brs\.?|\binr)\s*[\d,]+(?:\.\d+)?(?:\s*[-–]\s*[\d,]+(?:\.\d+)?)?(?:\s*(?:k|l|lakh|lac)\b)?(?:\s*(?:\/|per)\s*[a-z.]+)?|[\d,]+(?:\.\d+)?\s*(?:rupees|rupaye|\/-)/gi;

/** Home-currency money figures in a text, as written (empty = none). */
export function findHomeCurrencyFigures(
  textIn: string | null | undefined,
): string[] {
  return [...String(textIn ?? '').matchAll(HOME_MONEY)].map((m) => m[0].trim());
}

/**
 * Caption without home-currency prices: "South Black (Block 4) - ₹185/sqft" → "South Black (Block 4)".
 */
export function stripHomeCurrencyFromCaption(caption: string): string {
  return caption
    .replace(
      new RegExp(`\\s*[-–—|:,(]?\\s*(?:${HOME_MONEY.source})\\s*\\)?`, 'gi'),
      '',
    )
    .replace(/\s*[-–—|:,]\s*$/, '')
    .trim();
}

/** Description lines that carry a home price ("Price: ₹185", "Price: Price on Request") are dropped. */
export function stripPriceLines(
  description: string | null | undefined,
): string | null | undefined {
  if (!description) return description;
  return description
    .split('\n')
    .filter(
      (l) =>
        !/^\s*(price|rate)\s*:/i.test(l) &&
        findHomeCurrencyFigures(l).length === 0,
    )
    .join('\n');
}

/** Text without the sentences that carry a home-currency price; line breaks are kept. */
export function withoutHomePrices(textIn: string | null | undefined): string {
  return (
    String(textIn ?? '')
      .split('\n')
      // A line that only carried a price is dropped; blank lines the author wrote are kept.
      .flatMap((line) => {
        const kept = line
          .split(/(?<=[.!?])\s+/)
          .filter((part) => findHomeCurrencyFigures(part).length === 0)
          .join(' ')
          .trim();
        return kept || !line.trim() ? [kept] : [];
      })
      .join('\n')
      .trim()
  );
}
