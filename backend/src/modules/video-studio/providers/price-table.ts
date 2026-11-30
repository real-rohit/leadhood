/**
 * Price and limits of every AI video model the Studio can use.
 *
 * EVERY PRICE HERE IS AN ESTIMATE. Verify it on the provider's own pricing page before the first
 * real call, and again when a provider changes a model:
 *   Veo        https://ai.google.dev/gemini-api/docs/pricing
 *   fal.ai     https://fal.ai/models (each model page lists its price)
 *   Replicate  https://replicate.com/pricing (each model page lists its price)
 *   Runway     https://docs.dev.runwayml.com/guides/pricing/
 *   HeyGen     billed from the org's HeyGen plan credits (Connected Apps), not in USD
 *   Flow       made in the member's own Chrome with their Google AI plan credits: 0 here
 * Model ids, clip lengths and input names were written from the providers' public docs and are
 * also to verify with one real call each (owner OK + stated cost first, plan §6).
 *
 * The cost shown to the person, checked against maxAiVideoUsdPerVideo and the org spend caps, AND
 * charged in credits once the clip is made is seconds x usdPerSecond from this table, unless
 * System Console → AI platform → Credits → mediaPrices has an exact "provider:model id" (or
 * "provider:prefix*") row: that row then sets both the quote and the charge
 * (KeyedVideoProvider.quoteUsd / finished, AiCoreService.mediaQuoteUsd). Veo is priced only by the
 * System Console rows (gemini:veo-3.1-*); its usdPerSecond here is the fallback.
 *
 * Checked 2026-11-12 (vendor pages / search snapshots): fal Kling 2.1 Std $0.056/s, Pro $0.098/s,
 * Kling 2.5 Turbo Pro $0.07/s, Hailuo 02 $0.045/s (768p), Wan 2.2 A14B $0.10/s (720p); Runway
 * Gen-4 Turbo 5 credits/s at $0.01; Veo 3.1 720p Lite $0.05, Fast $0.10, Quality $0.40 (audio on).
 */

import type {
  StudioAspect,
  StudioVideoModel,
  StudioVideoProviderId,
} from '../studio.types.js';

export interface StudioVideoModelSpec extends StudioVideoModel {
  provider: StudioVideoProviderId;
  /** Clip lengths the model accepts. Absent: any whole second from minSeconds to maxSeconds. */
  secondsOptions?: number[];
  /** Shapes when a reference image is given (the clip follows the image). Absent: `aspects`. */
  imageAspects?: StudioAspect[];
  /** API path per mode (fal endpoint id / Replicate "owner/name"). Absent: the model id itself. */
  endpoints?: { textToVideo?: string; imageToVideo?: string };
  /** Fixed input fields sent with every request (resolution, mode, ...). */
  input?: Record<string, unknown>;
}

const ALL: StudioAspect[] = ['9:16', '1:1', '16:9'];
const WIDE_TALL: StudioAspect[] = ['9:16', '16:9'];

export const VIDEO_PROVIDER_LABELS: Record<StudioVideoProviderId, string> = {
  veo: 'Google Veo',
  fal: 'fal.ai',
  replicate: 'Replicate',
  runway: 'Runway',
  higgsfield: 'Higgsfield',
  heygen: 'HeyGen',
  flow: 'Google Flow (your Chrome)',
  tier: 'Leadhood',
  mock: 'Test placeholder',
};

export const MOCK_VIDEO_MODEL_ID = 'mock-clip';
export const HEYGEN_AVATAR_MODEL_ID = 'heygen-avatar';
export const FLOW_FAST_MODEL_ID = 'flow-veo-3.1-fast';

export const VIDEO_MODEL_SPECS: StudioVideoModelSpec[] = [
  // ---------------------------------------------------------------- Veo (org Gemini key)
  // usdPerSecond is only the fallback: the price that counts is the System Console media price
  // table (gemini:veo-3.1-lite* / gemini:veo-3.1-fast* / gemini:veo-3.1-generate*, 720p list
  // price per second, audio included). Modes per model: veo-modes.util.ts.
  {
    provider: 'veo',
    id: 'veo-3.1-lite-generate-preview',
    label: 'Veo 3.1 Lite',
    family: 'veo',
    usdPerSecond: 0.05,
    minSeconds: 4,
    maxSeconds: 8,
    secondsOptions: [4, 6, 8],
    aspects: WIDE_TALL,
    imageToVideo: true,
    textToVideo: true,
    withAudio: true,
    modes: ['text'],
  },
  {
    provider: 'veo',
    id: 'veo-3.1-fast-generate-preview',
    label: 'Veo 3.1 Fast',
    family: 'veo',
    usdPerSecond: 0.1,
    minSeconds: 4,
    maxSeconds: 8,
    secondsOptions: [4, 6, 8],
    aspects: WIDE_TALL,
    imageToVideo: true,
    textToVideo: true,
    withAudio: true,
    modes: ['text', 'ingredients', 'frames', 'extend'],
  },
  {
    provider: 'veo',
    id: 'veo-3.1-generate-preview',
    label: 'Veo 3.1 Quality',
    family: 'veo',
    usdPerSecond: 0.4,
    minSeconds: 4,
    maxSeconds: 8,
    secondsOptions: [4, 6, 8],
    aspects: WIDE_TALL,
    imageToVideo: true,
    textToVideo: true,
    withAudio: true,
    modes: ['text', 'ingredients', 'frames', 'extend'],
  },

  // ---------------------------------------------------------------- fal.ai
  {
    provider: 'fal',
    id: 'fal-ai/kling-video/v2.1/standard',
    label: 'Kling 2.1 Standard',
    family: 'kling',
    usdPerSecond: 0.056, // fal: $0.28 for 5 s + $0.056 a second (2026-11)
    minSeconds: 5,
    maxSeconds: 10,
    secondsOptions: [5, 10],
    aspects: ALL, // follows the reference image
    imageToVideo: true,
    textToVideo: false,
    endpoints: {
      imageToVideo: 'fal-ai/kling-video/v2.1/standard/image-to-video',
    },
  },
  {
    provider: 'fal',
    id: 'fal-ai/kling-video/v2.1/pro',
    label: 'Kling 2.1 Pro',
    family: 'kling',
    usdPerSecond: 0.098, // fal: $0.49 for 5 s + $0.098 a second (2026-11)
    minSeconds: 5,
    maxSeconds: 10,
    secondsOptions: [5, 10],
    aspects: ALL, // follows the reference image
    imageToVideo: true,
    textToVideo: false,
    endpoints: { imageToVideo: 'fal-ai/kling-video/v2.1/pro/image-to-video' },
  },
  {
    provider: 'fal',
    id: 'fal-ai/kling-video/v2.5-turbo/pro',
    label: 'Kling 2.5 Turbo Pro',
    family: 'kling',
    usdPerSecond: 0.07,
    minSeconds: 5,
    maxSeconds: 10,
    secondsOptions: [5, 10],
    aspects: ALL,
    imageToVideo: true,
    textToVideo: true,
    endpoints: {
      textToVideo: 'fal-ai/kling-video/v2.5-turbo/pro/text-to-video',
      imageToVideo: 'fal-ai/kling-video/v2.5-turbo/pro/image-to-video',
    },
  },
  {
    provider: 'fal',
    id: 'fal-ai/luma-dream-machine/ray-2',
    label: 'Luma Ray 2 (720p)',
    family: 'luma',
    usdPerSecond: 0.2,
    minSeconds: 5,
    maxSeconds: 9,
    secondsOptions: [5, 9],
    aspects: ALL,
    imageToVideo: true,
    textToVideo: true,
    endpoints: {
      textToVideo: 'fal-ai/luma-dream-machine/ray-2',
      imageToVideo: 'fal-ai/luma-dream-machine/ray-2/image-to-video',
    },
    input: { resolution: '720p' },
  },
  {
    provider: 'fal',
    id: 'fal-ai/bytedance/seedance/v1/lite',
    label: 'Seedance 1 Lite (720p)',
    family: 'seedance',
    usdPerSecond: 0.036,
    minSeconds: 3,
    maxSeconds: 12,
    aspects: ALL,
    imageToVideo: true,
    textToVideo: true,
    endpoints: {
      textToVideo: 'fal-ai/bytedance/seedance/v1/lite/text-to-video',
      imageToVideo: 'fal-ai/bytedance/seedance/v1/lite/image-to-video',
    },
    input: { resolution: '720p' },
  },
  {
    provider: 'fal',
    id: 'fal-ai/bytedance/seedance/v1/pro',
    label: 'Seedance 1 Pro (1080p)',
    family: 'seedance',
    usdPerSecond: 0.124,
    minSeconds: 3,
    maxSeconds: 12,
    aspects: ALL,
    imageToVideo: true,
    textToVideo: true,
    endpoints: {
      textToVideo: 'fal-ai/bytedance/seedance/v1/pro/text-to-video',
      imageToVideo: 'fal-ai/bytedance/seedance/v1/pro/image-to-video',
    },
    input: { resolution: '1080p' },
  },
  {
    provider: 'fal',
    id: 'fal-ai/minimax/hailuo-02/standard',
    label: 'MiniMax Hailuo 02 Standard',
    family: 'hailuo',
    usdPerSecond: 0.045,
    minSeconds: 6,
    maxSeconds: 10,
    secondsOptions: [6, 10],
    // Text-to-video has no aspect input (wide only); image-to-video follows the image.
    aspects: ['16:9'],
    imageAspects: ALL,
    imageToVideo: true,
    textToVideo: true,
    endpoints: {
      textToVideo: 'fal-ai/minimax/hailuo-02/standard/text-to-video',
      imageToVideo: 'fal-ai/minimax/hailuo-02/standard/image-to-video',
    },
  },
  {
    provider: 'fal',
    id: 'fal-ai/wan/v2.2-a14b',
    label: 'Wan 2.2 (720p)',
    family: 'wan',
    usdPerSecond: 0.1, // fal: $0.10 a second at 720p (2026-11)
    minSeconds: 5,
    maxSeconds: 5,
    secondsOptions: [5],
    aspects: ALL,
    imageToVideo: true,
    textToVideo: true,
    endpoints: {
      textToVideo: 'fal-ai/wan/v2.2-a14b/text-to-video',
      imageToVideo: 'fal-ai/wan/v2.2-a14b/image-to-video',
    },
    input: { resolution: '720p' },
  },

  // ---------------------------------------------------------------- Replicate
  {
    provider: 'replicate',
    id: 'kwaivgi/kling-v2.1/standard',
    label: 'Kling 2.1 Standard',
    family: 'kling',
    usdPerSecond: 0.05,
    minSeconds: 5,
    maxSeconds: 10,
    secondsOptions: [5, 10],
    aspects: ALL, // follows the reference image
    imageToVideo: true,
    textToVideo: false,
    endpoints: { imageToVideo: 'kwaivgi/kling-v2.1' },
    input: { mode: 'standard' },
  },
  {
    provider: 'replicate',
    id: 'kwaivgi/kling-v2.1/pro',
    label: 'Kling 2.1 Pro',
    family: 'kling',
    usdPerSecond: 0.09,
    minSeconds: 5,
    maxSeconds: 10,
    secondsOptions: [5, 10],
    aspects: ALL, // follows the reference image
    imageToVideo: true,
    textToVideo: false,
    endpoints: { imageToVideo: 'kwaivgi/kling-v2.1' },
    input: { mode: 'pro' },
  },
  {
    provider: 'replicate',
    id: 'kwaivgi/kling-v2.5-turbo-pro',
    label: 'Kling 2.5 Turbo Pro',
    family: 'kling',
    usdPerSecond: 0.07,
    minSeconds: 5,
    maxSeconds: 10,
    secondsOptions: [5, 10],
    aspects: ALL,
    imageToVideo: true,
    textToVideo: true,
  },
  {
    provider: 'replicate',
    id: 'luma/ray-2-720p',
    label: 'Luma Ray 2 (720p)',
    family: 'luma',
    usdPerSecond: 0.18,
    minSeconds: 5,
    maxSeconds: 9,
    secondsOptions: [5, 9],
    aspects: ALL,
    imageToVideo: true,
    textToVideo: true,
  },
  {
    provider: 'replicate',
    id: 'bytedance/seedance-1-lite',
    label: 'Seedance 1 Lite (720p)',
    family: 'seedance',
    usdPerSecond: 0.036,
    minSeconds: 3,
    maxSeconds: 12,
    aspects: ALL,
    imageToVideo: true,
    textToVideo: true,
    input: { resolution: '720p' },
  },
  {
    provider: 'replicate',
    id: 'bytedance/seedance-1-pro',
    label: 'Seedance 1 Pro (1080p)',
    family: 'seedance',
    usdPerSecond: 0.15,
    minSeconds: 3,
    maxSeconds: 12,
    aspects: ALL,
    imageToVideo: true,
    textToVideo: true,
    input: { resolution: '1080p' },
  },
  {
    provider: 'replicate',
    id: 'minimax/hailuo-02',
    label: 'MiniMax Hailuo 02 Standard',
    family: 'hailuo',
    usdPerSecond: 0.045,
    minSeconds: 6,
    maxSeconds: 10,
    secondsOptions: [6, 10],
    // Text-to-video has no aspect input (wide only); image-to-video follows the image.
    aspects: ['16:9'],
    imageAspects: ALL,
    imageToVideo: true,
    textToVideo: true,
    input: { resolution: '768p' },
  },
  {
    provider: 'replicate',
    id: 'wan-video/wan-2.2-fast',
    label: 'Wan 2.2 Fast',
    family: 'wan',
    usdPerSecond: 0.02,
    minSeconds: 5,
    maxSeconds: 5,
    secondsOptions: [5],
    aspects: WIDE_TALL,
    imageToVideo: true,
    textToVideo: true,
    endpoints: {
      textToVideo: 'wan-video/wan-2.2-t2v-fast',
      imageToVideo: 'wan-video/wan-2.2-i2v-fast',
    },
  },

  // ---------------------------------------------------------------- Runway
  {
    provider: 'runway',
    id: 'gen4_turbo',
    label: 'Runway Gen-4 Turbo',
    family: 'runway',
    usdPerSecond: 0.05, // 5 credits per second at $0.01 per credit
    minSeconds: 5,
    maxSeconds: 10,
    secondsOptions: [5, 10],
    aspects: ALL,
    imageToVideo: true, // needs a reference image (image_to_video)
    textToVideo: false,
  },

  // ---------------------------------------------------------------- Higgsfield (api.higgsfield.ai)
  // Higgsfield has no public per-model price page; prices checked 2026-11-19: Seedance 2.0 standard
  // is $0.3034/s on fal.ai, Seedance 2.x 720p via BytePlus about $0.231/s, Higgsfield's own blog
  // lists Seedance 2.5 720p at 30 credits/s. The old $0.15/s was below several of these, so the
  // high end is used (never charge less than the vendor bills). A System Console
  // "higgsfield:seedance-2.0" row overrides it; check the Higgsfield console after the first clip.
  {
    provider: 'higgsfield',
    id: 'seedance-2.0',
    label: 'Seedance 2.0 (Higgsfield)',
    family: 'seedance',
    usdPerSecond: 0.31,
    minSeconds: 5,
    maxSeconds: 10,
    secondsOptions: [5, 10],
    aspects: ALL,
    imageToVideo: true,
    textToVideo: true,
    endpoints: {
      textToVideo: 'bytedance/seedance-2.0/text-to-video',
      imageToVideo: 'bytedance/seedance-2.0/image-to-video',
    },
  },


  // ---------------------------------------------------------------- HeyGen (Connected Apps)
  {
    provider: 'heygen',
    id: HEYGEN_AVATAR_MODEL_ID,
    label: 'HeyGen avatar presenter',
    family: 'heygen',
    // An org's own connection pays from its HeyGen plan (ownKey → 0 credits). On a shared or the
    // platform account the provider charges HEYGEN_PLATFORM_USD_PER_SECOND on the real length.
    usdPerSecond: 0,
    minSeconds: 3,
    maxSeconds: 30,
    aspects: ALL,
    imageToVideo: false,
    textToVideo: true, // the prompt is the line the avatar speaks
    withAudio: true,
  },

  // ---------------------------------------------------------------- Google Flow (member's Chrome)
  // Made by the Leadhood Capture extension in flow.google.com with the person's own Google AI
  // plan, so 0 Leadhood credits and nothing against the AI spend caps. Ids are ours; the extension
  // maps them to the model names Flow shows (agent/flow-selectors.js FLOW_MODELS).
  {
    provider: 'flow',
    id: FLOW_FAST_MODEL_ID,
    label: 'Veo 3.1 Fast in Flow',
    family: 'veo',
    usdPerSecond: 0,
    minSeconds: 4,
    maxSeconds: 8,
    secondsOptions: [4, 6, 8],
    aspects: WIDE_TALL,
    imageToVideo: true, // Ingredients (up to 3 photos) or Frames (first / last)
    textToVideo: true,
    withAudio: true,
  },
  {
    provider: 'flow',
    id: 'flow-veo-3.1-quality',
    label: 'Veo 3.1 Quality in Flow',
    family: 'veo',
    usdPerSecond: 0,
    minSeconds: 4,
    maxSeconds: 8,
    secondsOptions: [4, 6, 8],
    aspects: WIDE_TALL,
    imageToVideo: true,
    textToVideo: true,
    withAudio: true,
  },

  // ---------------------------------------------------------------- Mock (dry run / tests)
  {
    provider: 'mock',
    id: MOCK_VIDEO_MODEL_ID,
    label: 'Placeholder clip (free)',
    family: 'mock',
    usdPerSecond: 0,
    minSeconds: 1,
    maxSeconds: 12,
    aspects: ALL,
    imageToVideo: true,
    textToVideo: true,
  },
];

/**
 * Specs a provider builds at run time (the quality tiers: their price comes from the Super Admin
 * config). providerModelSpecs / findModelSpec see them like table rows.
 */
const DYNAMIC_SPECS = new Map<string, () => StudioVideoModelSpec[]>();

export function registerModelSpecs(
  provider: StudioVideoProviderId,
  specs: () => StudioVideoModelSpec[],
): void {
  DYNAMIC_SPECS.set(provider, specs);
}

export function providerModelSpecs(
  provider: StudioVideoProviderId,
): StudioVideoModelSpec[] {
  const dynamic = DYNAMIC_SPECS.get(provider);
  return [
    ...VIDEO_MODEL_SPECS.filter((m) => m.provider === provider),
    ...(dynamic ? dynamic() : []),
  ];
}

export function findModelSpec(
  provider: StudioVideoProviderId,
  modelId: string | null | undefined,
): StudioVideoModelSpec | null {
  const id = String(modelId || '').trim();
  if (!id) return null;
  return providerModelSpecs(provider).find((m) => m.id === id) ?? null;
}

/** The public model shape (what the API, MCP and UI see): no internal request fields. */
export function toPublicModel(spec: StudioVideoModelSpec): StudioVideoModel {
  return {
    id: spec.id,
    label: spec.label,
    family: spec.family,
    usdPerSecond: spec.usdPerSecond,
    minSeconds: spec.minSeconds,
    maxSeconds: spec.maxSeconds,
    aspects: [...spec.aspects],
    imageToVideo: spec.imageToVideo,
    textToVideo: spec.textToVideo,
    ...(spec.withAudio ? { withAudio: true } : {}),
    ...(spec.modes ? { modes: [...spec.modes] } : {}),
    ...(spec.secondsOptions
      ? { secondsOptions: [...spec.secondsOptions] }
      : {}),
  };
}

export function publicModels(
  provider: StudioVideoProviderId,
): StudioVideoModel[] {
  return providerModelSpecs(provider).map(toPublicModel);
}

/** The clip length the model will make for a wanted length (nearest accepted; ties go shorter). */
export function snapModelSeconds(
  spec: Pick<
    StudioVideoModelSpec,
    'minSeconds' | 'maxSeconds' | 'secondsOptions'
  >,
  seconds: number,
): number {
  const wanted = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const options = (spec.secondsOptions ?? []).filter((s) => s > 0);
  if (options.length) {
    return options.reduce(
      (best, s) => (Math.abs(s - wanted) < Math.abs(best - wanted) ? s : best),
      options[0],
    );
  }
  return Math.min(
    spec.maxSeconds,
    Math.max(spec.minSeconds, Math.round(wanted || spec.minSeconds)),
  );
}

/** Estimated price of one clip: snapped seconds x price per second (4 decimals). */
export function estimateModelUsd(
  spec: StudioVideoModelSpec | null | undefined,
  seconds: number,
): number {
  if (!spec) return 0;
  return (
    Math.round(snapModelSeconds(spec, seconds) * spec.usdPerSecond * 10_000) /
    10_000
  );
}

/** Whether the model can make this clip: the reason it cannot, or null when it can. */
export function modelMismatch(
  spec: StudioVideoModelSpec,
  need: { aspect?: StudioAspect; hasReferenceImage?: boolean },
): string | null {
  const useImage = need.hasReferenceImage === true && spec.imageToVideo;
  if (!useImage && !spec.textToVideo) {
    return `${spec.label} needs a reference image`;
  }
  const aspects = useImage ? (spec.imageAspects ?? spec.aspects) : spec.aspects;
  if (need.aspect && !aspects.includes(need.aspect)) {
    return `${spec.label} does not make ${need.aspect} clips`;
  }
  return null;
}
