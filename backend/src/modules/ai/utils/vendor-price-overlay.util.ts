/**
 * Live vendor prices (System Console → AI platform → Vendor prices). A daily job
 * (VendorPricesService) reads machine-readable price feeds (LiteLLM's price list, OpenRouter) for
 * the models we use and keeps them here, in memory, so every cost function can read them
 * synchronously without a query.
 *
 * Order for a price: live feed price → System Console override → hardcoded default. The live price
 * only wins inside these safety rules (protect the margin, never trust a feed blindly):
 *  - higher than ours → used at once (a vendor raise must never be billed at the old price);
 *  - lower than ours by at most `lowerTolerance` → used (rounding / small cuts);
 *  - lower by more → kept at our price until a super admin approves that exact live value;
 *  - more than `maxRatio` times higher or lower → rejected (feed error), our price stays.
 * Each field (input, output, cached…) is checked on its own. Pure: no I/O.
 */

export interface VendorPricePolicy {
  /** A live price may be this much lower (0.02 = 2%) without a review. */
  lowerTolerance: number;
  /** A live price this many times higher or lower than ours is treated as a feed error. */
  maxRatio: number;
  /** Prices without a feed (and used models missing from the feeds) need a check this often. */
  manualMaxAgeDays: number;
}

export const DEFAULT_VENDOR_PRICE_POLICY: VendorPricePolicy = {
  lowerTolerance: 0.02,
  maxRatio: 5,
  manualMaxAgeDays: 60,
};

/** Our vendor names: the ai_usage_logs provider for text / embeddings / Gemini media. */
export type LiveVendor = 'claude' | 'gemini';
/**
 * Voice / video vendors whose own price API we read with our platform key (vendor-account-apis).
 * Their rows are keyed `${vendor}:${model id lowercased}` (the id of the price table / usage logs).
 */
export type ApiPriceVendor = 'fal' | 'elevenlabs';
export const API_PRICE_VENDORS: readonly ApiPriceVendor[] = ['fal', 'elevenlabs'];
export const isApiPriceVendor = (v: unknown): v is ApiPriceVendor => API_PRICE_VENDORS.includes(v as ApiPriceVendor);
export const apiPriceKey = (vendor: ApiPriceVendor, model: string) => `${vendor}:${String(model || '').trim().toLowerCase()}`;
/** tokens: USD per 1M (input, output, cached); embedding: USD per 1M per modality; media: MediaPrice fields. */
export type LivePriceKind = 'tokens' | 'embedding' | 'media';

export interface LivePriceEntry {
  /** `${vendor}:${normalized model}` */
  key: string;
  vendor: LiveVendor | ApiPriceVendor;
  model: string;
  kind: LivePriceKind;
  /** Feed rates in our units (USD per 1M tokens, or usdPerSecond / usdPerCall). */
  rates: Record<string, number>;
  source: string;
  fetchedAt: string;
  /** Rates a super admin approved (lets a bigger cut through). Matches `rates` when approved. */
  approved?: Record<string, number> | null;
}

export type FieldStatus = 'same' | 'raised' | 'lowered' | 'pending_lower' | 'rejected' | 'base';
export type EntryStatus = 'same' | 'raised' | 'lowered' | 'pending_lower' | 'rejected';

const SEVERITY: Record<FieldStatus, number> = { base: 0, same: 1, lowered: 2, raised: 3, pending_lower: 4, rejected: 5 };

const close = (a: number, b: number) => Math.abs(a - b) <= Math.max(1e-12, Math.abs(b) * 1e-9);

/** One price field: the value to bill and why. */
export function mergeRate(
  base: number,
  live: number | null | undefined,
  approved: number | null | undefined,
  policy: VendorPricePolicy = DEFAULT_VENDOR_PRICE_POLICY,
): { value: number; status: FieldStatus } {
  if (typeof live !== 'number' || !Number.isFinite(live) || live < 0) return { value: base, status: 'base' };
  if (!(base > 0)) {
    // Ours is 0 (free) or missing: there is no ratio to judge a feed error by. Keep ours, flag it.
    return close(live, base) ? { value: base, status: 'same' } : { value: base, status: 'rejected' };
  }
  if (close(live, base)) return { value: base, status: 'same' };
  const ratio = live / base;
  if (ratio > policy.maxRatio || ratio < 1 / policy.maxRatio) return { value: base, status: 'rejected' };
  if (ratio > 1) return { value: live, status: 'raised' };
  if (ratio >= 1 - policy.lowerTolerance) return { value: live, status: 'lowered' };
  if (typeof approved === 'number' && close(approved, live)) return { value: live, status: 'lowered' };
  return { value: base, status: 'pending_lower' };
}

/** The worst field status of an entry ('base' fields — no live value — do not count). */
export function worstStatus(statuses: FieldStatus[]): EntryStatus {
  let worst: FieldStatus = 'same';
  for (const s of statuses) if (s !== 'base' && SEVERITY[s] > SEVERITY[worst]) worst = s;
  return worst;
}

/**
 * Merge the numeric fields of `base` that the live entry also has. Fields only in `base` stay; fields
 * only in the feed are ignored (we never start billing a dimension the cost function does not know).
 */
export function mergeRates<T extends Record<string, unknown>>(
  base: T,
  live: Record<string, number> | null | undefined,
  approved?: Record<string, number> | null,
  policy: VendorPricePolicy = DEFAULT_VENDOR_PRICE_POLICY,
  fields?: string[],
): { value: T; status: EntryStatus; fields: Record<string, FieldStatus> } {
  const out: Record<string, unknown> = { ...base };
  const statuses: Record<string, FieldStatus> = {};
  if (!live) return { value: base, status: 'same', fields: statuses };
  for (const f of fields ?? Object.keys(base)) {
    const b = base[f];
    if (typeof b !== 'number' || !(f in live)) continue;
    const r = mergeRate(b, live[f], approved?.[f], policy);
    out[f] = r.value;
    statuses[f] = r.status;
  }
  return { value: out as T, status: worstStatus(Object.values(statuses)), fields: statuses };
}

/**
 * Model id → the form both feeds and our usage logs agree on: lowercase, no provider prefix
 * ("gemini/", "models/", "anthropic/", "google/", Bedrock "us.anthropic."), no Claude date suffix
 * ("-20250929"), no "-latest" / "[1m]" / "-v1:0". OpenRouter's "claude-sonnet-4.5" → "claude-sonnet-4-5".
 */
export function normalizeModelId(vendor: LiveVendor, id: string | null | undefined): string {
  let m = String(id || '').trim().toLowerCase();
  m = m.replace(/\[[^\]]*\]$/, '');
  if (m.includes('/')) m = m.slice(m.lastIndexOf('/') + 1);
  m = m.replace(/^(?:[a-z]{2}\.)?anthropic\./, '');
  m = m.replace(/-v\d+:\d+$/, '').replace(/@\d{8}$/, '');
  m = m.replace(/-latest$/, '');
  if (vendor === 'claude') m = m.replace(/-20\d{6}$/, '').replace(/\./g, '-');
  return m;
}

export const livePriceKey = (vendor: LiveVendor, model: string) => `${vendor}:${normalizeModelId(vendor, model)}`;

// ---------------------------------------------------------------------------------------------
// In-memory cache (filled by VendorPricesService from the vendor_live_prices table)
// ---------------------------------------------------------------------------------------------

let LIVE = new Map<string, LivePriceEntry>();
let POLICY: VendorPricePolicy = DEFAULT_VENDOR_PRICE_POLICY;
let LOADED_AT: string | null = null;

/** Replace the whole cache (one atomic swap, so a lookup never sees half a reload). */
export function setLivePrices(entries: LivePriceEntry[], policy: VendorPricePolicy = DEFAULT_VENDOR_PRICE_POLICY): void {
  const next = new Map<string, LivePriceEntry>();
  for (const e of entries) if (e?.key && e.rates && Object.keys(e.rates).length) next.set(e.key, e);
  LIVE = next;
  POLICY = policy;
  LOADED_AT = new Date().toISOString();
}

export function clearLivePrices(): void {
  LIVE = new Map();
  POLICY = DEFAULT_VENDOR_PRICE_POLICY;
  LOADED_AT = null;
}

export function getLivePrice(vendor: LiveVendor, model: string | null | undefined, kind?: LivePriceKind): LivePriceEntry | null {
  if (!model || LIVE.size === 0) return null;
  const e = LIVE.get(livePriceKey(vendor, model));
  return e && (!kind || e.kind === kind) ? e : null;
}

export function livePriceCacheInfo(): { entries: number; loadedAt: string | null; policy: VendorPricePolicy } {
  return { entries: LIVE.size, loadedAt: LOADED_AT, policy: POLICY };
}

export function currentVendorPricePolicy(): VendorPricePolicy {
  return POLICY;
}

// ---------------------------------------------------------------------------------------------
// Lookups used by the cost functions (synchronous; return `base` untouched when nothing is live)
// ---------------------------------------------------------------------------------------------

type TokenRatesLike = {
  input: number;
  output: number;
  cached: number;
  longPrompt?: { input: number; output: number; cached: number };
};

/**
 * Claude / Gemini text rates with the live price on top. A long-prompt tier (Claude Haiku 5.5) is
 * not in the feeds: when the normal input or output rate went up it is raised by the same factor,
 * never lowered.
 */
export function withLiveTokenRates<T extends TokenRatesLike>(vendor: LiveVendor, model: string, base: T): T {
  const live = getLivePrice(vendor, model, 'tokens');
  if (!live) return base;
  const merged = mergeRates(base, live.rates, live.approved, POLICY, ['input', 'output', 'cached']).value;
  if (base.longPrompt) {
    const up = (k: 'input' | 'output' | 'cached') => (base[k] > 0 ? Math.max(1, merged[k] / base[k]) : 1);
    merged.longPrompt = {
      input: base.longPrompt.input * up('input'),
      output: base.longPrompt.output * up('output'),
      cached: base.longPrompt.cached * up('cached'),
    };
  }
  return merged;
}

/** Embedding per-modality prices (USD per 1M) with the live price on top. */
export function withLiveEmbeddingRates<T extends Record<string, number>>(model: string, base: T): T {
  const live = getLivePrice('gemini', model, 'embedding');
  if (!live) return base;
  return mergeRates(base, live.rates, live.approved, POLICY).value;
}

/** A fal / ElevenLabs model price read from the vendor's own price API (null when none is loaded). */
export function getLiveApiMediaPrice(vendor: string, model: string | null | undefined): LivePriceEntry | null {
  const v = (vendor || '').toLowerCase();
  if (!model || LIVE.size === 0 || !isApiPriceVendor(v)) return null;
  const e = LIVE.get(apiPriceKey(v, model));
  return e && e.kind === 'media' ? e : null;
}

/**
 * A voice / video price row (after System Console overrides) with the live price on top: the Veo
 * feed price for Gemini, the vendor's price API for fal / ElevenLabs. Same safety rules.
 */
export function withLiveMediaPrice<T extends { usdPer1kChars?: number; usdPerSecond?: number; usdPerCall?: number }>(
  vendor: string,
  model: string | null | undefined,
  base: T | null,
): T | null {
  if (!base) return base;
  const v = (vendor || '').toLowerCase();
  const live = v === 'gemini' ? getLivePrice('gemini', model, 'media') : getLiveApiMediaPrice(v, model);
  if (!live) return base;
  return mergeRates(base as Record<string, unknown>, live.rates, live.approved, POLICY).value as T;
}
