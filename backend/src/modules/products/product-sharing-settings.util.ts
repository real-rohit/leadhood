import { resolveExportPricing, type ExportPricingSettings } from './export-price.util.js';

/**
 * How the AI shares products on chat.
 * Stored in `organizations.settings.productSharing`, edited in Settings → Product sharing.
 */
export type ProductSharingSettings = {
  /** Different products (varieties) shown in one reply. */
  productsPerReply: number;
  /** Photos sent per product. */
  maxPhotosPerProduct: number;
  /** Send product videos (WhatsApp video) along with photos. */
  sendVideos: boolean;
  /** Videos sent per product when sendVideos is on. */
  maxVideosPerProduct: number;
  /** Don't resend photos/videos this chat already received. */
  skipAlreadySent: boolean;
  /** After this many days, media may be sent again. */
  resendAfterDays: number;
  /** Show different varieties first (e.g. Statuario, Bianco…) instead of several lots of one stone. */
  groupByVariety: boolean;
  /** When the customer asks for one variety, how many of its lots to show. */
  lotsPerVariety: number;
  /** AI writes a short description + search tags per stone variety from its photo (item 6). */
  autoDescribeProducts: boolean;
  /** Log product names customers ask for that the catalog does not have (item 8 report). */
  trackMissingDemand: boolean;
  /** Export pricing (export-price.util.ts): customers outside the home country see e.g. FOB USD/sqm. */
  exportPricingEnabled: boolean;
  exportPriceAddPerUnit: number;
  exportPriceUnitFactor: number;
  exportPriceExchangeRate: number;
  exportPriceCurrency: string;
  exportPriceUnit: string;
  exportPriceTerm: string;
};

export const DEFAULT_PRODUCT_SHARING: ProductSharingSettings = {
  productsPerReply: 3,
  maxPhotosPerProduct: 1,
  sendVideos: true,
  maxVideosPerProduct: 1,
  skipAlreadySent: true,
  resendAfterDays: 30,
  groupByVariety: true,
  lotsPerVariety: 3,
  autoDescribeProducts: true,
  trackMissingDemand: true,
  exportPricingEnabled: false,
  exportPriceAddPerUnit: 0,
  exportPriceUnitFactor: 1,
  exportPriceExchangeRate: 1,
  exportPriceCurrency: 'USD',
  exportPriceUnit: 'sqm',
  exportPriceTerm: 'FOB',
};

function clampInt(raw: unknown, min: number, max: number, fallback: number): number {
  const n = typeof raw === 'number' ? raw : Number.parseInt(String(raw ?? ''), 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

function bool(raw: unknown, fallback: boolean): boolean {
  return typeof raw === 'boolean' ? raw : fallback;
}

/** Settings with defaults filled in and every number kept in a safe range. */
export function resolveProductSharingSettings(raw: unknown): ProductSharingSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const d = DEFAULT_PRODUCT_SHARING;
  return {
    productsPerReply: clampInt(r.productsPerReply, 1, 5, d.productsPerReply),
    maxPhotosPerProduct: clampInt(r.maxPhotosPerProduct, 1, 3, d.maxPhotosPerProduct),
    sendVideos: bool(r.sendVideos, d.sendVideos),
    maxVideosPerProduct: clampInt(r.maxVideosPerProduct, 1, 2, d.maxVideosPerProduct),
    skipAlreadySent: bool(r.skipAlreadySent, d.skipAlreadySent),
    resendAfterDays: clampInt(r.resendAfterDays, 1, 365, d.resendAfterDays),
    groupByVariety: bool(r.groupByVariety, d.groupByVariety),
    lotsPerVariety: clampInt(r.lotsPerVariety, 1, 5, d.lotsPerVariety),
    autoDescribeProducts: bool(r.autoDescribeProducts, d.autoDescribeProducts),
    trackMissingDemand: bool(r.trackMissingDemand, d.trackMissingDemand),
    ...exportFields(resolveExportPricing(r)),
  };
}

function exportFields(e: ExportPricingSettings) {
  return {
    exportPricingEnabled: e.enabled,
    exportPriceAddPerUnit: e.addPerUnit,
    exportPriceUnitFactor: e.unitFactor,
    exportPriceExchangeRate: e.exchangeRate,
    exportPriceCurrency: e.currency,
    exportPriceUnit: e.unit,
    exportPriceTerm: e.term,
  };
}

/** The export-pricing part of the sharing settings; home country = the org's defaultCountryCode. */
export function exportPricingOf(
  s: ProductSharingSettings,
  defaultCountryCode?: string | null,
): ExportPricingSettings {
  return resolveExportPricing(s, defaultCountryCode);
}
