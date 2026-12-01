/**
 * Edit quality (owner request 2026-11-19): before the AI edit the person picks how well the video
 * is edited: High quality, Medium quality or Fast & low cost. The person never sees a model name.
 * A Super Admin sets, per quality, which AI models do the work (System Console → AI platform →
 * Edit quality): the text models for the script and the edit plan, the picture model, and the AI
 * video engine (a provider model such as Higgsfield Seedance, or a Studio quality tier).
 *
 * Saved in platform_settings row `studioEditQuality`; the pick is saved on the project as
 * settings.editQuality. Pure: no database.
 */
import { providerOfModel, isModelForJob } from '../studio-models.util.js';
import { findModelSpec } from '../providers/price-table.js';
import { isClipTierId } from '../tiers/studio-tiers.util.js';
import type { StudioVideoProviderId } from '../studio.types.js';

export const STUDIO_EDIT_QUALITY_SETTING_KEY = 'studioEditQuality';

export const STUDIO_EDIT_QUALITIES = ['high', 'medium', 'fast'] as const;
export type StudioEditQuality = (typeof STUDIO_EDIT_QUALITIES)[number];

export const isStudioEditQuality = (v: unknown): v is StudioEditQuality =>
  typeof v === 'string' && (STUDIO_EDIT_QUALITIES as readonly string[]).includes(v);

/** Super Admin label of each quality (the customer sees the translated words in the app). */
export const EDIT_QUALITY_LABELS: Record<StudioEditQuality, string> = {
  high: 'High quality',
  medium: 'Medium quality',
  fast: 'Fast & low cost',
};

export interface StudioEditQualityTier {
  id: StudioEditQuality;
  enabled: boolean;
  /** Text model for the script and captions (null = the org's normal model). */
  scriptModel: string | null;
  /** Text model for the edit plan: take pick, scenes, QA (null = the org's normal model). */
  planningModel: string | null;
  /** Picture model (Gemini image) for AI pictures (null = the org's normal model). */
  imageModel: string | null;
  /**
   * AI video scenes: "provider:model" (e.g. "higgsfield:seedance-2.0"), "tier:<clip tier>"
   * (e.g. "tier:good"), or null for no AI video scenes (pictures and product photos only).
   */
  video: string | null;
}

export interface StudioEditQualityConfig {
  /** The quality picked for a new edit. */
  defaultQuality: StudioEditQuality;
  tiers: StudioEditQualityTier[];
}

export const DEFAULT_EDIT_QUALITY_TIERS: Record<StudioEditQuality, Omit<StudioEditQualityTier, 'id'>> = {
  high: {
    enabled: true,
    scriptModel: 'claude-opus-5-5',
    planningModel: 'claude-opus-5-5',
    imageModel: null,
    video: 'higgsfield:seedance-2.0',
  },
  medium: {
    enabled: true,
    scriptModel: 'claude-sonnet-5-5',
    planningModel: 'claude-sonnet-5-5',
    imageModel: null,
    video: 'tier:good',
  },
  fast: {
    enabled: true,
    scriptModel: 'gemini-3.1-flash-lite',
    planningModel: 'gemini-3.1-flash-lite',
    imageModel: null,
    video: null,
  },
};

export function defaultEditQualityConfig(): StudioEditQualityConfig {
  return {
    defaultQuality: 'medium',
    tiers: STUDIO_EDIT_QUALITIES.map((id) => ({ id, ...DEFAULT_EDIT_QUALITY_TIERS[id] })),
  };
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** "provider:model" or "tier:<id>" → its parts, or null when it names nothing known. */
export function parseEditQualityVideo(v: unknown): { provider: string; model: string } | null {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  const i = s.indexOf(':');
  if (i <= 0) return null;
  const provider = s.slice(0, i);
  const model = s.slice(i + 1);
  if (!model) return null;
  if (provider === 'tier') return isClipTierId(model) ? { provider, model } : null;
  return findModelSpec(provider as StudioVideoProviderId, model) ? { provider, model } : null;
}

function cleanModel(job: 'script' | 'planning' | 'image', v: unknown): string | null {
  if (v === null || v === undefined || v === '') return null;
  if (!isModelForJob(job, v)) {
    throw new Error(`"${String(v)}" is not a model for this job.`);
  }
  return String(v).trim();
}

/**
 * A saved or posted config, cleaned. `strict` (a Super Admin save) throws on a bad model id;
 * reading a saved row drops it instead (back to the org's normal model).
 */
export function normalizeEditQualityConfig(raw: unknown, strict = false): StudioEditQualityConfig {
  const base = defaultEditQualityConfig();
  if (!isObject(raw)) return base;
  const list = Array.isArray(raw.tiers) ? raw.tiers : [];
  const tiers = base.tiers.map((def) => {
    const src = list.find((t): t is Record<string, unknown> => isObject(t) && t.id === def.id);
    if (!src) return def;
    const pick = (job: 'script' | 'planning' | 'image', key: 'scriptModel' | 'planningModel' | 'imageModel') => {
      if (!(key in src)) return def[key];
      try {
        return cleanModel(job, src[key]);
      } catch (err) {
        if (strict) throw new Error(`${EDIT_QUALITY_LABELS[def.id]}: ${(err as Error).message}`);
        return def[key];
      }
    };
    let video = def.video;
    if ('video' in src) {
      if (src.video === null || src.video === '') video = null;
      else if (parseEditQualityVideo(src.video)) video = String(src.video).trim();
      else if (strict) throw new Error(`${EDIT_QUALITY_LABELS[def.id]}: unknown AI video engine "${String(src.video)}".`);
    }
    return {
      id: def.id,
      enabled: typeof src.enabled === 'boolean' ? src.enabled : def.enabled,
      scriptModel: pick('script', 'scriptModel'),
      planningModel: pick('planning', 'planningModel'),
      imageModel: pick('image', 'imageModel'),
      video,
    };
  });
  if (!tiers.some((t) => t.enabled)) {
    if (strict) throw new Error('Keep at least one quality on.');
    tiers[1].enabled = true;
  }
  const wanted = isStudioEditQuality(raw.defaultQuality) ? raw.defaultQuality : base.defaultQuality;
  const defaultQuality = tiers.find((t) => t.id === wanted)?.enabled
    ? wanted
    : (tiers.find((t) => t.enabled)!.id);
  return { defaultQuality, tiers };
}

/** What a customer sees: the qualities that are on, and which one is picked first. No model names. */
export function publicEditQualities(config: StudioEditQualityConfig): {
  defaultQuality: StudioEditQuality;
  qualities: Array<{ id: StudioEditQuality; aiVideo: boolean }>;
} {
  return {
    defaultQuality: config.defaultQuality,
    qualities: config.tiers.filter((t) => t.enabled).map((t) => ({ id: t.id, aiVideo: !!t.video })),
  };
}

/** The quality saved on a project (settings.editQuality), or null. */
export function editQualityOf(settings: unknown): StudioEditQuality | null {
  const v = isObject(settings) ? settings.editQuality : null;
  return isStudioEditQuality(v) ? v : null;
}

/** The quality a project edits at: its own pick, or the default when it has none or it is off. */
export function effectiveEditQuality(
  config: StudioEditQualityConfig,
  settings: unknown,
): StudioEditQualityTier {
  const own = editQualityOf(settings);
  const tier = own ? config.tiers.find((t) => t.id === own && t.enabled) : null;
  return tier ?? config.tiers.find((t) => t.id === config.defaultQuality)!;
}

/** Most a quality may raise a video's AI clip spend limit to (same as the B-roll planner's top). */
const QUALITY_MAX_CLIP_USD = 50;

/**
 * The AI clip spend limit (USD) that fits `clips` clips of a provider model at its shortest
 * length, or 0 for a Studio tier (priced by the tier) or an unknown model.
 */
export function qualityClipCapUsd(video: { provider: string; model: string | null }, clips: number): number {
  if (video.provider === 'tier' || !video.model) return 0;
  const spec = findModelSpec(video.provider as StudioVideoProviderId, video.model);
  if (!spec || !(spec.usdPerSecond > 0) || !(clips >= 1)) return 0;
  const shortest = spec.secondsOptions?.length ? Math.min(...spec.secondsOptions) : spec.minSeconds;
  const usd = Math.ceil(Math.round(clips) * Math.max(1, shortest) * spec.usdPerSecond * 100) / 100;
  return Math.min(QUALITY_MAX_CLIP_USD, usd);
}

/**
 * A video edited at a quality with an AI video engine gets an AI clip spend limit that fits its
 * clips. The default $1.50 is less than one 5 s Seedance clip ($1.55), so High quality made only
 * AI pictures. The limit is only raised, to the allowed clips at the engine's shortest length; the
 * cost step still shows the exact credits and asks first. Other videos are unchanged.
 */
export function withEditQualityClipCap<
  T extends { aiVideo: boolean; videoProvider: string; videoModel: string | null; maxAiVideoClips: number; maxAiVideoUsdPerVideo: number },
>(broll: T, projectSettings: unknown): T {
  if (!editQualityOf(projectSettings) || !broll.aiVideo) return broll;
  const need = qualityClipCapUsd({ provider: broll.videoProvider, model: broll.videoModel }, broll.maxAiVideoClips);
  return need > broll.maxAiVideoUsdPerVideo ? { ...broll, maxAiVideoUsdPerVideo: need } : broll;
}

/**
 * Project settings with this quality: settings.editQuality, and the B-roll AI video engine of the
 * quality (or AI video off when the quality has none). Other settings are kept.
 */
export function editQualitySettings(settings: unknown, tier: StudioEditQualityTier): Record<string, unknown> {
  const next: Record<string, unknown> = { ...(isObject(settings) ? settings : {}), editQuality: tier.id };
  const broll: Record<string, unknown> = { ...(isObject(next.broll) ? next.broll : {}) };
  const video = parseEditQualityVideo(tier.video);
  if (video) {
    broll.aiVideo = true;
    broll.videoProvider = video.provider;
    broll.videoModel = video.model;
  } else {
    broll.aiVideo = false;
  }
  next.broll = broll;
  return next;
}

/** The text / picture models of a quality, as the AI call context carries them. */
export function editQualityModels(tier: StudioEditQualityTier): {
  script: string | null;
  planning: string | null;
  image: string | null;
} {
  const ok = (m: string | null) => (m && providerOfModel(m) ? m : null);
  return { script: ok(tier.scriptModel), planning: ok(tier.planningModel), image: tier.imageModel || null };
}
