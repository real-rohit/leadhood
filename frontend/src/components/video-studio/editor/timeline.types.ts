/**
 * Timeline v1: the JSON the Video Studio editor edits and the renderer reads.
 * Shared contract with the backend (same shape on both sides). Keep it additive:
 * a breaking change needs `version: 2`.
 *
 * Times are integer milliseconds on the output timeline unless named `src*`
 * (milliseconds inside the recorded take). Boxes are fractions 0–1 of the frame.
 *
 * Pure TS + zod (no React, no `@/` imports) so tests and the backend can import it.
 */
import { z } from 'zod';

export const ASPECTS = ['9:16', '1:1', '16:9'] as const;
export const BROLL_KINDS = [
  'product_photo',
  'product_video',
  'ai_video',
  'ai_image',
  'stock',
] as const;
export const BROLL_LAYOUTS = ['full', 'pip'] as const;
export const BROLL_MOTIONS = [
  'kenburns_in',
  'kenburns_out',
  'pan_left',
  'pan_right',
  'none',
] as const;
export const BROLL_TRANSITIONS = ['cut', 'fade', 'slide', 'zoom'] as const;
export const OVERLAY_KINDS = [
  'logo',
  'lower_third',
  'cta',
  'text',
  'sticker',
  'shape',
] as const;

/** Transitions at an A-roll cut (rendered with ffmpeg xfade). `cut` = hard cut. */
export const CUT_TRANSITIONS = [
  'cut',
  'crossfade',
  'dissolve',
  'dip_black',
  'dip_white',
  'slide_left',
  'slide_right',
  'slide_up',
  'slide_down',
  'wipe_left',
  'wipe_right',
  'wipe_up',
  'wipe_down',
  'circle',
  'zoom',
  'whip',
  'blur',
  'pixelize',
  'radial',
] as const;
export const CUT_TRANSITION_DEFAULT_MS = 400;
export const VOICE_PRESETS = ['off', 'clear', 'warm', 'podcast', 'radio', 'custom'] as const;
export const SHAPE_KINDS = ['rect', 'rounded', 'circle', 'line', 'arrow'] as const;
export const STICKER_ANIMATIONS = ['none', 'pop', 'fade', 'bounce', 'spin'] as const;

const ms = z.number().int().min(0);
const unit = z.number().min(0).max(1);

export const FaceBoxSchema = z.object({ x: unit, y: unit, w: unit, h: unit });

const adj = z.number().min(-1).max(1);
/** Picture effects (clip, B-roll or whole video); absent / 0 = untouched. */
export const EffectsSchema = z.object({
  brightness: adj.optional(),
  contrast: adj.optional(),
  saturation: adj.optional(),
  temperature: adj.optional(),
  fade: unit.optional(),
  blur: unit.optional(),
  sharpen: unit.optional(),
  vignette: unit.optional(),
  grain: unit.optional(),
  mono: z.boolean().optional(),
  look: z.string().max(40).optional(),
});
export const CutTransitionSchema = z.object({
  type: z.enum(CUT_TRANSITIONS),
  durMs: z.number().int().min(100).max(2000).optional(),
});
export const ZoomKeyframeSchema = z.object({
  tMs: ms,
  scale: z.number().min(1).max(3),
  x: unit.optional(),
  y: unit.optional(),
});
export const VoiceEnhanceSchema = z.object({
  preset: z.enum(VOICE_PRESETS),
  level: z.boolean().optional(),
  denoise: unit.optional(),
  deess: z.boolean().optional(),
  warmth: adj.optional(),
  clarity: unit.optional(),
  compress: unit.optional(),
  pitch: z.number().min(-4).max(4).optional(),
});

export const ArollClipSchema = z
  .object({
    id: z.string().min(1),
    takeKey: z.string().min(1),
    srcInMs: ms,
    srcOutMs: ms,
    atMs: ms,
    faceBox: FaceBoxSchema.optional(),
    speed: z.number().min(0.25).max(4).optional(),
    transitionIn: CutTransitionSchema.optional(),
    effects: EffectsSchema.optional(),
    zoom: z.array(ZoomKeyframeSchema).max(24).optional(),
  })
  .refine((c) => c.srcOutMs > c.srcInMs, {
    message: 'srcOutMs must be after srcInMs',
  });

export const BrollClipSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(BROLL_KINDS),
  mediaKey: z.string(),
  atMs: ms,
  durMs: ms.min(1),
  layout: z.enum(BROLL_LAYOUTS),
  motion: z.enum(BROLL_MOTIONS).optional(),
  transition: z.enum(BROLL_TRANSITIONS),
  prompt: z.string().optional(),
  speed: z.number().min(0.25).max(4).optional(),
  effects: EffectsSchema.optional(),
  pip: z.object({ x: unit, y: unit, w: z.number().min(0.1).max(1) }).optional(),
});

export const CaptionWordSchema = z.object({
  text: z.string(),
  startMs: ms,
  endMs: ms,
});

export const CaptionsSchema = z.object({
  styleId: z.string().min(1),
  words: z.array(CaptionWordSchema),
});

export const OverlaySchema = z.object({
  kind: z.enum(OVERLAY_KINDS),
  atMs: ms,
  durMs: ms.min(1),
  props: z.record(z.string(), z.unknown()),
});

export const MusicSchema = z.object({
  trackKey: z.string().min(1),
  volume: unit,
  duck: z.boolean(),
});

export const TimelineSchema = z.object({
  version: z.literal(1),
  aspect: z.enum(ASPECTS),
  fps: z.literal(30),
  look: z.object({ preset: z.string().min(1), intensity: unit }),
  effects: EffectsSchema.optional(),
  transitions: z.object({ default: CutTransitionSchema.optional() }).optional(),
  audio: z.object({
    denoise: z.boolean(),
    targetLufs: z.number().min(-40).max(0),
    enhance: VoiceEnhanceSchema.optional(),
    music: MusicSchema.optional(),
  }),
  aroll: z.array(ArollClipSchema),
  broll: z.array(BrollClipSchema),
  captions: CaptionsSchema.optional(),
  overlays: z.array(OverlaySchema),
});

export type Aspect = (typeof ASPECTS)[number];
export type BrollKind = (typeof BROLL_KINDS)[number];
export type BrollLayout = (typeof BROLL_LAYOUTS)[number];
export type BrollMotion = (typeof BROLL_MOTIONS)[number];
export type BrollTransition = (typeof BROLL_TRANSITIONS)[number];
export type OverlayKind = (typeof OVERLAY_KINDS)[number];
export type FaceBox = z.infer<typeof FaceBoxSchema>;
export type ArollClip = z.infer<typeof ArollClipSchema>;
export type BrollClip = z.infer<typeof BrollClipSchema>;
export type CaptionWord = z.infer<typeof CaptionWordSchema>;
export type Captions = z.infer<typeof CaptionsSchema>;
export type Overlay = z.infer<typeof OverlaySchema>;
export type Music = z.infer<typeof MusicSchema>;
export type Timeline = z.infer<typeof TimelineSchema>;
export type Effects = z.infer<typeof EffectsSchema>;
export type CutTransition = z.infer<typeof CutTransitionSchema>;
export type CutTransitionType = (typeof CUT_TRANSITIONS)[number];
export type ZoomKeyframe = z.infer<typeof ZoomKeyframeSchema>;
export type VoiceEnhance = z.infer<typeof VoiceEnhanceSchema>;
export type VoicePreset = (typeof VOICE_PRESETS)[number];

/** Parse untrusted JSON into a Timeline (throws a ZodError with the path on bad input). */
export function parseTimeline(input: unknown): Timeline {
  return TimelineSchema.parse(input);
}

/** Built-in look presets. The backend may accept more; unknown ids still show and play as "natural". */
export const LOOK_PRESETS = [
  'natural',
  'warm',
  'cool',
  'vivid',
  'cinematic',
  'mono',
] as const;
/** Built-in caption styles. */
export const CAPTION_STYLES = [
  'bold_pop',
  'clean',
  'karaoke',
  'boxed',
] as const;
/** Loudness targets offered in the Audio panel (LUFS). -14 is what Instagram / YouTube / TikTok normalise to. */
export const LOUDNESS_TARGETS = [-14, -16, -12] as const;

/** Good defaults for a new, empty timeline. */
export function emptyTimeline(aspect: Aspect = '9:16'): Timeline {
  return {
    version: 1,
    aspect,
    fps: 30,
    look: { preset: 'natural', intensity: 0.6 },
    audio: { denoise: true, targetLufs: -14 },
    aroll: [],
    broll: [],
    captions: { styleId: 'bold_pop', words: [] },
    overlays: [],
  };
}

/** Play speed of a clip (1 when unset). */
export const clipSpeed = (c: { speed?: number }) =>
  typeof c.speed === 'number' && c.speed > 0 ? c.speed : 1;
/** Length of an A-roll clip on the output timeline (its speed applied). */
export const arollDurMs = (c: Pick<ArollClip, 'srcInMs' | 'srcOutMs'> & { speed?: number }) =>
  Math.max(1, Math.round((c.srcOutMs - c.srcInMs) / clipSpeed(c)));
export const arollEndMs = (c: ArollClip) => c.atMs + arollDurMs(c);

/** Length of the whole video: the last moment anything is on screen. */
export function timelineDurationMs(t: Timeline): number {
  let end = 0;
  for (const c of t.aroll) end = Math.max(end, arollEndMs(c));
  for (const c of t.broll) end = Math.max(end, c.atMs + c.durMs);
  for (const o of t.overlays) end = Math.max(end, o.atMs + o.durMs);
  for (const w of t.captions?.words ?? []) end = Math.max(end, w.endMs);
  return end;
}
