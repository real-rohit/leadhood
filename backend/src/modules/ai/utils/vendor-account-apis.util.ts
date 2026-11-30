/**
 * Vendor account APIs (pure parsers and the reconciliation math of the daily price sync,
 * VendorPricesService). Called with Leadhood's platform keys only (System Console → AI platform →
 * keys, or the VENDOR_API_KEY env), never an org's own key.
 *
 *  1. Price APIs: the vendor's own list price per model, read daily and billed under the same safety
 *     rules as the LiteLLM / OpenRouter feeds (vendor-price-overlay).
 *       - fal.ai   GET https://api.fal.ai/v1/models/pricing?endpoint_id=…  (unit_price per unit)
 *       - ElevenLabs GET https://api.elevenlabs.io/v1/models  (model_rates.character_cost_multiplier)
 *  2. Balance / usage checks: what the vendor really charged us for a period, next to what our
 *     ai_usage_logs say we spent there. A vendor that charged materially more than our logs means a
 *     silent price change (or spend we do not log): "real cost higher than we charge".
 *       - fal.ai   GET https://api.fal.ai/v1/models/usage  (USD cost per endpoint)
 *       - Runway   GET /v1/organization (creditBalance), POST /v1/organization/usage (credits per day)
 *       - ElevenLabs GET /v1/user/subscription (character_count = credits used this period)
 *       - Luma     GET /dream-machine/v1/credits (credit_balance)
 *       - Kling    GET /account/costs (resource pack remaining_quantity; JWT from access key + secret)
 * Every parser is defensive: an unknown or partial payload gives null / an empty list, never a throw.
 * HeyGen and Google Flow run on the customer's own account and Meta WhatsApp is billed to the
 * customer's own WABA, so they are not checked here. Higgsfield and Replicate have no documented
 * price or balance API: they keep the "last checked" reminder.
 */
import { createHmac } from 'node:crypto';

export const FAL_PRICING_URL = 'https://api.fal.ai/v1/models/pricing';
export const FAL_USAGE_URL = 'https://api.fal.ai/v1/models/usage';
export const ELEVENLABS_MODELS_URL = 'https://api.elevenlabs.io/v1/models';
export const ELEVENLABS_SUBSCRIPTION_URL =
  'https://api.elevenlabs.io/v1/user/subscription';
export const RUNWAY_API_URL = 'https://api.dev.runwayml.com/v1';
export const RUNWAY_API_VERSION = '2024-11-06';
export const LUMA_CREDITS_URL =
  'https://api.lumalabs.ai/dream-machine/v1/credits';
export const KLING_COSTS_URL =
  'https://api-singapore.klingai.com/account/costs';

/** Runway API credits cost $0.01 each (Runway API pricing; our Runway table uses the same rate). */
export const RUNWAY_USD_PER_CREDIT = 0.01;
/**
 * ElevenLabs API list price of 1,000 credits ($0.08: Multilingual v2 / v3 at multiplier 1, Flash /
 * Turbo at 0.5 = $0.04). A model's live price per 1k characters = multiplier × this.
 */
export const ELEVENLABS_USD_PER_1K_CREDITS = 0.08;

/** Vendors with an account check, and what each one reports. */
export type AccountVendor = 'fal' | 'runway' | 'elevenlabs' | 'luma' | 'kling';
export const ACCOUNT_VENDORS: readonly AccountVendor[] = [
  'fal',
  'runway',
  'elevenlabs',
  'luma',
  'kling',
];

export const ACCOUNT_VENDOR_LABELS: Record<AccountVendor, string> = {
  fal: 'fal.ai',
  runway: 'Runway',
  elevenlabs: 'ElevenLabs',
  luma: 'Luma',
  kling: 'Kling',
};

/** How each vendor is checked (shown in the Vendor prices tab and get_vendor_prices). */
export const ACCOUNT_CHECK_METHOD: Record<
  AccountVendor,
  { priceApi: boolean; check: string; verified: boolean }
> = {
  fal: {
    priceApi: true,
    check: 'Usage API: USD cost per model for the last 7 days',
    verified: false,
  },
  runway: {
    priceApi: false,
    check:
      'Usage API: credits per model for the last 7 days ($0.01 a credit) and the credit balance',
    verified: true,
  },
  elevenlabs: {
    priceApi: true,
    check:
      'Subscription: credits used since the last check, against the characters we logged',
    verified: true,
  },
  luma: {
    priceApi: false,
    check: 'Credit balance: the drop since the last check',
    verified: false,
  },
  kling: {
    priceApi: false,
    check: 'Resource packs: the drop in remaining units since the last check',
    verified: false,
  },
};

const num = (v: unknown): number | null => {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
};
const round = (n: number, d = 6) => Math.round(n * 10 ** d) / 10 ** d;

// ---------------------------------------------------------------------------------------------
// fal.ai
// ---------------------------------------------------------------------------------------------

export interface FalPrice {
  endpointId: string;
  unitPrice: number;
  unit: string;
  currency: string;
}

/** GET /v1/models/pricing → { prices: [{ endpoint_id, unit_price, unit, currency }], next_cursor, has_more } */
export function parseFalPricing(json: unknown): {
  prices: FalPrice[];
  nextCursor: string | null;
} {
  const o = (json && typeof json === 'object' ? json : {}) as Record<
    string,
    any
  >;
  const list = Array.isArray(o.prices)
    ? o.prices
    : Array.isArray(o.data)
      ? o.data
      : [];
  const prices: FalPrice[] = [];
  for (const p of list) {
    const endpointId =
      typeof p?.endpoint_id === 'string' ? p.endpoint_id.trim() : '';
    const unitPrice = num(p?.unit_price);
    if (!endpointId || unitPrice === null || unitPrice < 0) continue;
    prices.push({
      endpointId,
      unitPrice,
      unit: String(p?.unit ?? '')
        .trim()
        .toLowerCase(),
      currency:
        String(p?.currency ?? 'USD')
          .trim()
          .toUpperCase() || 'USD',
    });
  }
  const nextCursor =
    o.has_more && typeof o.next_cursor === 'string' && o.next_cursor
      ? o.next_cursor
      : null;
  return { prices, nextCursor };
}

/**
 * A fal unit price in our price-row fields. Per second → usdPerSecond; per video / image / request
 * → usdPerCall. Any other unit (GPU seconds, megapixels, 5-second blocks…) or a non-USD currency is
 * not mapped: the row is shown but nothing is billed from it.
 */
export function falPriceToRates(
  p: Pick<FalPrice, 'unitPrice' | 'unit' | 'currency'>,
): Record<string, number> | null {
  if (p.currency && p.currency !== 'USD') return null;
  const u = p.unit
    .replace(/^per\s+/, '')
    .replace(/^1\s+/, '')
    .trim();
  if (/^(second|seconds|sec|secs|s)$/.test(u))
    return { usdPerSecond: round(p.unitPrice, 9) };
  if (
    /^(video|videos|image|images|request|requests|call|calls|generation|generations)$/.test(
      u,
    )
  ) {
    return { usdPerCall: round(p.unitPrice, 9) };
  }
  return null;
}

/**
 * GET /v1/models/usage → { time_series: [{ bucket, results: [{ endpoint_id, unit, quantity,
 * unit_price, cost | cost_total, currency }] }], summary?: [...], next_cursor, has_more }.
 * The USD cost of every line (cost_total, else cost, else quantity × unit_price), per endpoint.
 */
export function parseFalUsage(json: unknown): {
  usd: number;
  byEndpoint: Record<string, number>;
  lines: number;
  nextCursor: string | null;
} {
  const o = (json && typeof json === 'object' ? json : {}) as Record<
    string,
    any
  >;
  const lines: any[] = [];
  if (Array.isArray(o.time_series)) {
    for (const b of o.time_series)
      if (Array.isArray(b?.results)) lines.push(...b.results);
  } else if (Array.isArray(o.summary)) {
    lines.push(...o.summary);
  } else if (Array.isArray(o.results)) {
    lines.push(...o.results);
  }
  const byEndpoint: Record<string, number> = {};
  let usd = 0;
  let count = 0;
  for (const l of lines) {
    const currency = String(l?.currency ?? 'USD').toUpperCase();
    if (currency !== 'USD') continue;
    const cost =
      num(l?.cost_total) ??
      num(l?.cost) ??
      (num(l?.quantity) !== null && num(l?.unit_price) !== null
        ? num(l.quantity)! * num(l.unit_price)!
        : null);
    if (cost === null) continue;
    const id = String(l?.endpoint_id ?? 'unknown');
    byEndpoint[id] = round((byEndpoint[id] ?? 0) + cost);
    usd += cost;
    count++;
  }
  const nextCursor =
    o.has_more && typeof o.next_cursor === 'string' && o.next_cursor
      ? o.next_cursor
      : null;
  return { usd: round(usd), byEndpoint, lines: count, nextCursor };
}

// ---------------------------------------------------------------------------------------------
// Runway (shapes from the official @runwayml/sdk types)
// ---------------------------------------------------------------------------------------------

/** GET /v1/organization → { creditBalance, tier, usage } */
export function parseRunwayOrganization(
  json: unknown,
): { creditBalance: number } | null {
  const b = num((json as any)?.creditBalance);
  return b === null ? null : { creditBalance: b };
}

/** POST /v1/organization/usage → { results: [{ date, usedCredits: [{ model, amount }] }], models } */
export function parseRunwayUsage(
  json: unknown,
): { credits: number; byModel: Record<string, number>; days: number } | null {
  const results = (json as any)?.results;
  if (!Array.isArray(results)) return null;
  const byModel: Record<string, number> = {};
  let credits = 0;
  for (const day of results) {
    if (!Array.isArray(day?.usedCredits)) continue;
    for (const u of day.usedCredits) {
      const amount = num(u?.amount);
      if (amount === null) continue; // net per day: refunds can make it negative
      const model = String(u?.model ?? 'unknown');
      byModel[model] = (byModel[model] ?? 0) + amount;
      credits += amount;
    }
  }
  return { credits, byModel, days: results.length };
}

// ---------------------------------------------------------------------------------------------
// ElevenLabs (shapes from the official @elevenlabs/elevenlabs-js types)
// ---------------------------------------------------------------------------------------------

export interface ElevenLabsSubscription {
  tier: string | null;
  /** Credits used in the current billing period. */
  characterCount: number;
  characterLimit: number | null;
  nextResetUnix: number | null;
  currency: string | null;
  overageAmount: number | null;
  nextInvoiceCents: number | null;
}

/** GET /v1/user/subscription (snake_case JSON). */
export function parseElevenLabsSubscription(
  json: unknown,
): ElevenLabsSubscription | null {
  const o = json as Record<string, any> | null;
  const count = num(o?.character_count);
  if (!o || count === null) return null;
  return {
    tier: typeof o.tier === 'string' ? o.tier : null,
    characterCount: count,
    characterLimit: num(o.character_limit),
    nextResetUnix: num(o.next_character_count_reset_unix),
    currency: typeof o.currency === 'string' ? o.currency : null,
    overageAmount: num(o.current_overage?.amount),
    nextInvoiceCents: num(o.next_invoice?.amount_due_cents),
  };
}

/** GET /v1/models → [{ model_id, model_rates: { character_cost_multiplier } }] */
export function parseElevenLabsModels(
  json: unknown,
): Array<{ modelId: string; multiplier: number }> {
  const list = Array.isArray(json)
    ? json
    : Array.isArray((json as any)?.models)
      ? (json as any).models
      : [];
  const out: Array<{ modelId: string; multiplier: number }> = [];
  for (const m of list) {
    const modelId = typeof m?.model_id === 'string' ? m.model_id.trim() : '';
    const mult = num(m?.model_rates?.character_cost_multiplier);
    if (!modelId || mult === null || mult < 0) continue;
    const discount = num(m?.model_rates?.cost_discount_multiplier);
    out.push({
      modelId,
      multiplier:
        discount !== null && discount > 0 ? round(mult * discount, 9) : mult,
    });
  }
  return out;
}

/** A credit multiplier as our price row: USD per 1k characters at the API list rate. */
export function elevenLabsRates(multiplier: number): Record<string, number> {
  return {
    usdPer1kChars: round(multiplier * ELEVENLABS_USD_PER_1K_CREDITS, 9),
  };
}

/**
 * Credits used between two subscription reads. Null when the period was reset in between (the
 * counter started again) or the counter went down: no fair number for that window.
 */
export function elevenLabsCreditsUsed(
  prev: { characterCount: number; nextResetUnix: number | null } | null,
  cur: ElevenLabsSubscription,
): number | null {
  if (!prev) return null;
  if ((prev.nextResetUnix ?? null) !== (cur.nextResetUnix ?? null)) return null;
  const d = cur.characterCount - prev.characterCount;
  return d >= 0 ? d : null;
}

// ---------------------------------------------------------------------------------------------
// Luma, Kling (balance only; shapes from third-party docs: unverified)
// ---------------------------------------------------------------------------------------------

/** GET /dream-machine/v1/credits → { credit_balance } */
export function parseLumaCredits(json: unknown): { balance: number } | null {
  const o = json as Record<string, any> | null;
  const b = num(o?.credit_balance) ?? num(o?.balance) ?? num(o?.credits);
  return b === null ? null : { balance: b };
}

/** GET /account/costs → { code: 0, data: { resource_pack_subscribe_infos: [{ remaining_quantity, status }] } } */
export function parseKlingCosts(
  json: unknown,
): { remaining: number; packs: number } | null {
  const o = json as Record<string, any> | null;
  if (o && num(o.code) !== null && num(o.code) !== 0) return null;
  const packs = o?.data?.resource_pack_subscribe_infos;
  if (!Array.isArray(packs)) return null;
  let remaining = 0;
  let n = 0;
  for (const p of packs) {
    const status = String(p?.status ?? 'online');
    if (status === 'expired' || status === 'toBeOnline') continue;
    const r = num(p?.remaining_quantity);
    if (r === null) continue;
    remaining += r;
    n++;
  }
  return { remaining, packs: n };
}

/** Kling API token: HS256 JWT signed with the secret key (saved key = "ACCESS_KEY:SECRET_KEY"). */
export function klingJwt(savedKey: string, now = new Date()): string | null {
  const i = savedKey.indexOf(':');
  if (i <= 0 || i === savedKey.length - 1) return null;
  const ak = savedKey.slice(0, i).trim();
  const sk = savedKey.slice(i + 1).trim();
  const b64 = (v: object) =>
    Buffer.from(JSON.stringify(v)).toString('base64url');
  const t = Math.floor(now.getTime() / 1000);
  const body = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ iss: ak, exp: t + 1800, nbf: t - 5 })}`;
  return `${body}.${createHmac('sha256', sk).update(body).digest('base64url')}`;
}

/** Units spent between two balance reads; null when the balance went up (a top-up) or is missing. */
export function balanceDrop(
  prev: number | null | undefined,
  cur: number | null | undefined,
): number | null {
  if (typeof prev !== 'number' || typeof cur !== 'number') return null;
  const d = prev - cur;
  return d >= 0 ? d : null;
}

// ---------------------------------------------------------------------------------------------
// Reconciliation: what the vendor charged vs what our logs say
// ---------------------------------------------------------------------------------------------

export interface ReconcilePolicy {
  /** Vendor more than this much above our logs (0.05 = 5%) = real cost higher than we charge. */
  threshold: number;
  /** Below this (USD, either side) the window is too small to judge. */
  minUsd: number;
  /** For checks in vendor units (credits / characters): below this many units, too small to judge. */
  minUnits: number;
}

export const DEFAULT_RECONCILE_POLICY: ReconcilePolicy = {
  threshold: 0.05,
  minUsd: 1,
  minUnits: 1000,
};

export type ReconcileStatus =
  /** Within the threshold. */
  | 'ok'
  /** The vendor charged materially more than our logs: alert. */
  | 'higher'
  /** The vendor charged materially less (we over-estimate; no alert). */
  | 'lower'
  /** The vendor charged real money and our logs have nothing for it: alert. */
  | 'untracked'
  /** First reading (or a reset): the next one is compared with this. */
  | 'baseline'
  /** The balance went up (a top-up) or the period reset: no fair number for this window. */
  | 'topup'
  /** Too little spend either side to judge. */
  | 'no_usage'
  | 'error';

export interface ReconcileInput {
  /** What the vendor charged in USD for the window (fal, Runway). */
  vendorUsd?: number | null;
  /** What the vendor charged in its own units (credits, characters, pack units). */
  vendorUnits?: number | null;
  /** Units our logs predict for the window (ElevenLabs: Σ logged characters × model multiplier). */
  expectedUnits?: number | null;
  /** Our ai_usage_logs cost for the vendor in the window (USD). */
  loggedUsd: number;
  /** Vendor units per logged USD of earlier windows (balance-only vendors without a USD rate). */
  baselineUnitsPerUsd?: number | null;
  /** True when this reading could not be paired with a fair earlier one (reset / top-up). */
  noWindow?: boolean;
}

export interface ReconcileResult {
  status: ReconcileStatus;
  /** (vendor / ours) − 1, as a percentage (12.5 = vendor charged 12.5% more). */
  driftPct: number | null;
  /** vendor / ours: multiply our price by this to get the real one. */
  factor: number | null;
  /** Vendor units per logged USD (kept so later windows have a baseline). */
  unitsPerUsd: number | null;
}

const drift = (factor: number, threshold: number): ReconcileStatus =>
  factor - 1 > threshold ? 'higher' : 1 - factor > threshold ? 'lower' : 'ok';

/** Compare one window. Pure: the caller stores the result and alerts on higher / untracked. */
export function reconcileVendorSpend(
  input: ReconcileInput,
  policy: ReconcilePolicy = DEFAULT_RECONCILE_POLICY,
): ReconcileResult {
  const logged =
    Number.isFinite(input.loggedUsd) && input.loggedUsd > 0
      ? input.loggedUsd
      : 0;
  const none: ReconcileResult = {
    status: 'no_usage',
    driftPct: null,
    factor: null,
    unitsPerUsd: null,
  };
  if (input.noWindow) return { ...none, status: 'topup' };
  const vendorUsd = num(input.vendorUsd);
  if (vendorUsd !== null) {
    if (vendorUsd < 0) return { ...none, status: 'error' };
    if (Math.max(vendorUsd, logged) < policy.minUsd) return none;
    if (logged <= 0) return { ...none, status: 'untracked' };
    const factor = vendorUsd / logged;
    return {
      status: drift(factor, policy.threshold),
      driftPct: round((factor - 1) * 100, 2),
      factor: round(factor, 4),
      unitsPerUsd: null,
    };
  }
  const units = num(input.vendorUnits);
  if (units === null) return { ...none, status: 'baseline' };
  if (units < 0) return { ...none, status: 'error' };
  const unitsPerUsd = logged > 0 ? units / logged : null;
  const expected = num(input.expectedUnits);
  if (expected !== null) {
    if (Math.max(units, expected) < policy.minUnits)
      return { ...none, unitsPerUsd };
    if (expected <= 0) return { ...none, status: 'untracked', unitsPerUsd };
    const factor = units / expected;
    return {
      status: drift(factor, policy.threshold),
      driftPct: round((factor - 1) * 100, 2),
      factor: round(factor, 4),
      unitsPerUsd,
    };
  }
  if (logged < policy.minUsd) {
    // No (or tiny) logged spend: units spent anyway are spend we do not log.
    return units >= policy.minUnits ? { ...none, status: 'untracked' } : none;
  }
  const baseline = num(input.baselineUnitsPerUsd);
  if (baseline === null || baseline <= 0)
    return { ...none, status: 'baseline', unitsPerUsd };
  const factor = unitsPerUsd! / baseline;
  return {
    status: drift(factor, policy.threshold),
    driftPct: round((factor - 1) * 100, 2),
    factor: round(factor, 4),
    unitsPerUsd,
  };
}

/** Median of earlier windows' units-per-USD (ignores missing ones); null when there are none. */
export function baselineUnitsPerUsd(
  history: Array<number | null | undefined>,
): number | null {
  const v = history
    .filter(
      (n): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0,
    )
    .sort((a, b) => a - b);
  if (!v.length) return null;
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

/**
 * The effective rate the vendor's bill implies for our logged units: our logged price × factor.
 * e.g. we logged 100 s of Runway for $5 and Runway billed $6 → usdPerSecond 0.06.
 */
export function impliedRates(
  factor: number | null,
  loggedUsd: number,
  logged: { seconds?: number; characters?: number },
): Record<string, number> | null {
  if (factor === null || !(loggedUsd > 0)) return null;
  const real = loggedUsd * factor;
  const out: Record<string, number> = { factor };
  if (logged.seconds && logged.seconds > 0)
    out.usdPerSecond = round(real / logged.seconds);
  if (logged.characters && logged.characters > 0)
    out.usdPer1kChars = round((real / logged.characters) * 1000);
  return out;
}

export const RECONCILE_ALERT_STATUSES: ReconcileStatus[] = [
  'higher',
  'untracked',
];

/** One alert line per vendor whose real cost is above what we charge. */
export function reconcileAlertLine(
  label: string,
  r: {
    status: ReconcileStatus;
    driftPct: number | null;
    vendorUsd?: number | null;
    vendorUnits?: number | null;
    unit?: string | null;
    loggedUsd: number;
    implied?: Record<string, number> | null;
  },
): string {
  const ours = `our logs $${round(r.loggedUsd, 2)}`;
  const theirs =
    typeof r.vendorUsd === 'number'
      ? `billed $${round(r.vendorUsd, 2)}`
      : typeof r.vendorUnits === 'number'
        ? `used ${round(r.vendorUnits, 2)} ${r.unit ?? 'units'}`
        : 'billed';
  if (r.status === 'untracked')
    return `${label}: ${theirs} with almost nothing in our logs (${ours}): spend we do not charge for`;
  const imp = r.implied
    ? Object.entries(r.implied)
        .filter(([k]) => k !== 'factor')
        .map(([k, v]) => `${k} ${v}`)
        .join(', ')
    : '';
  return `${label}: real cost higher than we charge, ${theirs}, ${ours} (+${r.driftPct ?? '?'}%)${imp ? `, implied ${imp}` : ''}`;
}

/** The live rates of a model priced on several fal endpoints: the dearer price per field (never too little). */
export function falLiveRates(
  prices: FalPrice[],
): Record<string, number> | null {
  let live: Record<string, number> | null = null;
  for (const p of prices) {
    const r = falPriceToRates(p);
    if (!r) continue;
    live = live ?? {};
    for (const [f, v] of Object.entries(r)) live[f] = Math.max(live[f] ?? 0, v);
  }
  return live;
}

export interface LoggedSpendRow {
  model: string | null;
  usd: string | number | null;
  calls: string | number | null;
  seconds: string | number | null;
  characters: string | number | null;
}

export interface LoggedSpend {
  usd: number;
  calls: number;
  seconds: number;
  characters: number;
  byModel: Record<string, { usd: number; characters: number }>;
}

/** Our logged spend on a vendor, summed from per-model rows (model text "vendor:model" → "model"). */
export function sumLoggedSpend(
  vendor: string,
  rows: LoggedSpendRow[],
): LoggedSpend {
  const out: LoggedSpend = {
    usd: 0,
    calls: 0,
    seconds: 0,
    characters: 0,
    byModel: {},
  };
  const prefix = `${vendor}:`;
  for (const r of rows) {
    const usd = num(r.usd) ?? 0;
    const chars = num(r.characters) ?? 0;
    out.usd += usd;
    out.calls += num(r.calls) ?? 0;
    out.seconds += num(r.seconds) ?? 0;
    out.characters += chars;
    const raw = String(r.model || '');
    const model = raw.startsWith(prefix) ? raw.slice(prefix.length) : raw;
    const cur = out.byModel[model] ?? { usd: 0, characters: 0 };
    out.byModel[model] = {
      usd: round(cur.usd + usd),
      characters: cur.characters + chars,
    };
  }
  out.usd = round(out.usd);
  return out;
}

/** ElevenLabs credits our logged characters should have used: characters × the model's multiplier (1 when unknown). */
export function expectedElevenLabsCredits(
  logged: Pick<LoggedSpend, 'byModel'>,
  multipliers: Map<string, number>,
): number {
  let sum = 0;
  for (const [model, v] of Object.entries(logged.byModel))
    sum += v.characters * (multipliers.get(model) ?? 1);
  return round(sum, 2);
}

/**
 * A "real cost higher" alert for a vendor is due: never alerted, or the previous reading was fine
 * (a new problem), or the last alert is older than `everyMs` (a reminder while it lasts).
 */
export function accountAlertDue(
  lastAlertedAt: Date | null,
  prevStatus: string | null,
  now: Date,
  everyMs: number,
): boolean {
  if (!lastAlertedAt) return true;
  if (
    !prevStatus ||
    !RECONCILE_ALERT_STATUSES.includes(prevStatus as ReconcileStatus)
  )
    return true;
  return now.getTime() - lastAlertedAt.getTime() >= everyMs;
}

export interface AccountAlert {
  /** vendor_account_snapshots row id (marked alerted after the notification). */
  id: string;
  label: string;
  line: string;
}

/** One in-app notification for the vendors whose real cost is higher than we charge. */
export function vendorAccountAlertText(
  alerts: AccountAlert[],
): { title: string; content: string } | null {
  if (!alerts.length) return null;
  const content = `${alerts.map((a) => a.line).join('. ')}. Check the vendor's price page and correct our price in System Console → AI platform → Credits. Details: Vendor prices → Balance checks.`;
  return {
    title:
      `Real vendor cost higher than we charge: ${alerts.map((a) => a.label).join(', ')}`.slice(
        0,
        200,
      ),
    content: content.length > 1000 ? `${content.slice(0, 997)}...` : content,
  };
}
