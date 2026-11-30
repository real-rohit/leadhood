/**
 * AI credits (System Console → AI platform → Credits). Customers only ever see credits; the
 * conversion below is internal:
 *
 *   credits for a call = real cost (USD) × USD→INR × margin × credits per rupee
 *
 * One margin for everything (text, photos, audio, voice, video). A call is charged with the
 * numbers in force at that moment, so editing the margin never changes past usage.
 * Pure helpers, no I/O.
 */

import { withLiveMediaPrice } from './vendor-price-overlay.util.js';

export const AI_CREDITS_SETTING_KEY = 'aiCredits';

export type CreditPlanKey = 'trial' | 'starter' | 'growth' | 'business' | 'custom';
export const CREDIT_PLAN_KEYS: CreditPlanKey[] = ['trial', 'starter', 'growth', 'business', 'custom'];

/** Paid plans that have their own price list outside India. */
export type PaidPlanKey = 'starter' | 'growth' | 'business';
export const PAID_PLAN_KEYS: PaidPlanKey[] = ['starter', 'growth', 'business'];

/** A top-up pack sold in US dollars (workspaces outside India; no GST added). */
export interface TopupPackUsd {
  id: string;
  priceUsd: number;
  credits: number;
}

export interface TopupPack {
  id: string;
  /** Rupees before GST (Razorpay adds 18%). */
  priceInr: number;
  credits: number;
}

/** Real vendor price for non-token calls (voice, video). Keys: "vendor:model" or "vendor:*". */
export interface MediaPrice {
  /** USD per 1,000 characters (text-to-speech). */
  usdPer1kChars?: number;
  /** USD per second of generated audio / video. */
  usdPerSecond?: number;
  /** USD per call (e.g. a voice clone). */
  usdPerCall?: number;
}

/**
 * Onboarding paid by Leadhood (plan doc §9.1): AI used for the listed operations while an org sets
 * up does not take its credits, up to a cap per org. Rows are logged with billed_by = onboarding.
 */
export interface OnboardingCreditSettings {
  enabled: boolean;
  /** Window from the org's creation; it ends earlier when onboarding is marked done. */
  days: number;
  /** Credits per org Leadhood pays for; after that the org's own credits are used. */
  capCredits: number;
  /** Operation names; "prefix*" matches every operation that starts with prefix. */
  operations: string[];
}

/**
 * AI Agent turns while the org is still onboarding (owner rule 2026-11-12): Leadhood pays, with no
 * credit cap, spend cap or Agent day budget, so a new customer is never stopped or billed while the
 * agent sets them up. Prefix staff_assistant → routed to the "assistant" service like every Agent turn.
 */
export const AGENT_ONBOARDING_OPERATION = 'staff_assistant_onboarding';

/** Days the free agent onboarding lasts at most, from the org's creation (ends earlier when onboarding is done). */
export const AGENT_ONBOARDING_DAYS = 14;

export const DEFAULT_ONBOARDING_OPERATIONS = [
  'product_profile',
  'embedding',
  'category_definition',
  'marketing_site_copy',
  'marketing_site_art',
  'marketing_site_fixes',
  'onboarding_*',
];

export const DEFAULT_ONBOARDING_CREDITS: OnboardingCreditSettings = {
  enabled: true,
  days: 14,
  capCredits: 1000,
  operations: DEFAULT_ONBOARDING_OPERATIONS,
};

export interface AiCreditsSettings {
  /** Off = credits are written to the usage log but nothing is ever blocked. */
  enabled: boolean;
  onboarding: OnboardingCreditSettings;
  margin: number;
  usdInr: number;
  creditsPerRupee: number;
  /** Credits per month for each plan (trial: for the whole trial). */
  planCredits: Record<CreditPlanKey, number>;
  /** Credits per month for the plans sold in US dollars (workspaces outside India). */
  planCreditsUsd: Record<PaidPlanKey, number>;
  /** Per-org monthly grant instead of its plan's (custom deals). */
  orgGrants: Record<string, number>;
  exemptOrgIds: string[];
  warnPct: number;
  topupPacks: TopupPack[];
  /** Packs sold in US dollars (workspaces outside India). */
  topupPacksUsd: TopupPackUsd[];
  /** Plans that may buy top-ups (smaller plans are asked to upgrade first). */
  topupPlans: CreditPlanKey[];
  topupValidityDays: number;
  mediaPrices: Record<string, MediaPrice>;
}

/** Stone eXpert, Leadhood, Aditya Mill Colony (prod ids). */
export const DEFAULT_EXEMPT_ORG_IDS = [
  'e062021f-560c-4bf0-84c8-b45d1fb07cba',
  '238a3f44-07f2-4ae6-9ff9-79faa14f0271',
  '57d46fd9-b9ad-4024-813f-70195c6e7433',
];

/**
 * Vendor list prices (USD), checked 2026-11-12 against the vendors' published API prices (Gemini
 * API pricing for Veo / image, ElevenLabs API pricing). Correct them in System Console when a
 * vendor changes a price.
 */
export const DEFAULT_MEDIA_PRICES: Record<string, MediaPrice> = {
  // ElevenLabs API list price (2026-11): Multilingual v2 / v3 $0.08, Flash / Turbo $0.04 per 1k
  // characters (plan overage can be higher). The wildcard is the dearest model of
  // tts-price-table.ts ($0.10), so a model no table knows is never priced too low.
  'elevenlabs:*': { usdPer1kChars: 0.1 },
  'elevenlabs:voice_clone': { usdPerCall: 0 },
  'gemini:veo-3': { usdPerSecond: 0.4 },
  'gemini:veo-3-fast': { usdPerSecond: 0.15 },
  // Veo 3.1 (Video Studio B-roll), 720p list price per second with audio (the request asks for
  // 720p). 1080p: Lite $0.08, Fast $0.12, Quality $0.40; 4K: Fast $0.30, Quality $0.60.
  'gemini:veo-3.1-lite*': { usdPerSecond: 0.05 },
  'gemini:veo-3.1-fast*': { usdPerSecond: 0.1 },
  'gemini:veo-3.1-generate*': { usdPerSecond: 0.4 },
  // Nano Banana (Gemini image), one 1K image + ~1.5k input tokens. Informational: photos are
  // charged from each call's real tokens (ai-studio-media.util geminiImageCostUsd).
  'gemini:gemini-2.5-flash-image*': { usdPerCall: 0.039 },
  'gemini:gemini-3.1-flash-image*': { usdPerCall: 0.068 },
  'gemini:gemini-3-pro-image*': { usdPerCall: 0.137 },
  // Unknown Veo model: the dearest Veo price (never too little).
  'gemini:*': { usdPerSecond: 0.4 },
  // fal.ai / Replicate / Runway / Higgsfield / ElevenLabs models have their own price in their
  // module's table (video-studio/providers/price-table.ts, video-studio/tts/tts-price-table.ts).
  // Add an exact "vendor:model" (or "vendor:prefix*") row to override one; it then sets both the
  // quote and the charge (mediaQuoteUsd). "vendor:*" rows never override a model's own price.
};

export const DEFAULT_AI_CREDITS: AiCreditsSettings = {
  enabled: false,
  onboarding: DEFAULT_ONBOARDING_CREDITS,
  margin: 2,
  usdInr: 88,
  creditsPerRupee: 1.5,
  planCredits: { trial: 1000, starter: 3000, growth: 7000, business: 15000, custom: 7000 },
  // Outside India (owner 2026-11-24): $100 Starter = 10,000 credits, i.e. 1 credit = 1 US cent.
  // A credit costs Leadhood 1 / (usdInr x margin x creditsPerRupee) = $0.0038, so AI is at most
  // 38% of the price (India: 33% of Rs 2,999) and the money left per customer is ~3x India's.
  planCreditsUsd: { starter: 10000, growth: 23000, business: 50000 },
  orgGrants: {},
  exemptOrgIds: DEFAULT_EXEMPT_ORG_IDS,
  warnPct: 80,
  topupPacks: [
    { id: 'p2000', priceInr: 2000, credits: 3000 },
    { id: 'p5000', priceInr: 5000, credits: 7500 },
    { id: 'p10000', priceInr: 10000, credits: 15000 },
  ],
  // 1 credit = 1 US cent, the same rate as the USD plans: 2.64x the real AI cost (India packs: 2x).
  topupPacksUsd: [
    { id: 'u25', priceUsd: 25, credits: 2500 },
    { id: 'u60', priceUsd: 60, credits: 6000 },
    { id: 'u120', priceUsd: 120, credits: 12000 },
  ],
  topupPlans: ['business', 'custom'],
  topupValidityDays: 365,
  mediaPrices: DEFAULT_MEDIA_PRICES,
};

const isUuid = (v: unknown) =>
  typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

function num(v: unknown, name: string, min: number, max: number, integer = false): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max || (integer && !Number.isInteger(v))) {
    throw new Error(`${name} must be ${integer ? 'a whole number' : 'a number'} from ${min} to ${max}`);
  }
  return v;
}

/**
 * Checks a credits setting (saved, or a super admin's change on top of `base`). Fields left out keep
 * the base value; bad input throws an Error with a readable message.
 */
export function parseAiCreditsSettings(raw: unknown, base: AiCreditsSettings = DEFAULT_AI_CREDITS): AiCreditsSettings {
  const i = raw && typeof raw === 'object' ? (raw as Record<string, any>) : {};
  const out: AiCreditsSettings = {
    ...base,
    // Settings saved before §9.1 have no onboarding block: they get the defaults.
    onboarding: { ...DEFAULT_ONBOARDING_CREDITS, ...(base.onboarding || {}) },
    planCredits: { ...base.planCredits },
    // Settings saved before the USD price list get the shipped USD numbers.
    planCreditsUsd: { ...DEFAULT_AI_CREDITS.planCreditsUsd, ...(base.planCreditsUsd || {}) },
    topupPacksUsd: (base.topupPacksUsd?.length ? base.topupPacksUsd : DEFAULT_AI_CREDITS.topupPacksUsd).map((p) => ({ ...p })),
    orgGrants: { ...base.orgGrants },
    mediaPrices: { ...base.mediaPrices },
  };
  if (i.enabled !== undefined) {
    if (typeof i.enabled !== 'boolean') throw new Error('enabled must be true or false');
    out.enabled = i.enabled;
  }
  if (i.onboarding !== undefined) {
    const o = i.onboarding;
    if (!o || typeof o !== 'object' || Array.isArray(o)) throw new Error('onboarding must be an object');
    if (o.enabled !== undefined) {
      if (typeof o.enabled !== 'boolean') throw new Error('onboarding.enabled must be true or false');
      out.onboarding.enabled = o.enabled;
    }
    if (o.days !== undefined) out.onboarding.days = num(o.days, 'onboarding.days', 1, 365, true);
    if (o.capCredits !== undefined) out.onboarding.capCredits = num(o.capCredits, 'onboarding.capCredits', 0, 10_000_000, true);
    if (o.operations !== undefined) out.onboarding.operations = parseOnboardingOperations(o.operations);
  }
  if (i.margin !== undefined) out.margin = num(i.margin, 'margin', 0.1, 100);
  if (i.usdInr !== undefined) out.usdInr = num(i.usdInr, 'usdInr', 1, 1000);
  if (i.creditsPerRupee !== undefined) out.creditsPerRupee = num(i.creditsPerRupee, 'creditsPerRupee', 0.01, 1000);
  if (i.warnPct !== undefined) out.warnPct = num(i.warnPct, 'warnPct', 1, 99, true);
  if (i.topupValidityDays !== undefined) out.topupValidityDays = num(i.topupValidityDays, 'topupValidityDays', 1, 3650, true);
  if (i.planCredits !== undefined) {
    if (!i.planCredits || typeof i.planCredits !== 'object') throw new Error('planCredits must be an object');
    for (const [k, v] of Object.entries(i.planCredits)) {
      if (!CREDIT_PLAN_KEYS.includes(k as CreditPlanKey)) throw new Error(`planCredits: unknown plan "${k}"`);
      out.planCredits[k as CreditPlanKey] = num(v, `planCredits.${k}`, 0, 100_000_000, true);
    }
  }
  if (i.planCreditsUsd !== undefined) {
    if (!i.planCreditsUsd || typeof i.planCreditsUsd !== 'object') throw new Error('planCreditsUsd must be an object');
    for (const [k, v] of Object.entries(i.planCreditsUsd)) {
      if (!PAID_PLAN_KEYS.includes(k as PaidPlanKey)) throw new Error(`planCreditsUsd: unknown plan "${k}"`);
      out.planCreditsUsd[k as PaidPlanKey] = num(v, `planCreditsUsd.${k}`, 0, 100_000_000, true);
    }
  }
  if (i.topupPacksUsd !== undefined) {
    if (!Array.isArray(i.topupPacksUsd) || !i.topupPacksUsd.length) throw new Error('topupPacksUsd must be a non-empty list');
    const usdIds = new Set<string>();
    out.topupPacksUsd = i.topupPacksUsd.map((p: any, n: number) => {
      const id = typeof p?.id === 'string' && /^[a-z0-9_-]{1,32}$/i.test(p.id) ? p.id : `u${n + 1}`;
      if (usdIds.has(id)) throw new Error(`topupPacksUsd: id "${id}" is used twice`);
      usdIds.add(id);
      return {
        id,
        priceUsd: num(p?.priceUsd, `topupPacksUsd[${n}].priceUsd`, 1, 1_000_000, true),
        credits: num(p?.credits, `topupPacksUsd[${n}].credits`, 1, 100_000_000, true),
      };
    });
  }
  if (i.orgGrants !== undefined) {
    if (!i.orgGrants || typeof i.orgGrants !== 'object') throw new Error('orgGrants must be an object');
    for (const [orgId, v] of Object.entries(i.orgGrants)) {
      if (!isUuid(orgId)) throw new Error(`orgGrants: "${orgId}" is not an organization id`);
      if (v === null) delete out.orgGrants[orgId];
      else out.orgGrants[orgId] = num(v, `orgGrants.${orgId}`, 0, 100_000_000, true);
    }
  }
  if (i.exemptOrgIds !== undefined) {
    if (!Array.isArray(i.exemptOrgIds) || !i.exemptOrgIds.every(isUuid)) {
      throw new Error('exemptOrgIds must be a list of organization ids');
    }
    out.exemptOrgIds = [...new Set(i.exemptOrgIds as string[])];
  }
  if (i.topupPlans !== undefined) {
    if (!Array.isArray(i.topupPlans) || !i.topupPlans.every((p: unknown) => CREDIT_PLAN_KEYS.includes(p as CreditPlanKey))) {
      throw new Error(`topupPlans must be a list of: ${CREDIT_PLAN_KEYS.join(', ')}`);
    }
    out.topupPlans = [...new Set(i.topupPlans as CreditPlanKey[])];
  }
  if (i.topupPacks !== undefined) {
    if (!Array.isArray(i.topupPacks) || !i.topupPacks.length) throw new Error('topupPacks must be a non-empty list');
    const ids = new Set<string>();
    out.topupPacks = i.topupPacks.map((p: any, n: number) => {
      const id = typeof p?.id === 'string' && /^[a-z0-9_-]{1,32}$/i.test(p.id) ? p.id : `p${n + 1}`;
      if (ids.has(id)) throw new Error(`topupPacks: id "${id}" is used twice`);
      ids.add(id);
      return {
        id,
        priceInr: num(p?.priceInr, `topupPacks[${n}].priceInr`, 1, 10_000_000, true),
        credits: num(p?.credits, `topupPacks[${n}].credits`, 1, 100_000_000, true),
      };
    });
  }
  if (i.mediaPrices !== undefined) {
    if (!i.mediaPrices || typeof i.mediaPrices !== 'object') throw new Error('mediaPrices must be an object');
    for (const [key, v] of Object.entries(i.mediaPrices as Record<string, any>)) {
      // Model ids of fal.ai / Replicate have slashes ("fal-ai/kling-video/v2.1/pro"); a * only at the end.
      if (!/^[a-z0-9_-]+:[a-z0-9_./-]*\*?$/i.test(key) || key.endsWith(':')) {
        throw new Error(`mediaPrices: "${key}" must look like vendor:model, vendor:prefix* or vendor:*`);
      }
      if (v === null) {
        delete out.mediaPrices[key];
        continue;
      }
      const price: MediaPrice = {};
      for (const f of ['usdPer1kChars', 'usdPerSecond', 'usdPerCall'] as const) {
        if (v?.[f] !== undefined && v[f] !== null) price[f] = num(v[f], `mediaPrices.${key}.${f}`, 0, 1000);
      }
      out.mediaPrices[key.toLowerCase()] = price;
    }
  }
  // A top-up pack must never sell credits below what they cost Leadhood: N credits are worth
  // N ÷ (margin × creditsPerRupee) rupees of real AI cost. Checked whenever packs, margin or the
  // rate change, so editing one of them cannot quietly turn a pack into a loss.
  if (i.topupPacks !== undefined || i.margin !== undefined || i.creditsPerRupee !== undefined) {
    for (const p of out.topupPacks) {
      const costInr = topupPackCostInr(p, out);
      if (p.priceInr + 1e-9 < costInr) {
        throw new Error(
          `topupPacks: "${p.id}" sells ${p.credits} credits for ₹${p.priceInr}, below their real AI cost of ₹${Math.ceil(costInr)} at margin ${out.margin} and ${out.creditsPerRupee} credits per rupee`,
        );
      }
    }
  }
  // The same rule for the USD packs, with the payment cost of a foreign card on top
  // (USD_PAYMENT_COST_SHARE of the price never reaches Leadhood).
  if (i.topupPacksUsd !== undefined || i.margin !== undefined || i.creditsPerRupee !== undefined || i.usdInr !== undefined) {
    for (const p of out.topupPacksUsd) {
      const costUsd = creditsCostUsd(p.credits, out);
      if (p.priceUsd * (1 - USD_PAYMENT_COST_SHARE) + 1e-9 < costUsd) {
        throw new Error(
          `topupPacksUsd: "${p.id}" sells ${p.credits} credits for $${p.priceUsd}, below their real AI cost of $${costUsd.toFixed(2)} (plus card fees) at margin ${out.margin}, ${out.creditsPerRupee} credits per rupee and ₹${out.usdInr} per dollar`,
        );
      }
    }
  }
  return out;
}

/** Share of a US dollar payment lost to the foreign-card fee and currency conversion (kept on the safe side). */
export const USD_PAYMENT_COST_SHARE = 0.05;

/** Real AI cost (US dollars, before margin) of a number of credits at these settings. */
export function creditsCostUsd(credits: number, s: Pick<AiCreditsSettings, 'margin' | 'creditsPerRupee' | 'usdInr'>): number {
  return credits / (s.margin * s.creditsPerRupee * s.usdInr);
}

/** Real AI cost (₹, before margin) of the credits in a pack at these settings. */
export function topupPackCostInr(pack: Pick<TopupPack, 'credits'>, s: Pick<AiCreditsSettings, 'margin' | 'creditsPerRupee'>): number {
  return pack.credits / (s.margin * s.creditsPerRupee);
}

/** Saved setting → settings in use (a bad saved value falls back to the defaults). */
export function loadAiCreditsSettings(raw: unknown): AiCreditsSettings {
  try {
    return parseAiCreditsSettings(raw);
  } catch {
    return { ...DEFAULT_AI_CREDITS };
  }
}

/**
 * Credits for a real cost, rounded UP to 4 decimals (the ai_usage_logs.credits precision): a paid
 * call never logs as 0 credits (a $0.0000001 call is 0.0001 credits, not 0), and Leadhood never
 * loses the fraction. The 1e-6 slack keeps float noise (0.001 × 88 × 2 × 1.5 × 10⁴ =
 * 2640.0000000000005) from adding a step.
 */
export function creditsForCostUsd(costUsd: number, s: Pick<AiCreditsSettings, 'margin' | 'usdInr' | 'creditsPerRupee'>): number {
  if (!(costUsd > 0) || !Number.isFinite(costUsd)) return 0;
  const steps = Math.ceil(costUsd * s.usdInr * s.margin * s.creditsPerRupee * 10_000 - 1e-6);
  return Math.max(1, steps) / 10_000;
}

/**
 * The price row in force for a vendor/model: the table row below (System Console override, else
 * the default) with the live feed price on top where the safety rules allow it (vendor-price-overlay).
 */
export function mediaPriceFor(prices: Record<string, MediaPrice>, vendor: string, model?: string | null): MediaPrice | null {
  return withLiveMediaPrice(vendor, model, tableMediaPriceFor(prices, vendor, model));
}

/** The price row for a vendor/model: exact "vendor:model", else the longest "vendor:prefix*", else "vendor:*". */
export function tableMediaPriceFor(prices: Record<string, MediaPrice>, vendor: string, model?: string | null): MediaPrice | null {
  const v = vendor.toLowerCase();
  const m = (model || '').toLowerCase();
  if (m && prices[`${v}:${m}`]) return prices[`${v}:${m}`];
  let best: { len: number; price: MediaPrice } | null = null;
  for (const [key, price] of Object.entries(prices)) {
    const [kv, km] = key.split(':');
    if (kv !== v || !km.endsWith('*') || km === '*') continue;
    const prefix = km.slice(0, -1);
    if (m.startsWith(prefix) && (!best || prefix.length > best.len)) best = { len: prefix.length, price };
  }
  if (best) return best.price;
  // "gemini:veo-3" style keys also match newer ids that start with them (veo-3.1-…).
  let pref: { len: number; price: MediaPrice } | null = null;
  for (const [key, price] of Object.entries(prices)) {
    const [kv, km] = key.split(':');
    if (kv === v && km !== '*' && !km.endsWith('*') && m.startsWith(km) && (!pref || km.length > pref.len)) {
      pref = { len: km.length, price };
    }
  }
  return pref?.price ?? prices[`${v}:*`] ?? null;
}

/** Real USD cost of a voice / video job from the price table (0 when no row matches). */
export function mediaCostUsd(
  prices: Record<string, MediaPrice>,
  vendor: string,
  model: string | null | undefined,
  amount: { characters?: number; seconds?: number; calls?: number },
): number {
  const p = mediaPriceFor(prices, vendor, model);
  if (!p) return 0;
  let usd = 0;
  if (amount.characters && p.usdPer1kChars) usd += (amount.characters / 1000) * p.usdPer1kChars;
  if (amount.seconds && p.usdPerSecond) usd += amount.seconds * p.usdPerSecond;
  if (p.usdPerCall) usd += (amount.calls ?? (amount.characters || amount.seconds ? 0 : 1)) * p.usdPerCall;
  return Math.round(usd * 1_000_000) / 1_000_000;
}

/**
 * A System Console row that overrides a model's own price-table default: the exact "vendor:model"
 * row, else the longest "vendor:prefix*" row. Never the "vendor:*" wildcard. Null = use the table.
 */
export function mediaPriceOverride(prices: Record<string, MediaPrice>, vendor: string, model?: string | null): MediaPrice | null {
  const v = vendor.toLowerCase();
  const m = (model || '').toLowerCase();
  if (!m) return null;
  if (prices[`${v}:${m}`]) return prices[`${v}:${m}`];
  let best: { len: number; price: MediaPrice } | null = null;
  for (const [key, price] of Object.entries(prices)) {
    const i = key.indexOf(':');
    const km = key.slice(i + 1);
    if (key.slice(0, i) !== v || !km.endsWith('*') || km === '*') continue;
    const prefix = km.slice(0, -1);
    if (m.startsWith(prefix) && (!best || prefix.length > best.len)) best = { len: prefix.length, price };
  }
  return best?.price ?? null;
}

/**
 * Price of one voice / video job: the System Console override row of the model when there is one
 * that prices this unit, else the module's own table price `tableUsd`. The quote shown before a
 * job and the cost charged after it both come from here, so they always agree.
 */
export function mediaQuoteUsd(
  prices: Record<string, MediaPrice>,
  vendor: string,
  model: string | null | undefined,
  amount: { characters?: number; seconds?: number; calls?: number },
  tableUsd: number,
): number {
  const row = mediaPriceOverride(prices, vendor, model);
  const fromRow = row ? mediaCostUsd({ [`${vendor.toLowerCase()}:*`]: row }, vendor, null, amount) : 0;
  const t = Number.isFinite(tableUsd) && tableUsd > 0 ? tableUsd : 0;
  // A live price from the vendor's own price API (fal, ElevenLabs) or the Veo feed goes on top of
  // the row this job is priced from, under the vendor-price safety rules (a raise is billed at once).
  const base = fromRow > 0 ? row : tableRowFor(amount, t);
  const live = base && model ? withLiveMediaPrice(vendor, model, base) : base;
  if (live && live !== base) {
    const usd = mediaCostUsd({ [`${vendor.toLowerCase()}:*`]: live }, vendor, null, amount);
    if (usd > 0) return usd;
  }
  if (fromRow > 0) return fromRow;
  return Math.round(t * 1_000_000) / 1_000_000;
}

/** The module's table price of one job as a per-unit row (per second / per 1k chars / per call). */
function tableRowFor(amount: { characters?: number; seconds?: number; calls?: number }, usd: number): MediaPrice | null {
  if (!(usd > 0)) return null;
  if (amount.seconds && amount.seconds > 0) return { usdPerSecond: usd / amount.seconds };
  if (amount.characters && amount.characters > 0) return { usdPer1kChars: (usd / amount.characters) * 1000 };
  return { usdPerCall: usd / (amount.calls && amount.calls > 0 ? amount.calls : 1) };
}

const IST_OFFSET_MS = 330 * 60 * 1000;
const daysInMonth = (y: number, mo: number) => new Date(Date.UTC(y, mo + 1, 0)).getUTCDate();
/** UTC instant of 00:00 India time on day `anchor` of month `mo` (clamped to the month's last day). */
const istCycleStart = (y: number, mo: number, anchor: number) =>
  new Date(Date.UTC(y, mo, Math.min(anchor, daysInMonth(y, mo))) - IST_OFFSET_MS);

/**
 * Day of the month the customer's credit month starts (India time): the day the paid billing period
 * started (Razorpay currentPeriodStart), else the day of the paid-until date (a plan is paid for a
 * month from the payment day). 1 (calendar month) when the plan has neither.
 */
export function creditAnchorDay(paidUntil: string | null | undefined, periodStart?: string | null): number {
  for (const iso of [periodStart, paidUntil]) {
    const t = iso ? Date.parse(iso) : NaN;
    if (Number.isFinite(t)) return new Date(t + IST_OFFSET_MS).getUTCDate();
  }
  return 1;
}

/**
 * Credit period, or "trial" for the whole trial (the trial grant is given once, not per month).
 * Anchor day 1: the calendar month in India time ("2026-11"). Another anchor day (the payment day):
 * the month that started on that day, keyed "<month it started>@<day>" ("2026-11@21" = 21 Nov to
 * 21 Dec); short months start on their last day (anchor 31 → 28 Feb).
 */
export function creditPeriod(plan: CreditPlanKey, at: Date = new Date(), anchorDay = 1): string {
  if (plan === 'trial') return 'trial';
  const ist = new Date(at.getTime() + IST_OFFSET_MS);
  if (!(anchorDay > 1 && anchorDay <= 31)) return ist.toISOString().slice(0, 7);
  let y = ist.getUTCFullYear();
  let mo = ist.getUTCMonth();
  if (ist.getUTCDate() < Math.min(anchorDay, daysInMonth(y, mo))) {
    mo -= 1;
    if (mo < 0) {
      mo = 11;
      y -= 1;
    }
  }
  return `${y}-${String(mo + 1).padStart(2, '0')}@${String(Math.floor(anchorDay)).padStart(2, '0')}`;
}

/** UTC start / end of a monthly period (India time; from its anchor day when it has one). */
export function periodRange(period: string): { from: Date; to: Date } | null {
  const m = /^(\d{4})-(\d{2})(?:@(\d{2}))?$/.exec(period);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]) - 1;
  const anchor = m[3] ? Number(m[3]) : 1;
  const [ny, nmo] = mo === 11 ? [y + 1, 0] : [y, mo + 1];
  return { from: istCycleStart(y, mo, anchor), to: istCycleStart(ny, nmo, anchor) };
}

/** First day of the next period (for "resets on"), null for the trial. */
export function periodResetsAt(period: string): Date | null {
  return periodRange(period)?.to ?? null;
}

/** The credits plan of an org from its subscription plan id. */
export function creditPlanKey(subscriptionPlan: string | null | undefined): CreditPlanKey {
  return CREDIT_PLAN_KEYS.includes(subscriptionPlan as CreditPlanKey) ? (subscriptionPlan as CreditPlanKey) : 'custom';
}

/** Monthly (or trial) grant for an org. */
export function grantForOrg(
  s: AiCreditsSettings,
  organizationId: string,
  plan: CreditPlanKey,
  currency: 'INR' | 'USD' = 'INR',
): number {
  const own = s.orgGrants[organizationId];
  if (own !== undefined) return own;
  if (currency === 'USD' && PAID_PLAN_KEYS.includes(plan as PaidPlanKey)) {
    return s.planCreditsUsd?.[plan as PaidPlanKey] ?? s.planCredits[plan] ?? 0;
  }
  return s.planCredits[plan] ?? 0;
}

export interface CreditBalance {
  /** Plan grant + manual adjustments this period. */
  allowance: number;
  used: number;
  /** Paid top-up credits not used yet (any period, not expired). */
  topupLeft: number;
  /** allowance − used, never below 0, plus topupLeft. */
  left: number;
  /** used ÷ (allowance + topups bought) in %, 0–100+. */
  usedPct: number;
}

export function creditBalance(allowance: number, used: number, topupLeft: number): CreditBalance {
  const planLeft = Math.max(0, allowance - used);
  const left = planLeft + Math.max(0, topupLeft);
  const total = allowance + Math.max(0, topupLeft) + Math.max(0, used - allowance);
  const usedPct = total > 0 ? Math.round((Math.min(used, total) / total) * 1000) / 10 : used > 0 ? 100 : 0;
  return { allowance, used: round2(used), topupLeft: round2(topupLeft), left: round2(left), usedPct };
}

/** Credits of this call that go beyond the plan allowance (to be taken from top-ups). */
export function overflowCredits(allowance: number, usedBefore: number, credits: number): number {
  const after = usedBefore + credits;
  if (after <= allowance) return 0;
  return Math.round(Math.min(credits, after - allowance) * 10_000) / 10_000;
}

/** Customer-facing number: whole credits (a used-up balance shows 0, not -0.4). */
export function displayCredits(n: number): number {
  return Math.max(0, Math.floor(n));
}

const round2 = (n: number) => Math.round(n * 100) / 100;

// ---------------------------------------------------------------------------------------------
// Onboarding paid by Leadhood (§9.1) and the onboarding cost report (§9.2)
// ---------------------------------------------------------------------------------------------

/** Checks the editable list of onboarding operations ("name" or "prefix*"). */
export function parseOnboardingOperations(raw: unknown): string[] {
  if (!Array.isArray(raw)) throw new Error('onboarding.operations must be a list of operation names');
  const out: string[] = [];
  for (const v of raw) {
    const op = typeof v === 'string' ? v.trim().toLowerCase() : '';
    if (!/^[a-z0-9_.-]{1,60}\*?$/.test(op) || op === '*') {
      throw new Error(`onboarding.operations: "${String(v)}" must be an operation name like product_profile or onboarding_*`);
    }
    if (!out.includes(op)) out.push(op);
  }
  if (out.length > 100) throw new Error('onboarding.operations: at most 100 entries');
  return out;
}

/** Whether an operation is on the onboarding list (exact name, or "prefix*"). */
export function isOnboardingOperation(operations: string[], operationType: string | null | undefined): boolean {
  const op = String(operationType || '').toLowerCase();
  if (!op) return false;
  return operations.some((o) => (o.endsWith('*') ? op.startsWith(o.slice(0, -1)) : op === o));
}

/** Exact names and prefixes of the list, for SQL filters. */
export function splitOnboardingOperations(operations: string[]): { exact: string[]; prefixes: string[] } {
  return {
    exact: operations.filter((o) => !o.endsWith('*')),
    prefixes: operations.filter((o) => o.endsWith('*')).map((o) => o.slice(0, -1)),
  };
}

const parseIso = (v: unknown): Date | null => {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(v)) return null;
  const d = new Date(v);
  return Number.isFinite(d.getTime()) ? d : null;
};

export type OnboardingStatus = 'done' | 'in_progress' | 'ended';

export interface OnboardingWindow {
  startsAt: Date;
  /** Creation + days, or the done date when that is earlier. */
  endsAt: Date;
  completedAt: Date | null;
  /** done = onboarding marked done; ended = the days ran out first; in_progress = still open. */
  status: OnboardingStatus;
  open: boolean;
}

/** The onboarding window of an org: from creation until done or `days` pass, whichever is first. */
export function onboardingWindow(
  createdAt: Date | string,
  completedAtRaw: unknown,
  days: number,
  now: Date = new Date(),
): OnboardingWindow {
  const startsAt = createdAt instanceof Date ? createdAt : new Date(createdAt);
  const byDays = new Date(startsAt.getTime() + days * 24 * 3600 * 1000);
  const completedAt = parseIso(completedAtRaw);
  const endsAt = completedAt && completedAt < byDays ? completedAt : byDays;
  const open = now >= startsAt && now < endsAt;
  const status: OnboardingStatus = completedAt && completedAt <= now ? 'done' : open ? 'in_progress' : 'ended';
  return { startsAt, endsAt, completedAt, status, open };
}

export const ONBOARDING_COST_AREAS = ['text', 'photo', 'embedding', 'website', 'voice', 'video'] as const;
export type OnboardingCostArea = (typeof ONBOARDING_COST_AREAS)[number];

const VIDEO_VENDORS = ['kling', 'runway', 'luma', 'fal', 'replicate', 'higgsfield'];

/** Which column of the report a usage row goes to. */
export function onboardingCostArea(operationType: string | null | undefined, provider?: string | null): OnboardingCostArea {
  const op = String(operationType || '').toLowerCase();
  const p = String(provider || '').toLowerCase();
  if (p === 'elevenlabs') return 'voice';
  if (VIDEO_VENDORS.includes(p)) return 'video';
  // Video Studio operations all start with "video_studio_": only the AI clips are video.
  if (op.startsWith('video_studio_')) {
    if (op === 'video_studio_ai_video') return 'video';
    if (/_tts|voice|transcri|translate/.test(op)) return 'voice';
    if (/_image/.test(op)) return 'photo';
    return 'text';
  }
  if (op.startsWith('marketing_site_')) return 'website';
  if (op.includes('embed')) return 'embedding';
  if (/video|veo/.test(op)) return 'video';
  if (/voice|tts|speech|transcri|audio/.test(op)) return 'voice';
  if (/photo|image|profile|vision|picture/.test(op)) return 'photo';
  return 'text';
}

export interface OnboardingCostRow {
  organizationId: string;
  name: string;
  slug: string | null;
  plan: CreditPlanKey;
  exempt: boolean;
  createdAt: string;
  windowEndsAt: string;
  completedAt: string | null;
  status: OnboardingStatus;
  calls: number;
  usd: number;
  inr: number;
  byArea: Record<OnboardingCostArea, { usd: number; inr: number }>;
  /** What the same use would cost the org in credits at today's margin. */
  credits: number;
  /** Credits logged as paid by Leadhood (billed_by = onboarding). */
  paidByVentaiq: number;
}

export interface OnboardingCostsReport {
  from: string;
  to: string;
  plan: CreditPlanKey | null;
  days: number;
  capCredits: number;
  operations: string[];
  usdInr: number;
  margin: number;
  creditsPerRupee: number;
  rows: OnboardingCostRow[];
  totals: {
    onboardings: number;
    withAiUse: number;
    calls: number;
    usd: number;
    inr: number;
    credits: number;
    paidByVentaiq: number;
    byArea: Record<OnboardingCostArea, { usd: number; inr: number }>;
  };
  /** Per onboarding (every org in the list). */
  average: { usd: number; inr: number; credits: number };
}

const emptyAreas = () =>
  Object.fromEntries(ONBOARDING_COST_AREAS.map((a) => [a, { usd: 0, inr: 0 }])) as Record<OnboardingCostArea, { usd: number; inr: number }>;

const r4 = (n: number) => Math.round(n * 10_000) / 10_000;

/**
 * Builds the report from orgs + their tagged usage grouped by (org, operation, provider). Pure, so
 * the SQL stays a plain GROUP BY and the maths is unit-tested.
 */
export function buildOnboardingCostsReport(input: {
  from: string;
  to: string;
  plan: CreditPlanKey | null;
  settings: AiCreditsSettings;
  now?: Date;
  orgs: Array<{
    id: string;
    name: string;
    slug: string | null;
    plan: CreditPlanKey;
    createdAt: Date | string;
    completedAt: unknown;
  }>;
  usage: Array<{ organizationId: string; operationType: string | null; provider: string | null; calls: number; usd: number; paidCredits: number }>;
}): OnboardingCostsReport {
  const s = input.settings;
  const o = s.onboarding;
  const byOrg = new Map<string, typeof input.usage>();
  for (const u of input.usage) {
    const list = byOrg.get(u.organizationId) ?? [];
    list.push(u);
    byOrg.set(u.organizationId, list);
  }
  const totals = { onboardings: 0, withAiUse: 0, calls: 0, usd: 0, inr: 0, credits: 0, paidByVentaiq: 0, byArea: emptyAreas() };
  const rows: OnboardingCostRow[] = input.orgs.map((org) => {
    const w = onboardingWindow(org.createdAt, org.completedAt, o.days, input.now);
    const byArea = emptyAreas();
    let calls = 0;
    let usd = 0;
    let paid = 0;
    for (const u of byOrg.get(org.id) ?? []) {
      const area = onboardingCostArea(u.operationType, u.provider);
      byArea[area].usd += u.usd;
      calls += u.calls;
      usd += u.usd;
      paid += u.paidCredits;
    }
    for (const a of ONBOARDING_COST_AREAS) {
      byArea[a].usd = r4(byArea[a].usd);
      byArea[a].inr = round2(byArea[a].usd * s.usdInr);
      totals.byArea[a].usd += byArea[a].usd;
    }
    const credits = round2(creditsForCostUsd(usd, s));
    totals.onboardings += 1;
    if (calls > 0) totals.withAiUse += 1;
    totals.calls += calls;
    totals.usd += usd;
    totals.credits += credits;
    totals.paidByVentaiq += paid;
    return {
      organizationId: org.id,
      name: org.name,
      slug: org.slug,
      plan: org.plan,
      exempt: s.exemptOrgIds.includes(org.id),
      createdAt: w.startsAt.toISOString(),
      windowEndsAt: w.endsAt.toISOString(),
      completedAt: w.completedAt?.toISOString() ?? null,
      status: w.status,
      calls,
      usd: r4(usd),
      inr: round2(usd * s.usdInr),
      byArea,
      credits,
      paidByVentaiq: round2(paid),
    };
  });
  rows.sort((a, b) => b.usd - a.usd || b.createdAt.localeCompare(a.createdAt));
  for (const a of ONBOARDING_COST_AREAS) {
    totals.byArea[a].usd = r4(totals.byArea[a].usd);
    totals.byArea[a].inr = round2(totals.byArea[a].usd * s.usdInr);
  }
  const count = totals.onboardings || 1;
  return {
    from: input.from,
    to: input.to,
    plan: input.plan,
    days: o.days,
    capCredits: o.capCredits,
    operations: o.operations,
    usdInr: s.usdInr,
    margin: s.margin,
    creditsPerRupee: s.creditsPerRupee,
    rows,
    totals: {
      ...totals,
      usd: r4(totals.usd),
      inr: round2(totals.usd * s.usdInr),
      credits: round2(totals.credits),
      paidByVentaiq: round2(totals.paidByVentaiq),
    },
    average: totals.onboardings
      ? { usd: r4(totals.usd / count), inr: round2((totals.usd * s.usdInr) / count), credits: round2(totals.credits / count) }
      : { usd: 0, inr: 0, credits: 0 },
  };
}

const csvCell = (v: unknown) => {
  const t =
    v === null || v === undefined
      ? ''
      : typeof v === 'string'
        ? v
        : typeof v === 'number' || typeof v === 'boolean' || typeof v === 'bigint'
          ? String(v)
          : JSON.stringify(v);
  // Quote, and stop spreadsheet formulas in names (=, +, -, @ at the start).
  const safe = /^[=+\-@]/.test(t) && !/^-?\d/.test(t) ? `'${t}` : t;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

/** CSV of the report: one row per org, then a totals and an average row. */
export function onboardingCostsCsv(r: OnboardingCostsReport): string {
  const areaCols = ONBOARDING_COST_AREAS.flatMap((a) => [`${a}_usd`, `${a}_inr`]);
  const header = ['organization', 'organization_id', 'plan', 'exempt', 'created_at', 'window_ends_at', 'completed_at', 'status', 'ai_calls', 'cost_usd', 'cost_inr', ...areaCols, 'credits_at_margin', 'credits_paid_by_ventaiq'];
  const lines = [header.join(',')];
  for (const row of r.rows) {
    lines.push(
      [
        row.name,
        row.organizationId,
        row.plan,
        row.exempt ? 'yes' : 'no',
        row.createdAt,
        row.windowEndsAt,
        row.completedAt ?? '',
        row.status,
        row.calls,
        row.usd,
        row.inr,
        ...ONBOARDING_COST_AREAS.flatMap((a) => [row.byArea[a].usd, row.byArea[a].inr]),
        row.credits,
        row.paidByVentaiq,
      ]
        .map(csvCell)
        .join(','),
    );
  }
  const t = r.totals;
  lines.push(
    ['TOTAL', '', r.plan ?? 'all', '', r.from, r.to, '', `${t.onboardings} onboardings`, t.calls, t.usd, t.inr, ...ONBOARDING_COST_AREAS.flatMap((a) => [t.byArea[a].usd, t.byArea[a].inr]), t.credits, t.paidByVentaiq]
      .map(csvCell)
      .join(','),
  );
  lines.push(['AVERAGE per onboarding', '', '', '', '', '', '', '', '', r.average.usd, r.average.inr, ...ONBOARDING_COST_AREAS.flatMap(() => ['', '']), r.average.credits, ''].map(csvCell).join(','));
  return lines.join('\n') + '\n';
}
