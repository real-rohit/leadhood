import { z } from 'zod';
import {
  backgroundMediaKeys,
  type BgRenderInput,
} from '../background/studio-background.util.js';

/**
 * Timeline v1 — the shared contract between the Video Studio editor / AI auto-cut and the
 * render engine. All times are milliseconds. Media keys are storage (R2) object keys.
 *
 * Keep this file in sync with the core Video Studio module: a change here is a contract change.
 *
 * Additive revision "pro editor" (2026-11): per-cut transitions (`aroll[].transitionIn`,
 * `transitions.default`), picture effects (`effects` on clips, B-roll and the whole video),
 * speed, keyframed zoom, PiP boxes, sticker / shape overlays and `audio.enhance`. All optional:
 * a timeline without them renders exactly as before, so `version` stays 1.
 */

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
export const TRANSITIONS = ['cut', 'fade', 'slide', 'zoom'] as const;
export const OVERLAY_KINDS = [
  'logo',
  'lower_third',
  'cta',
  'text',
  'sticker',
  'shape',
] as const;

/**
 * Transitions between two back-to-back A-roll clips (the cut), rendered with ffmpeg xfade.
 * `cut` = a hard cut (also forces a hard cut where the timeline default is something else).
 */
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
/** Shortest / longest cut transition. */
export const CUT_TRANSITION_MIN_MS = 100;
export const CUT_TRANSITION_MAX_MS = 2000;
export const CUT_TRANSITION_DEFAULT_MS = 400;

/** Voice enhancement presets (Audio tab). `custom` = only the switches below. */
export const VOICE_PRESETS = [
  'off',
  'clear',
  'warm',
  'podcast',
  'radio',
  'custom',
] as const;

export const SHAPE_KINDS = [
  'rect',
  'rounded',
  'circle',
  'line',
  'arrow',
] as const;
export const STICKER_ANIMATIONS = [
  'none',
  'pop',
  'fade',
  'bounce',
  'spin',
] as const;

/** Longest timeline we render (10 minutes) — the server is small. */
export const MAX_TIMELINE_MS = 10 * 60 * 1000;

const ms = z.number().int().min(0).max(MAX_TIMELINE_MS);
const durMs = z.number().int().min(1).max(MAX_TIMELINE_MS);
/** A storage object key — never an absolute path, a `..` hop or a URL. */
export function isSafeStorageKey(k: unknown): k is string {
  return (
    typeof k === 'string' &&
    k.length > 0 &&
    k.length <= 1024 &&
    !k.startsWith('/') &&
    !k.split('/').includes('..') &&
    !/^[a-z][a-z0-9+.-]*:/i.test(k) &&
    !k.includes('\0')
  );
}

/**
 * Picture effects (A-roll clip, B-roll item or the whole video). Every value is optional; 0 /
 * absent = untouched. Adjustments are -1..1, strengths 0..1.
 */
export const effectsSchema = z.object({
  brightness: z.number().min(-1).max(1).optional(),
  contrast: z.number().min(-1).max(1).optional(),
  saturation: z.number().min(-1).max(1).optional(),
  /** Warm (+) / cool (-) white balance. */
  temperature: z.number().min(-1).max(1).optional(),
  /** Faded film look: lifted blacks, softer whites. */
  fade: z.number().min(0).max(1).optional(),
  blur: z.number().min(0).max(1).optional(),
  sharpen: z.number().min(0).max(1).optional(),
  vignette: z.number().min(0).max(1).optional(),
  grain: z.number().min(0).max(1).optional(),
  /** Black and white. */
  mono: z.boolean().optional(),
  /** A colour look just for this clip (same presets as the whole-video look). */
  look: z.string().max(40).optional(),
});

export const cutTransitionSchema = z.object({
  type: z.enum(CUT_TRANSITIONS),
  durMs: z
    .number()
    .int()
    .min(CUT_TRANSITION_MIN_MS)
    .max(CUT_TRANSITION_MAX_MS)
    .optional(),
});

/** A punch-in / zoom keyframe, `tMs` from the clip's start on the output timeline. */
export const zoomKeyframeSchema = z.object({
  tMs: z.number().int().min(0).max(MAX_TIMELINE_MS),
  /** 1 = the normal frame, 2 = twice as close. */
  scale: z.number().min(1).max(3),
  /** Point to zoom on (shares of the frame); default the middle. */
  x: z.number().min(0).max(1).optional(),
  y: z.number().min(0).max(1).optional(),
});

/** Voice clean-up for the talking track (recorded takes and AI voice). */
export const voiceEnhanceSchema = z.object({
  preset: z.enum(VOICE_PRESETS),
  /** Lifts a quiet / uneven recording to an even speaking level before the loudness target. */
  level: z.boolean().optional(),
  /** Extra background-noise removal strength 0..1 (on top of `audio.denoise`). */
  denoise: z.number().min(0).max(1).optional(),
  /** Softens harsh "s" sounds. */
  deess: z.boolean().optional(),
  /** Tone: -1 brighter / thinner … +1 warmer / fuller. */
  warmth: z.number().min(-1).max(1).optional(),
  /** Presence boost (2–5 kHz) for a clearer voice, 0..1. */
  clarity: z.number().min(0).max(1).optional(),
  /** Evens out loud and soft words, 0..1. */
  compress: z.number().min(0).max(1).optional(),
  /** Pitch shift in semitones (-4..4), 0 = unchanged. */
  pitch: z.number().min(-4).max(4).optional(),
});

const storageKey = z
  .string()
  .refine(
    isSafeStorageKey,
    'Media key must be a storage key, not a path or URL',
  );

/**
 * Face box inside the take frame. Prefer normalized 0–1 values (x, y = top-left corner);
 * values above 1 are read as pixels of the (rotated) take frame.
 */
export const faceBoxSchema = z.object({
  x: z.number().min(0),
  y: z.number().min(0),
  w: z.number().positive(),
  h: z.number().positive(),
});

export const arollClipSchema = z
  .object({
    id: z.string().min(1),
    takeKey: storageKey,
    srcInMs: ms,
    srcOutMs: ms,
    atMs: ms,
    faceBox: faceBoxSchema.optional(),
    /** Play speed (0.25 slow motion … 4 fast); the clip lasts (srcOut - srcIn) / speed. */
    speed: z.number().min(0.25).max(4).optional(),
    /** The transition from the clip before into this one; absent = the timeline default. */
    transitionIn: cutTransitionSchema.optional(),
    effects: effectsSchema.optional(),
    /** Keyframed zoom (punch-ins, slow push-in); one keyframe = a steady zoom. */
    zoom: z.array(zoomKeyframeSchema).max(24).optional(),
  })
  .refine((c) => c.srcOutMs > c.srcInMs, {
    message: 'srcOutMs must be after srcInMs',
    path: ['srcOutMs'],
  });

export const brollItemSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(BROLL_KINDS),
  mediaKey: storageKey,
  atMs: ms,
  durMs,
  layout: z.enum(BROLL_LAYOUTS),
  motion: z.enum(BROLL_MOTIONS).optional(),
  transition: z.enum(TRANSITIONS),
  prompt: z.string().optional(),
  /** Volume 0..1 of the clip's own sound (Veo native audio); absent = muted. */
  audio: z.number().min(0).max(1).optional(),
  /**
   * The part of the picture / clip to show large, shares 0..1 of its size: it is shown whole
   * (fitted, not cut) over a blurred copy of the full frame. Absent = the whole frame, cropped
   * to fill.
   */
  focus: z
    .object({
      x: z.number().min(0).max(1),
      y: z.number().min(0).max(1),
      w: z.number().gt(0).max(1),
      h: z.number().gt(0).max(1),
    })
    .optional(),
  /** A cursor glides to this point (shares of the whole picture) and clicks. Needs focus. */
  pointer: z
    .object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) })
    .optional(),
  /** Play speed of a video clip (0.25 … 4). */
  speed: z.number().min(0.25).max(4).optional(),
  effects: effectsSchema.optional(),
  /** Picture-in-picture box (shares of the frame, x/y = top-left); `layout: 'pip'` only. */
  pip: z
    .object({
      x: z.number().min(0).max(1),
      y: z.number().min(0).max(1),
      w: z.number().min(0.1).max(1),
    })
    .optional(),
});

export const captionWordSchema = z
  .object({
    text: z.string(),
    startMs: ms,
    endMs: ms,
  })
  .refine((w) => w.endMs >= w.startMs, {
    message: 'endMs must not be before startMs',
    path: ['endMs'],
  });

export const overlaySchema = z.object({
  kind: z.enum(OVERLAY_KINDS),
  atMs: ms,
  durMs,
  props: z.record(z.string(), z.unknown()),
});

export const timelineV1Schema = z
  .object({
    version: z.literal(1),
    aspect: z.enum(ASPECTS),
    fps: z.literal(30),
    look: z.object({
      preset: z.string(),
      intensity: z.number().min(0).max(1),
    }),
    /** Whole-video picture effects, on top of the look. */
    effects: effectsSchema.optional(),
    /** Default transition for every A-roll cut (a clip's own `transitionIn` wins). */
    transitions: z
      .object({ default: cutTransitionSchema.optional() })
      .optional(),
    audio: z.object({
      denoise: z.boolean(),
      targetLufs: z.number().min(-40).max(-5),
      enhance: voiceEnhanceSchema.optional(),
      music: z
        .object({
          trackKey: storageKey,
          volume: z.number().min(0).max(1),
          duck: z.boolean(),
        })
        .optional(),
    }),
    aroll: z.array(arollClipSchema),
    broll: z.array(brollItemSchema),
    captions: z
      .object({
        styleId: z.string(),
        words: z.array(captionWordSchema),
      })
      .optional(),
    overlays: z.array(overlaySchema),
    /**
     * New background behind the speaker (studio-background.util BgRenderInput: removal chroma /
     * portrait / soft, fill, mattes, polish). Checked by the studio before it gets here.
     */
    background: z.record(z.string(), z.unknown()).optional(),
  })
  .refine((t) => t.aroll.length > 0 || t.broll.length > 0, {
    message: 'Timeline needs at least one A-roll clip or B-roll item',
    path: ['aroll'],
  });

export type Aspect = (typeof ASPECTS)[number];
export type BrollKind = (typeof BROLL_KINDS)[number];
export type BrollLayout = (typeof BROLL_LAYOUTS)[number];
export type BrollMotion = (typeof BROLL_MOTIONS)[number];
export type Transition = (typeof TRANSITIONS)[number];
export type OverlayKind = (typeof OVERLAY_KINDS)[number];
export type FaceBox = z.infer<typeof faceBoxSchema>;
export type ArollClip = z.infer<typeof arollClipSchema>;
export type BrollItem = z.infer<typeof brollItemSchema>;
export type CaptionWord = z.infer<typeof captionWordSchema>;
export type TimelineOverlay = z.infer<typeof overlaySchema>;
export type TimelineV1 = z.infer<typeof timelineV1Schema>;
export type Effects = z.infer<typeof effectsSchema>;
export type CutTransition = z.infer<typeof cutTransitionSchema>;
export type CutTransitionType = (typeof CUT_TRANSITIONS)[number];
export type ZoomKeyframe = z.infer<typeof zoomKeyframeSchema>;
export type VoiceEnhance = z.infer<typeof voiceEnhanceSchema>;
export type VoicePreset = (typeof VOICE_PRESETS)[number];

/** Output length of an A-roll clip (its speed applied). */
export function arollOutMs(c: {
  srcInMs: number;
  srcOutMs: number;
  speed?: number;
}): number {
  return Math.max(1, Math.round((c.srcOutMs - c.srcInMs) / (c.speed || 1)));
}

/** Parse + validate unknown input; throws a readable English error. */
export function parseTimeline(input: unknown): TimelineV1 {
  const result = timelineV1Schema.safeParse(input);
  if (result.success) return result.data;
  const issues = result.error.issues
    .slice(0, 5)
    .map((i) => `${i.path.join('.') || 'timeline'}: ${i.message}`)
    .join('; ');
  throw new Error(`Invalid timeline: ${issues}`);
}

/** Every storage key the timeline needs (takes, B-roll, music, logo / sticker images), de-duplicated. */
export function timelineMediaKeys(t: TimelineV1): string[] {
  const keys = new Set<string>();
  for (const c of t.aroll) keys.add(c.takeKey);
  for (const b of t.broll) keys.add(b.mediaKey);
  if (t.audio.music) keys.add(t.audio.music.trackKey);
  for (const o of t.overlays) {
    const key =
      o.kind === 'logo' || o.kind === 'sticker' ? o.props.mediaKey : undefined;
    if (isSafeStorageKey(key)) keys.add(key);
  }
  for (const k of backgroundMediaKeys(t.background as BgRenderInput | undefined))
    if (isSafeStorageKey(k)) keys.add(k);
  return [...keys];
}
