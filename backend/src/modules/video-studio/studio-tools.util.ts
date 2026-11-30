/**
 * The "Generate with" picker of the Studio: every way to fill one B-roll slot (own media, Veo 3.1
 * modes and models, the other AI video providers, providers other modules register such as
 * Google Flow, AI pictures, an imported file), with cost, speed, limits, needs and why an option
 * is greyed out. Pure: the service gathers availability and prices, this builds the list and
 * picks the suggestion. Text is English; the apps translate the codes in `needs`.
 */

import type { StudioVideoPickerInfo } from './providers/video-provider.interface.js';
import {
  VEO_EXTEND_SECONDS,
  VEO_MODE_HELP,
  VEO_MODE_LABELS,
  isVeoMode,
  veoModeSeconds,
  veoModelModes,
  type VeoMode,
} from './providers/veo-modes.util.js';
import type { StudioAspect, StudioVideoModel } from './studio.types.js';

export type StudioToolGroup =
  'own' | 'veo' | 'ai_video' | 'external' | 'ai_image' | 'import';
export type StudioToolCostKind = 'free' | 'credits' | 'own_plan';
export type StudioToolSpeed = 'instant' | 'fast' | 'medium' | 'slow';

export const STUDIO_TOOL_OWN_MEDIA = 'own_media';
export const STUDIO_TOOL_IMPORT = 'import_file';
export const STUDIO_TOOL_AI_IMAGE = 'ai_image';
export const STUDIO_TOOL_AUTO = 'auto';

export interface StudioGenerateTool {
  /** own_media | import_file | ai_image | veo:<model>:<mode> | <provider>:<model> */
  id: string;
  group: StudioToolGroup;
  label: string;
  description: string;
  provider?: string;
  model?: string;
  mode?: VeoMode;
  costKind: StudioToolCostKind;
  /** Price of one clip of `seconds` (null when free or billed elsewhere). */
  usd: number | null;
  /** The same price in AI credits (rounded up). */
  credits: number | null;
  /** Seconds the price is for (null for a still or own media). */
  seconds: number | null;
  speed: StudioToolSpeed;
  /** Longest clip it makes (null: any length, e.g. own media). */
  maxSeconds: number | null;
  aspects: StudioAspect[];
  /** Codes: product_photo, reference_images, first_frame, last_frame, veo_clip, gemini_key, api_key, connected_app, chrome_extension, file. */
  needs: string[];
  withAudio?: boolean;
  available: boolean;
  unavailableReason: string | null;
}

export interface StudioToolProviderInput {
  id: string;
  label: string;
  available: boolean;
  unavailableReason: string | null;
  picker?: StudioVideoPickerInfo;
  models: StudioVideoModel[];
  /** Built-in provider (veo, fal, replicate, runway, heygen, mock) vs one another module registered. */
  builtIn: boolean;
  /** Clips run on a key the org saved itself: the vendor bills the org, 0 Leadhood credits. */
  ownKey?: boolean;
  /** Per model: what it is good for (quality tiers), shown as the description. */
  modelLines?: Record<string, string>;
  /** Per model: why it cannot be used now (quality tiers: no working engine, plan). */
  modelReasons?: Record<string, string | null>;
}

export interface StudioToolsInput {
  aspect: StudioAspect;
  /** Wanted clip length (snapped per model). */
  seconds: number;
  settings: { aiVideo: boolean; aiImages: boolean; productMedia: boolean };
  providers: StudioToolProviderInput[];
  /** USD for one clip: (providerId, modelId, seconds, mode) → price. */
  priceOf: (
    providerId: string,
    modelId: string,
    seconds: number,
    mode?: VeoMode,
  ) => number;
  /** Credits for 1 USD today (0 while credits are off). */
  creditsPerUsd: number;
  imageUsd: number;
  /** The slot has a product photo (first frame / ingredients) / product video. */
  hasProductPhoto: boolean;
  hasProductMedia: boolean;
  /** A Veo clip of this video that can still be extended. */
  hasVeoClip: boolean;
  dryRun?: boolean;
  /**
   * White label (FR-07): AI clips are offered only as the quality tiers (provider `tier`); no
   * AI company is named in labels or descriptions. The customer API always sets it.
   */
  whiteLabel?: boolean;
}

/** The provider id of the quality tiers (tiers/studio-tiers.util.ts TIER_PROVIDER_ID). */
const TIER_PROVIDER = 'tier';

const round4 = (n: number) => Math.round(n * 10_000) / 10_000;
const ALL_ASPECTS: StudioAspect[] = ['9:16', '1:1', '16:9'];

/** The clip length a model makes for a wanted length (nearest accepted; ties go shorter). */
export function snapToolSeconds(
  model: StudioVideoModel,
  seconds: number,
): number {
  const wanted = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const options = (model.secondsOptions ?? []).filter((s) => s > 0);
  if (options.length) {
    return options.reduce(
      (best, s) => (Math.abs(s - wanted) < Math.abs(best - wanted) ? s : best),
      options[0],
    );
  }
  return Math.min(
    model.maxSeconds,
    Math.max(model.minSeconds, Math.round(wanted || model.minSeconds)),
  );
}

const veoSpeed = (modelId: string): StudioToolSpeed =>
  /lite|fast/i.test(modelId) ? 'fast' : 'slow';

const VEO_MODE_NEEDS: Record<VeoMode, string[]> = {
  text: ['gemini_key'],
  ingredients: ['gemini_key', 'reference_images'],
  frames: ['gemini_key', 'first_frame', 'last_frame'],
  extend: ['gemini_key', 'veo_clip'],
};

/** Every option of the picker for one slot (or for the project defaults). */
export function buildStudioTools(
  input: StudioToolsInput,
): StudioGenerateTool[] {
  const credits = (usd: number | null) =>
    usd === null || !(usd > 0) || !(input.creditsPerUsd > 0)
      ? usd === null
        ? null
        : 0
      : Math.ceil(usd * input.creditsPerUsd);
  const tools: StudioGenerateTool[] = [];

  tools.push({
    id: STUDIO_TOOL_OWN_MEDIA,
    group: 'own',
    label: 'Your own media',
    description:
      'The product’s own photos and videos, with a slow Ken Burns zoom on photos. Free.',
    costKind: 'free',
    usd: null,
    credits: null,
    seconds: null,
    speed: 'instant',
    maxSeconds: null,
    aspects: ALL_ASPECTS,
    needs: ['product_photo'],
    available: input.hasProductMedia,
    unavailableReason: input.hasProductMedia
      ? null
      : 'This product has no photo or video yet. Add one in Products.',
  });

  const videoOff = !input.settings.aiVideo
    ? 'AI clips are turned off in the Studio settings.'
    : null;

  for (const p of input.providers) {
    if (p.picker?.broll === false || (p.id === 'mock' && !input.dryRun))
      continue;
    // White label: the raw AI companies are engines behind the tiers, never offered by name.
    if (input.whiteLabel && p.id !== TIER_PROVIDER) continue;
    if (!input.whiteLabel && p.id === TIER_PROVIDER) continue;
    if (p.id === TIER_PROVIDER) {
      for (const model of p.models) {
        const seconds = snapToolSeconds(model, input.seconds);
        const usd = round4(input.priceOf(p.id, model.id, seconds));
        const reason =
          videoOff ||
          p.modelReasons?.[model.id] ||
          (!p.available ? p.unavailableReason : null);
        tools.push({
          id: `${p.id}:${model.id}`,
          group: 'ai_video',
          label: model.label,
          description: p.modelLines?.[model.id] ?? '',
          provider: p.id,
          model: model.id,
          costKind: 'credits',
          usd,
          credits: credits(usd),
          seconds,
          speed: 'medium',
          maxSeconds: model.maxSeconds,
          aspects: model.aspects,
          needs: [],
          available: !reason,
          unavailableReason: reason || null,
        });
      }
      continue;
    }
    for (const model of p.models) {
      const aspectOk = model.aspects.includes(input.aspect);
      if (p.id === 'veo') {
        for (const mode of veoModelModes(model.id)) {
          const seconds = veoModeSeconds(
            mode,
            snapToolSeconds(model, input.seconds),
          );
          const usd = round4(input.priceOf(p.id, model.id, seconds, mode));
          const reason =
            (!p.available ? p.unavailableReason : null) ||
            videoOff ||
            (!aspectOk
              ? `${model.label} does not make ${input.aspect} clips.`
              : null) ||
            (mode === 'ingredients' && !input.hasProductPhoto
              ? 'Needs at least one reference photo: add a product photo or pick photos.'
              : null) ||
            (mode === 'extend' && !input.hasVeoClip
              ? 'Make a Veo clip in this video first (it can be extended for about 2 days).'
              : null);
          tools.push({
            id: `veo:${model.id}:${mode}`,
            group: 'veo',
            label: `${model.label} · ${VEO_MODE_LABELS[mode]}`,
            description: VEO_MODE_HELP[mode],
            provider: p.id,
            model: model.id,
            mode,
            costKind: 'credits',
            usd,
            credits: credits(usd),
            seconds,
            speed: veoSpeed(model.id),
            maxSeconds:
              mode === 'extend' ? VEO_EXTEND_SECONDS : model.maxSeconds,
            aspects: model.aspects,
            needs: VEO_MODE_NEEDS[mode],
            withAudio: model.withAudio === true,
            available: !reason,
            unavailableReason: reason || null,
          });
        }
        continue;
      }
      const costKind: StudioToolCostKind = p.picker?.costKind ?? 'credits';
      const seconds = snapToolSeconds(model, input.seconds);
      const usd =
        costKind === 'credits'
          ? round4(input.priceOf(p.id, model.id, seconds))
          : null;
      // A tool billed by the person's own plan (Google Flow) spends no credits: it stays
      // available when paid AI clips are off, in every kind of video.
      const reason =
        (!p.available ? p.unavailableReason : null) ||
        (costKind === 'own_plan' ? null : videoOff) ||
        (!aspectOk
          ? `${model.label} does not make ${input.aspect} clips.`
          : null) ||
        (!model.textToVideo && !input.hasProductPhoto
          ? `${model.label} needs a product photo as the first frame.`
          : null);
      const external = !p.builtIn || costKind === 'own_plan';
      tools.push({
        id: `${p.id}:${model.id}`,
        group: external ? 'external' : 'ai_video',
        label:
          p.models.length > 1 || external
            ? `${p.label} · ${model.label}`
            : model.label,
        description:
          p.picker?.description ||
          `${model.label} on ${p.label}${model.textToVideo ? '' : ' (starts from the product photo)'}.`,
        provider: p.id,
        model: model.id,
        costKind,
        usd,
        // The org's own key: the vendor bills it directly, so no Leadhood credits.
        credits: costKind === 'credits' ? (p.ownKey ? 0 : credits(usd)) : null,
        seconds,
        speed: p.picker?.speed ?? 'medium',
        maxSeconds: model.maxSeconds,
        aspects: model.aspects,
        needs: [
          ...(p.picker?.needs ?? ['api_key']),
          ...(model.textToVideo ? [] : ['product_photo']),
        ],
        withAudio: model.withAudio === true,
        available: !reason,
        unavailableReason: reason || null,
      });
    }
  }

  const gemini = input.providers.find((p) => p.id === 'veo');
  const imageReason =
    (!input.settings.aiImages
      ? 'AI pictures are turned off in the Studio settings.'
      : null) ||
    (gemini && !gemini.available ? gemini.unavailableReason : null);
  const imageUsd = input.dryRun ? 0 : round4(input.imageUsd);
  tools.push({
    id: STUDIO_TOOL_AI_IMAGE,
    group: 'ai_image',
    label: input.whiteLabel ? 'AI picture' : 'AI picture (Nano Banana)',
    description: input.whiteLabel
      ? 'A still picture made by AI from the product photo, shown with a slow zoom. Also good for example shots and thumbnails.'
      : 'A still picture made by Gemini (Nano Banana) from the product photo, shown with a slow zoom. Also good for example shots and thumbnails.',
    costKind: 'credits',
    usd: imageUsd,
    credits: credits(imageUsd),
    seconds: null,
    speed: 'fast',
    maxSeconds: null,
    aspects: ALL_ASPECTS,
    needs: ['gemini_key'],
    available: !imageReason,
    unavailableReason: imageReason || null,
  });

  tools.push({
    id: STUDIO_TOOL_IMPORT,
    group: 'import',
    label: 'Import a video file',
    description:
      'Upload a clip you already have (from your phone, an editor or another AI tool). Free.',
    costKind: 'free',
    usd: null,
    credits: null,
    seconds: null,
    speed: 'instant',
    maxSeconds: null,
    aspects: ALL_ASPECTS,
    needs: ['file'],
    available: true,
    unavailableReason: null,
  });
  return tools;
}

export interface ParsedStudioTool {
  kind: 'own_media' | 'import_file' | 'ai_image' | 'ai_video';
  provider?: string;
  model?: string;
  mode?: VeoMode;
}

/** Tool id → what it means. Null for an id that is not well formed. */
export function parseStudioToolId(id: unknown): ParsedStudioTool | null {
  const v = typeof id === 'string' ? id.trim() : '';
  if (v === STUDIO_TOOL_OWN_MEDIA) return { kind: 'own_media' };
  if (v === STUDIO_TOOL_IMPORT) return { kind: 'import_file' };
  if (v === STUDIO_TOOL_AI_IMAGE) return { kind: 'ai_image' };
  if (!/^[a-z][a-z0-9_-]{1,30}:[A-Za-z0-9._:/-]{1,160}$/.test(v)) return null;
  const at = v.indexOf(':');
  const provider = v.slice(0, at);
  let model = v.slice(at + 1);
  if (provider === 'veo') {
    const last = model.lastIndexOf(':');
    const mode = last > 0 ? model.slice(last + 1) : 'text';
    if (last > 0) model = model.slice(0, last);
    if (!isVeoMode(mode)) return null;
    return { kind: 'ai_video', provider, model, mode };
  }
  return { kind: 'ai_video', provider, model };
}

export interface StudioToolSuggestion {
  slotId: string;
  toolId: string;
  reason: string;
}

/**
 * The tool the AI suggests for one slot: the saved default when it can run here, own media for a
 * product slot, else the cheapest available AI tool that fits. A tool billed by the person's own
 * plan (e.g. their Chrome) is never suggested on its own: the person picks it.
 */
export function suggestStudioTool(
  tools: StudioGenerateTool[],
  slot: { id: string; kind: string },
  defaultTool: string,
): StudioToolSuggestion {
  const byId = new Map(tools.map((t) => [t.id, t]));
  const saved =
    defaultTool && defaultTool !== STUDIO_TOOL_AUTO
      ? byId.get(defaultTool)
      : undefined;
  if (saved?.available) {
    return { slotId: slot.id, toolId: saved.id, reason: 'Your default tool.' };
  }
  const own = byId.get(STUDIO_TOOL_OWN_MEDIA);
  const wantsAi = slot.kind === 'ai_video' || slot.kind === 'ai_image';
  if (!wantsAi && own?.available) {
    return {
      slotId: slot.id,
      toolId: own.id,
      reason: 'The product’s own media is free and shows the real stone.',
    };
  }
  if (slot.kind === 'ai_image') {
    const img = byId.get(STUDIO_TOOL_AI_IMAGE);
    if (img?.available)
      return {
        slotId: slot.id,
        toolId: img.id,
        reason: 'A still AI picture is enough here.',
      };
  }
  const ai = tools
    .filter(
      (t) =>
        t.available &&
        (t.group === 'veo' || t.group === 'ai_video') &&
        t.costKind === 'credits' &&
        t.mode !== 'extend' &&
        t.mode !== 'frames',
    )
    .sort((a, b) => (a.usd ?? 0) - (b.usd ?? 0))[0];
  if (wantsAi && ai) {
    return {
      slotId: slot.id,
      toolId: ai.id,
      reason: 'The cheapest AI tool that can make this clip.',
    };
  }
  if (own?.available) {
    return {
      slotId: slot.id,
      toolId: own.id,
      reason: 'No AI tool can make this clip now; the product media is free.',
    };
  }
  // No clip tool and no product media: the AI edit fills the scene with an AI picture (slow
  // zoom), so the storyboard shows that instead of "Import a video file".
  const picture = byId.get(STUDIO_TOOL_AI_IMAGE);
  if (picture?.available) {
    return {
      slotId: slot.id,
      toolId: picture.id,
      reason: 'No AI clip tool is on; an AI picture with a slow zoom fills this scene.',
    };
  }
  return {
    slotId: slot.id,
    toolId: STUDIO_TOOL_IMPORT,
    reason: 'Upload a clip for this slot.',
  };
}
