/**
 * Veo 3.1 creative modes (Gemini API): what each mode needs, which models can run it, and the
 * request body it sends. Pure: no network, no DB.
 *
 * Written from the Gemini API Veo docs (ai.google.dev/gemini-api/docs/video). VERIFY with one real
 * call per mode (owner OK + stated cost first) before relying on it:
 * - Ingredients (reference images): up to 3 "asset" images, Veo 3.1 Fast / Quality only (not Lite).
 * - Frames: a first frame (`image`) and a last frame (`lastFrame`), interpolated.
 * - Extend: continues a clip Veo made (its Gemini file uri, kept about 2 days) by about 7 s;
 *   the result is 720p and keeps the source clip's shape.
 * - Ingredients, frames and extend run as 8 s clips (extend adds 7 s).
 */

import type { StudioAspect } from '../studio.types.js';

export const VEO_MODES = ['text', 'ingredients', 'frames', 'extend'] as const;
export type VeoMode = (typeof VEO_MODES)[number];

export const isVeoMode = (v: unknown): v is VeoMode =>
  typeof v === 'string' && (VEO_MODES as readonly string[]).includes(v);

export const VEO_MAX_REFERENCE_IMAGES = 3;
/** Clip length of ingredients / frames clips (Veo requires 8 s for these). */
export const VEO_FIXED_MODE_SECONDS = 8;
/** Seconds one extend adds. */
export const VEO_EXTEND_SECONDS = 7;
/** A Veo clip's file stays on Google about 2 days: after that it cannot be extended. */
export const VEO_EXTEND_MAX_AGE_MS = 46 * 60 * 60 * 1000;

export const VEO_MODE_LABELS: Record<VeoMode, string> = {
  text: 'Text to video',
  ingredients: 'Ingredients to video',
  frames: 'Frames to video',
  extend: 'Extend a Veo clip',
};

export const VEO_MODE_HELP: Record<VeoMode, string> = {
  text: 'Veo makes the clip from the words only (the product photo is used as the first frame when there is one).',
  ingredients:
    'Up to 3 reference photos (by default the product’s own photos) so the real stone shows in the clip.',
  frames:
    'A first and a last picture, and Veo films the change between them (for example an empty room, then the finished floor).',
  extend: 'Continues a clip Veo made for this video by about 7 seconds.',
};

/** Which Veo 3.1 model runs which mode. Lite has no reference images, last frame or extend. */
export const VEO_MODEL_MODES: Record<string, VeoMode[]> = {
  'veo-3.1-lite-generate-preview': ['text'],
  'veo-3.1-fast-generate-preview': ['text', 'ingredients', 'frames', 'extend'],
  'veo-3.1-generate-preview': ['text', 'ingredients', 'frames', 'extend'],
};

export const veoModelModes = (model: string | null | undefined): VeoMode[] =>
  VEO_MODEL_MODES[String(model || '')] ?? ['text'];

export interface VeoModeInputs {
  mode: VeoMode;
  aspect: StudioAspect;
  /** Reference photos (ingredients), first frame (text / frames). */
  referenceCount?: number;
  hasFirstFrame?: boolean;
  hasLastFrame?: boolean;
  /** Gemini file uri of the Veo clip to continue (extend). */
  extendVideoUri?: string | null;
}

/** Why this model cannot run this mode with these inputs, or null when it can. */
export function veoModeMismatch(
  model: string,
  input: VeoModeInputs,
): string | null {
  const modes = veoModelModes(model);
  if (!modes.includes(input.mode)) {
    return `${VEO_MODE_LABELS[input.mode]} does not work with this Veo model. Pick Veo 3.1 Fast or Quality.`;
  }
  if (input.aspect === '1:1') return 'Veo makes 9:16 or 16:9 clips only.';
  if (input.mode === 'ingredients') {
    const n = input.referenceCount ?? 0;
    if (n < 1)
      return 'Ingredients to video needs at least one reference photo.';
    if (n > VEO_MAX_REFERENCE_IMAGES)
      return `Ingredients to video takes up to ${VEO_MAX_REFERENCE_IMAGES} reference photos.`;
  }
  if (input.mode === 'frames') {
    if (!input.hasFirstFrame) return 'Frames to video needs a first frame.';
    if (!input.hasLastFrame) return 'Frames to video needs a last frame.';
  }
  if (input.mode === 'extend' && !input.extendVideoUri) {
    return 'Extend needs a Veo clip of this video made in the last 2 days.';
  }
  return null;
}

/** Seconds Veo makes (and bills) for this mode. Text: the snapped wanted length. */
export function veoModeSeconds(mode: VeoMode, snappedSeconds: number): number {
  if (mode === 'extend') return VEO_EXTEND_SECONDS;
  if (mode === 'ingredients' || mode === 'frames')
    return VEO_FIXED_MODE_SECONDS;
  return snappedSeconds;
}

export interface VeoInlineImage {
  data: string; // base64
  mimeType: string;
}

/**
 * The predictLongRunning body for one clip. Image fields use the same
 * { bytesBase64Encoded, mimeType } shape the first-frame call already uses in production.
 */
export function buildVeoRequestBody(input: {
  mode: VeoMode;
  prompt: string;
  aspect: StudioAspect;
  seconds: number;
  firstFrame?: VeoInlineImage | null;
  lastFrame?: VeoInlineImage | null;
  referenceImages?: VeoInlineImage[];
  extendVideoUri?: string | null;
}): {
  instances: Record<string, unknown>[];
  parameters: Record<string, unknown>;
} {
  const img = (i: VeoInlineImage) => ({
    bytesBase64Encoded: i.data,
    mimeType: i.mimeType,
  });
  const instance: Record<string, unknown> = { prompt: input.prompt };
  const parameters: Record<string, unknown> = {};
  switch (input.mode) {
    case 'extend':
      instance.video = { uri: input.extendVideoUri };
      // The result keeps the source clip's shape; extension is 720p.
      parameters.resolution = '720p';
      break;
    case 'ingredients':
      instance.referenceImages = (input.referenceImages ?? [])
        .slice(0, VEO_MAX_REFERENCE_IMAGES)
        .map((i) => ({ image: img(i), referenceType: 'asset' }));
      parameters.aspectRatio = input.aspect;
      parameters.durationSeconds = VEO_FIXED_MODE_SECONDS;
      break;
    case 'frames':
      if (input.firstFrame) instance.image = img(input.firstFrame);
      if (input.lastFrame) instance.lastFrame = img(input.lastFrame);
      parameters.aspectRatio = input.aspect;
      parameters.durationSeconds = VEO_FIXED_MODE_SECONDS;
      break;
    default:
      if (input.firstFrame) instance.image = img(input.firstFrame);
      parameters.aspectRatio = input.aspect;
      parameters.durationSeconds = input.seconds;
  }
  return { instances: [instance], parameters };
}

/** A Gemini file uri we are willing to send back to Veo for extend. */
export const isVeoVideoUri = (v: unknown): v is string =>
  typeof v === 'string' &&
  v.length <= 500 &&
  /^https:\/\/generativelanguage\.googleapis\.com\/[\w./:?=&%-]+$/.test(v);
