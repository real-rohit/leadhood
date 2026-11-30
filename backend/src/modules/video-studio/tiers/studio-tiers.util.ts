/**
 * Video Studio quality tiers (PRD v2.1 FR-07, FR-21, FR-22).
 *
 * Customers pick a quality tier (Smart Mix, Budget, Good, Best), never an AI company. Each tier
 * has an ordered list of engines (provider + model) a Super Admin sets in System Console →
 * AI platform → Studio tiers, a price in credits per 5-second clip, the plans that see it and an
 * on/off switch. A clip runs on the first enabled, healthy engine of its tier; when that engine
 * fails, is offline or refuses the prompt, the next engine of the SAME tier is tried (at most 2
 * fallbacks). The customer always pays the tier price that was quoted.
 *
 * Pure: storage, health and the provider calls live in StudioTiersService / TierVideoProvider.
 */

import {
  VIDEO_MODEL_SPECS,
  modelMismatch,
  type StudioVideoModelSpec,
} from '../providers/price-table.js';
import type { StudioAspect } from '../studio.types.js';

export const STUDIO_CLIP_TIER_IDS = ['smart_mix', 'budget', 'good', 'best'] as const;
export type StudioClipTierId = (typeof STUDIO_CLIP_TIER_IDS)[number];

export const STUDIO_VOICE_TIER_IDS = ['basic', 'natural', 'premium', 'own'] as const;
export type StudioVoiceTierId = (typeof STUDIO_VOICE_TIER_IDS)[number];

/** The provider id of the tier engine in the video provider registry (tool ids `tier:<tier>`). */
export const TIER_PROVIDER_ID = 'tier';
/** Platform settings row that holds the Super Admin's tier config. */
export const STUDIO_TIERS_SETTING_KEY = 'studioTiers';
/** At most this many engines after the first (FR-22). */
export const TIER_MAX_FALLBACKS = 2;
/** Prices are per 5-second clip; longer clips pay per started 5 seconds. */
export const TIER_PRICE_SECONDS = 5;

/** English labels (the apps translate them through webStudioTiers.*). */
export const CLIP_TIER_LABELS: Record<StudioClipTierId, string> = {
  smart_mix: 'Smart Mix',
  budget: 'Low price',
  good: 'Good quality',
  best: 'Best quality',
};
export const CLIP_TIER_LINES: Record<StudioClipTierId, string> = {
  smart_mix: 'A good clip at a fair price: we pick the right engine for each scene.',
  budget: 'Lowest price. Fine for simple scenes and quick tests.',
  good: 'Sharp, natural clips for most ads and reels.',
  best: 'The most real-looking clips, for hero shots and launches.',
};
export const VOICE_TIER_LABELS: Record<StudioVoiceTierId, string> = {
  basic: 'Basic',
  natural: 'Natural',
  premium: 'Premium',
  own: 'Your own voice',
};

export const isVoiceTierId = (v: unknown): v is StudioVoiceTierId =>
  typeof v === 'string' && (STUDIO_VOICE_TIER_IDS as readonly string[]).includes(v);

/**
 * Voice tier engines (TTS provider + model), tried in order with the same fallback rule as clips
 * (at most 2 fallbacks, same tier). `own` is a member's cloned voice: it never falls back to a
 * different voice.
 */
export const VOICE_TIER_ENGINES: Record<StudioVoiceTierId, Array<{ provider: string; model: string }>> = {
  basic: [
    { provider: 'gemini', model: 'gemini-2.5-flash-preview-tts' },
    { provider: 'elevenlabs', model: 'eleven_flash_v2_5' },
  ],
  natural: [
    { provider: 'gemini', model: 'gemini-2.5-pro-preview-tts' },
    { provider: 'gemini', model: 'gemini-2.5-flash-preview-tts' },
    { provider: 'elevenlabs', model: 'eleven_turbo_v2_5' },
  ],
  premium: [
    { provider: 'elevenlabs', model: 'eleven_multilingual_v2' },
    { provider: 'elevenlabs', model: 'eleven_flash_v2_5' },
    { provider: 'gemini', model: 'gemini-2.5-pro-preview-tts' },
  ],
  own: [{ provider: 'elevenlabs', model: 'eleven_multilingual_v2' }],
};

/** A tier voice id is `<engine provider>:<that provider's voice id>`. */
export function splitTierVoiceId(id: string): { provider: string; voiceId: string } | null {
  const at = String(id || '').indexOf(':');
  if (at <= 0) return null;
  return { provider: id.slice(0, at), voiceId: id.slice(at + 1) };
}

/** Default credits for one 5-second clip. */
export const DEFAULT_TIER_CREDITS: Record<StudioClipTierId, number> = {
  smart_mix: 45,
  budget: 20,
  good: 70,
  best: 135,
};

export interface StudioTierEngine {
  provider: string;
  model: string;
  enabled: boolean;
}

export interface StudioClipTierConfig {
  id: StudioClipTierId;
  enabled: boolean;
  creditsPer5s: number;
  /** Plan keys that see the tier; empty = every plan. */
  plans: string[];
  engines: StudioTierEngine[];
}

export interface StudioTiersConfig {
  tiers: StudioClipTierConfig[];
}

const engine = (provider: string, model: string): StudioTierEngine => ({
  provider,
  model,
  enabled: true,
});

/** Engine lists seeded from the price table (providers/price-table.ts), cheapest first per tier. */
export const DEFAULT_TIER_ENGINES: Record<StudioClipTierId, StudioTierEngine[]> = {
  smart_mix: [
    engine('fal', 'fal-ai/kling-video/v2.5-turbo/pro'),
    engine('veo', 'veo-3.1-fast-generate-preview'),
    engine('replicate', 'kwaivgi/kling-v2.5-turbo-pro'),
  ],
  budget: [
    engine('replicate', 'wan-video/wan-2.2-fast'),
    engine('fal', 'fal-ai/bytedance/seedance/v1/lite'),
    engine('replicate', 'bytedance/seedance-1-lite'),
  ],
  good: [
    engine('veo', 'veo-3.1-fast-generate-preview'),
    engine('fal', 'fal-ai/kling-video/v2.1/pro'),
    engine('fal', 'fal-ai/bytedance/seedance/v1/pro'),
  ],
  best: [
    engine('veo', 'veo-3.1-generate-preview'),
    engine('fal', 'fal-ai/luma-dream-machine/ray-2'),
    engine('replicate', 'bytedance/seedance-1-pro'),
  ],
};

export function defaultTiersConfig(): StudioTiersConfig {
  return {
    tiers: STUDIO_CLIP_TIER_IDS.map((id) => ({
      id,
      enabled: true,
      creditsPer5s: DEFAULT_TIER_CREDITS[id],
      plans: [],
      engines: DEFAULT_TIER_ENGINES[id].map((e) => ({ ...e })),
    })),
  };
}

export const isClipTierId = (v: unknown): v is StudioClipTierId =>
  typeof v === 'string' && (STUDIO_CLIP_TIER_IDS as readonly string[]).includes(v);

const PROVIDER_RE = /^[a-z][a-z0-9_-]{1,30}$/;
const MODEL_RE = /^[A-Za-z0-9._:/-]{1,160}$/;
const PLAN_RE = /^[a-z0-9_-]{1,40}$/;

/**
 * A saved (or posted) config made safe: every tier present once in a fixed order, prices whole
 * credits 0..100000, at most 8 engines per tier, no tier engine pointing at another tier. Unknown
 * fields are dropped; a missing tier gets its default. Throws only with `strict` (a Super Admin
 * save), with a readable reason.
 */
export function normalizeTiersConfig(
  raw: unknown,
  strict = false,
): StudioTiersConfig {
  const fail = (msg: string): never => {
    throw new Error(msg);
  };
  const defaults = defaultTiersConfig();
  const list = Array.isArray((raw as any)?.tiers) ? ((raw as any).tiers as unknown[]) : [];
  const byId = new Map<string, Record<string, unknown>>();
  for (const t of list) {
    if (t && typeof t === 'object' && isClipTierId((t as any).id)) {
      byId.set((t as any).id, t as Record<string, unknown>);
    } else if (strict) fail('Each tier needs an id: smart_mix, budget, good or best.');
  }
  return {
    tiers: defaults.tiers.map((def) => {
      const t = byId.get(def.id);
      if (!t) return def;
      const credits = Number(t.creditsPer5s);
      let creditsPer5s = def.creditsPer5s;
      if (t.creditsPer5s !== undefined) {
        if (Number.isFinite(credits) && credits >= 0 && credits <= 100_000) {
          creditsPer5s = Math.round(credits);
        } else if (strict) fail('The price must be a number of credits from 0 to 100000.');
      }
      const plans = Array.isArray(t.plans)
        ? [...new Set(t.plans.map((p) => String(p).trim().toLowerCase()).filter((p) => PLAN_RE.test(p)))]
        : def.plans;
      let engines = def.engines;
      if (Array.isArray(t.engines)) {
        engines = [];
        for (const e of t.engines as unknown[]) {
          const provider = String((e as any)?.provider ?? '').trim();
          const model = String((e as any)?.model ?? '').trim();
          if (!PROVIDER_RE.test(provider) || !MODEL_RE.test(model) || provider === TIER_PROVIDER_ID) {
            if (strict) fail('Each engine needs a provider id and a model id.');
            continue;
          }
          if (engines.some((x) => x.provider === provider && x.model === model)) continue;
          engines.push({ provider, model, enabled: (e as any)?.enabled !== false });
        }
        if (engines.length > 8) {
          if (strict) fail('A tier can have at most 8 engines.');
          engines = engines.slice(0, 8);
        }
      }
      return {
        id: def.id,
        enabled: t.enabled === undefined ? def.enabled : t.enabled === true,
        creditsPer5s,
        plans,
        engines,
      };
    }),
  };
}

/** Credits for one clip of `seconds` (per started 5 seconds). */
export function tierCredits(tier: Pick<StudioClipTierConfig, 'creditsPer5s'>, seconds: number): number {
  const s = Number.isFinite(seconds) && seconds > 0 ? seconds : TIER_PRICE_SECONDS;
  return Math.max(0, Math.round(tier.creditsPer5s * Math.ceil(s / TIER_PRICE_SECONDS - 1e-9)));
}

/** The tier is offered to an org on this plan. */
export function tierVisibleFor(tier: StudioClipTierConfig, plan: string | null | undefined): boolean {
  if (!tier.enabled) return false;
  if (!tier.plans.length) return true;
  return tier.plans.includes(String(plan || '').toLowerCase());
}

export interface PublicStudioTier {
  id: StudioClipTierId;
  label: string;
  creditsPer5s: number;
  available: boolean;
}

/** GET /video-studio/tiers: no provider names, no engine lists. */
export function publicTiers(
  config: StudioTiersConfig,
  plan: string | null | undefined,
  isUsable: (tier: StudioClipTierConfig) => boolean,
): PublicStudioTier[] {
  return config.tiers
    .filter((t) => tierVisibleFor(t, plan))
    .map((t) => ({
      id: t.id,
      label: CLIP_TIER_LABELS[t.id],
      creditsPer5s: t.creditsPer5s,
      available: isUsable(t),
    }));
}

/** The price-table spec of an engine (null when the model is not in the table). */
export function engineSpec(e: Pick<StudioTierEngine, 'provider' | 'model'>): StudioVideoModelSpec | null {
  return VIDEO_MODEL_SPECS.find((m) => m.provider === e.provider && m.id === e.model) ?? null;
}

export interface TierEngineState {
  /** Key saved / app connected / Chrome online for this org. */
  available: boolean;
  /** Not failing over and over just now (circuit breaker). */
  healthy: boolean;
}

/**
 * The engines of a tier in the order to try them for one clip: enabled, available, healthy,
 * able to make this clip (shape, reference image), not tried before. At most 1 + 2 fallbacks
 * in total across the clip's life, so `alreadyTried` counts against the limit too.
 */
export function tierCandidates(
  tier: StudioClipTierConfig,
  need: { aspect?: StudioAspect; hasReferenceImage?: boolean },
  state: (e: StudioTierEngine) => TierEngineState,
  alreadyTried: Array<Pick<StudioTierEngine, 'provider' | 'model'>> = [],
): StudioTierEngine[] {
  const left = Math.max(0, TIER_MAX_FALLBACKS + 1 - alreadyTried.length);
  const tried = (e: StudioTierEngine) =>
    alreadyTried.some((t) => t.provider === e.provider && t.model === e.model);
  return tier.engines
    .filter((e) => e.enabled && !tried(e))
    .filter((e) => {
      const spec = engineSpec(e);
      // An engine missing from the price table (an added provider) is trusted to fit.
      if (spec && modelMismatch(spec, need)) return false;
      const s = state(e);
      return s.available && s.healthy;
    })
    .slice(0, left);
}

export interface TierAttemptLog {
  provider: string;
  model: string;
  ok: boolean;
  reason?: string;
}

/**
 * Runs `start` on the tier's candidates in order until one starts: every failure is logged with
 * its reason and the next engine is tried. Throws TierExhaustedError (customer-safe message,
 * reasons kept for the admin) when none starts.
 */
export async function routeTierStart<T>(
  candidates: StudioTierEngine[],
  start: (e: StudioTierEngine) => Promise<T>,
  log: (entry: TierAttemptLog) => void | Promise<void>,
): Promise<{ engine: StudioTierEngine; result: T; fallbacks: number }> {
  const reasons: string[] = [];
  for (let i = 0; i < candidates.length; i++) {
    const e = candidates[i];
    try {
      const result = await start(e);
      await log({ provider: e.provider, model: e.model, ok: true });
      return { engine: e, result, fallbacks: i };
    } catch (err) {
      const reason = String((err as Error)?.message || err || 'failed').slice(0, 500);
      reasons.push(`${e.provider}/${e.model}: ${reason}`);
      await log({ provider: e.provider, model: e.model, ok: false, reason });
    }
  }
  throw new TierExhaustedError(reasons);
}

/** The customer-facing text when no engine of the tier could make the clip (no provider names). */
export const TIER_UNAVAILABLE_MESSAGE =
  'This quality cannot make the clip right now. Try again in a few minutes or pick another quality.';

export class TierExhaustedError extends Error {
  constructor(readonly reasons: string[]) {
    super(TIER_UNAVAILABLE_MESSAGE);
    this.name = 'TierExhaustedError';
  }
}

/** Fallback rate per provider from attempt counts (admin page). */
export function fallbackRates(
  rows: Array<{ provider: string; attempts: number; failures: number }>,
): Array<{ provider: string; attempts: number; failures: number; fallbackRate: number }> {
  return rows
    .map((r) => ({
      ...r,
      fallbackRate: r.attempts > 0 ? Math.round((r.failures / r.attempts) * 1000) / 1000 : 0,
    }))
    .sort((a, b) => b.fallbackRate - a.fallbackRate || b.attempts - a.attempts);
}
