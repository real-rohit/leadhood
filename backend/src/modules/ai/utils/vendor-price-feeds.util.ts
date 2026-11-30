/**
 * Vendor price feeds (pure parsers and the checks of the daily price sync, VendorPricesService).
 *
 * Sources (machine-readable, no key needed):
 *  - LiteLLM's price list (main source): github.com/BerriAI/litellm model_prices_and_context_window.json
 *  - OpenRouter /api/v1/models (fills models LiteLLM does not list; text models only)
 * Vendors without a feed (ElevenLabs, HeyGen, Higgsfield, Meta WhatsApp, fal, Replicate, Runway…)
 * get a "last checked" date instead, and an alert when it is older than the policy allows. fal and
 * ElevenLabs also have their own price API, and fal / Runway / ElevenLabs / Luma / Kling a balance
 * check (vendor-account-apis.util): while the price API answers, its reminder is not needed.
 */
import {
  mergeRates,
  normalizeModelId,
  livePriceKey,
  type EntryStatus,
  type FieldStatus,
  type LivePriceKind,
  type LiveVendor,
  type VendorPricePolicy,
} from './vendor-price-overlay.util.js';

export const LITELLM_PRICES_URL =
  'https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json';
export const OPENROUTER_MODELS_URL = 'https://openrouter.ai/api/v1/models';

/** platform_settings key of the sync status (last run, per-source result, last stale alert). */
export const VENDOR_PRICE_SYNC_SETTING_KEY = 'vendorPriceSync';

export interface FeedPrice {
  key: string;
  vendor: LiveVendor;
  model: string;
  kind: LivePriceKind;
  rates: Record<string, number>;
  source: 'litellm' | 'openrouter';
  /** The id as the feed writes it (first one, when several ids normalize to the same model). */
  sourceModel: string;
}

/** USD per token (feed unit) → USD per 1M tokens (our unit), without float noise. */
const perM = (v: unknown): number | null => {
  const n = typeof v === 'string' ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) return null;
  return Math.round(n * 1_000_000 * 1e6) / 1e6;
};
const plain = (v: unknown): number | null => {
  const n = typeof v === 'string' ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) return null;
  return Math.round(n * 1e9) / 1e9;
};

function put(out: Map<string, FeedPrice>, p: FeedPrice) {
  const prev = out.get(p.key);
  if (!prev) {
    out.set(p.key, p);
    return;
  }
  // Several feed ids for one model (dated and undated): keep the higher price per field.
  for (const [f, v] of Object.entries(p.rates)) prev.rates[f] = Math.max(prev.rates[f] ?? 0, v);
}

const LITELLM_VENDOR: Record<string, LiveVendor> = { anthropic: 'claude', gemini: 'gemini' };

/** LiteLLM price list → prices of the wanted models (keys from livePriceKey). */
export function parseLiteLlmPrices(json: unknown, wanted: Set<string>): FeedPrice[] {
  const out = new Map<string, FeedPrice>();
  if (!json || typeof json !== 'object') return [];
  for (const [id, raw] of Object.entries(json as Record<string, any>)) {
    if (!raw || typeof raw !== 'object') continue;
    const vendor = LITELLM_VENDOR[String(raw.litellm_provider || '')];
    if (!vendor) continue;
    const key = livePriceKey(vendor, id);
    if (!wanted.has(key)) continue;
    const model = normalizeModelId(vendor, id);
    const mode = String(raw.mode || '');
    const rates: Record<string, number> = {};
    let kind: LivePriceKind;
    if (mode === 'video_generation') {
      kind = 'media';
      const s = plain(raw.output_cost_per_second);
      if (s !== null) rates.usdPerSecond = s;
    } else if (mode === 'embedding') {
      kind = 'embedding';
      const fields: Array<[string, unknown]> = [
        ['text', raw.input_cost_per_token],
        ['image', raw.input_cost_per_image_token],
        ['audio', raw.input_cost_per_audio_token],
        ['video', raw.input_cost_per_video_token],
      ];
      for (const [f, v] of fields) {
        const n = perM(v);
        if (n !== null) rates[f] = n;
      }
    } else {
      kind = 'tokens';
      const input = perM(raw.input_cost_per_token);
      const output = perM(raw.output_cost_per_token);
      if (input === null || output === null) continue;
      rates.input = input;
      rates.output = output;
      const cached = perM(raw.cache_read_input_token_cost);
      if (cached !== null) rates.cached = cached;
    }
    if (!Object.keys(rates).length) continue;
    put(out, { key, vendor, model, kind, rates, source: 'litellm', sourceModel: id });
  }
  return [...out.values()];
}

const OPENROUTER_VENDOR: Record<string, LiveVendor> = { anthropic: 'claude', google: 'gemini' };

/** OpenRouter model list → text prices of the wanted models (variants like ":free" are skipped). */
export function parseOpenRouterPrices(json: unknown, wanted: Set<string>): FeedPrice[] {
  const out = new Map<string, FeedPrice>();
  const data = (json as { data?: unknown })?.data;
  if (!Array.isArray(data)) return [];
  for (const m of data) {
    const id = String(m?.id || '');
    if (!id || id.includes(':')) continue;
    const vendor = OPENROUTER_VENDOR[id.split('/')[0]];
    if (!vendor) continue;
    const key = livePriceKey(vendor, id);
    if (!wanted.has(key)) continue;
    const input = perM(m?.pricing?.prompt);
    const output = perM(m?.pricing?.completion);
    if (input === null || output === null || (input === 0 && output === 0)) continue;
    const rates: Record<string, number> = { input, output };
    const cached = perM(m?.pricing?.input_cache_read);
    if (cached !== null && cached > 0) rates.cached = cached;
    put(out, { key, vendor, model: normalizeModelId(vendor, id), kind: 'tokens', rates, source: 'openrouter', sourceModel: id });
  }
  return [...out.values()];
}

/** The first feed wins per model; later feeds only fill models it does not have. */
export function combineFeeds(...feeds: FeedPrice[][]): Map<string, FeedPrice> {
  const out = new Map<string, FeedPrice>();
  for (const feed of feeds) for (const p of feed) if (!out.has(p.key)) out.set(p.key, p);
  return out;
}

/** Kind of a used model that no feed lists (for the row shown to the super admin). */
export function guessPriceKind(model: string): LivePriceKind {
  const m = model.toLowerCase();
  if (/veo/.test(m)) return 'media';
  if (/embedding/.test(m)) return 'embedding';
  return 'tokens';
}

export type RowStatus = EntryStatus | 'not_in_feed' | 'manual';

/** A row's status and the price billed now (same rules as the cost functions). */
export function evaluatePriceRow(
  base: Record<string, number>,
  live: Record<string, number> | null | undefined,
  approved: Record<string, number> | null | undefined,
  policy: VendorPricePolicy,
): { status: RowStatus; effective: Record<string, number>; fields: Record<string, FieldStatus> } {
  if (!live || !Object.keys(live).length) return { status: 'not_in_feed', effective: { ...base }, fields: {} };
  const r = mergeRates(base, live, approved, policy);
  // Nothing in common (e.g. our row bills per call, the feed per second): treat as missing.
  if (!Object.keys(r.fields).length) return { status: 'not_in_feed', effective: { ...base }, fields: {} };
  return { status: r.status, effective: r.value, fields: r.fields };
}

// ---------------------------------------------------------------------------------------------
// Vendors without a feed
// ---------------------------------------------------------------------------------------------

export interface ManualPriceVendor {
  key: string;
  vendor: string;
  label: string;
  /** Where our price lives in code / settings. */
  where: string;
  pricePage: string;
}

export const MANUAL_PRICE_VENDORS: ManualPriceVendor[] = [
  {
    key: 'manual:elevenlabs',
    vendor: 'elevenlabs',
    label: 'ElevenLabs (voice)',
    where: 'Voice / video price table (elevenlabs:*) and the Video Studio voice table',
    pricePage: 'https://elevenlabs.io/pricing/api',
  },
  {
    key: 'manual:heygen',
    vendor: 'heygen',
    label: 'HeyGen (avatar video)',
    where: "An org's own HeyGen plan, or Leadhood's (shared connection / platform key) charged at HEYGEN_PLATFORM_USD_PER_SECOND or a heygen:* price row",
    pricePage: 'https://www.heygen.com/api-pricing',
  },
  {
    key: 'manual:higgsfield',
    vendor: 'higgsfield',
    label: 'Higgsfield (video)',
    where: 'Voice / video price table (higgsfield:*) and the Video Studio model table',
    pricePage: 'https://higgsfield.ai/pricing',
  },
  {
    key: 'manual:meta_whatsapp',
    vendor: 'meta_whatsapp',
    label: 'Meta WhatsApp templates',
    where: 'WhatsApp Cloud API template rates per country',
    pricePage: 'https://developers.facebook.com/docs/whatsapp/pricing',
  },
  {
    key: 'manual:fal',
    vendor: 'fal',
    label: 'fal.ai (video)',
    where: 'Voice / video price table (fal:*) and the Video Studio model table',
    pricePage: 'https://fal.ai/pricing',
  },
  {
    key: 'manual:replicate',
    vendor: 'replicate',
    label: 'Replicate (video)',
    where: 'Voice / video price table (replicate:*) and the Video Studio model table',
    pricePage: 'https://replicate.com/pricing',
  },
  {
    key: 'manual:runway',
    vendor: 'runway',
    label: 'Runway (video)',
    where: 'Voice / video price table (runway:*) and the Video Studio model table',
    pricePage: 'https://docs.dev.runwayml.com/guides/pricing/',
  },
  {
    key: 'manual:kling',
    vendor: 'kling',
    label: 'Kling (video)',
    where: 'Voice / video price table (kling:*)',
    pricePage: 'https://klingai.com/global/dev/pricing',
  },
  {
    key: 'manual:luma',
    vendor: 'luma',
    label: 'Luma (video)',
    where: 'Voice / video price table (luma:*)',
    pricePage: 'https://lumalabs.ai/api/pricing',
  },
];

/** True when a price nobody can fetch was never checked, or was checked more than `maxDays` ago. */
export function isPriceCheckStale(lastVerifiedAt: Date | string | null | undefined, now: Date, maxDays: number): boolean {
  if (!lastVerifiedAt) return true;
  const t = new Date(lastVerifiedAt).getTime();
  if (!Number.isFinite(t)) return true;
  return now.getTime() - t > maxDays * 24 * 3600 * 1000;
}

// ---------------------------------------------------------------------------------------------
// Alerts to the platform owner (super admins)
// ---------------------------------------------------------------------------------------------

/** Statuses the owner hears about (a live price differs from ours). */
export const ALERT_STATUSES: RowStatus[] = ['raised', 'lowered', 'pending_lower', 'rejected'];

/** Same status + same live numbers = already told; a new number or status is a new alert. */
export function priceAlertFingerprint(status: RowStatus, live: Record<string, number> | null | undefined): string {
  const nums = live
    ? Object.keys(live)
        .sort()
        .map((k) => `${k}=${live[k]}`)
        .join(',')
    : '';
  return `${status}|${nums}`;
}

export interface AlertRow {
  key: string;
  model: string;
  vendor: string;
  status: RowStatus;
  base: Record<string, number>;
  live: Record<string, number> | null;
  alertedFingerprint: string | null;
}

export function rowsToAlert(rows: AlertRow[]): AlertRow[] {
  return rows.filter(
    (r) => ALERT_STATUSES.includes(r.status) && priceAlertFingerprint(r.status, r.live) !== (r.alertedFingerprint ?? ''),
  );
}

const STATUS_TEXT: Record<string, string> = {
  raised: 'price went up, now billed at the new price',
  lowered: 'price went down a little, now billed at the new price',
  pending_lower: 'price went down, waiting for your review (still billed at our price)',
  rejected: 'feed price looks wrong (more than 5x off), ignored',
};

const fmt = (r: Record<string, number> | null) =>
  r
    ? Object.keys(r)
        .sort()
        .map((k) => `${k} ${r[k]}`)
        .join(', ')
    : '-';

/** One in-app notification for a sync: the changed prices, then the prices nobody checked lately. */
export function vendorPriceAlertText(
  changed: AlertRow[],
  stale: Array<{ label: string }>,
  maxDays: number,
): { title: string; content: string } | null {
  if (!changed.length && !stale.length) return null;
  const lines: string[] = [];
  for (const r of changed.slice(0, 6)) {
    lines.push(`${r.model}: ${STATUS_TEXT[r.status] ?? r.status} (ours ${fmt(r.base)}; feed ${fmt(r.live)})`);
  }
  if (changed.length > 6) lines.push(`and ${changed.length - 6} more`);
  if (stale.length) {
    lines.push(`Not checked in ${maxDays} days: ${stale.map((s) => s.label).join(', ')}`);
  }
  const title = changed.length
    ? `Vendor prices: ${changed.length} change${changed.length === 1 ? '' : 's'}`
    : `Vendor prices: ${stale.length} to check`;
  const content = `${lines.join('. ')}. Open System Console → AI platform → Vendor prices.`;
  return { title, content: content.length > 1000 ? `${content.slice(0, 997)}...` : content };
}
