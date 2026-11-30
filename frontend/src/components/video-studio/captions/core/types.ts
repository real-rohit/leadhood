/**
 * Caption + motion layer types. Timeline v1 is shared by every Video Studio piece (recorder,
 * editor, render engine); this layer reads `captions` and `overlays` from it and adds two
 * optional, backward-compatible fields: `captions.keywords` and `captions.options`.
 *
 * Everything in core/ is framework-free: no React, no DOM types at import time, no package
 * imports except design tokens, so the SAME code runs in the browser editor preview and inside
 * the headless HyperFrames/Chromium render page (bundled by scripts/video-studio/build-captions-runtime.mjs).
 */

export type Aspect = '9:16' | '1:1' | '16:9' | '4:5';

/** One spoken word, in ms from the start of the video. */
export interface TimelineWord {
  text: string;
  startMs: number;
  endMs: number;
}

/** Animation families: one hand-tuned preset each (presets.ts). */
export type BasePresetId =
  | 'pop'
  | 'karaoke'
  | 'bounce'
  | 'typewriter'
  | 'slide_lines'
  | 'emoji_emphasis'
  | 'hormozi'
  | 'minimal'
  | 'neon_glow'
  | 'kinetic_slam'
  | 'drop'
  | 'flip'
  | 'zoom_blur'
  | 'spin'
  | 'stretch'
  | 'glitch'
  | 'swing'
  | 'wave'
  | 'blur_reveal'
  | 'underline'
  | 'outline_pop'
  | 'boxed_bold';

/** Colour / font looks a family can wear (styles.ts). `classic` is the family's own look. */
export type LookId =
  | 'classic'
  | 'sunset'
  | 'electric'
  | 'lime'
  | 'candy'
  | 'gold'
  | 'mint'
  | 'coral'
  | 'mono'
  | 'paper';

/**
 * A caption style id: a family (`pop`) or a family in a look (`pop__sunset`). Old ids and
 * unknown ids resolve to a real style through presetIdFor().
 */
export type PresetId = string;

export type CaptionPosition = 'bottom' | 'middle' | 'top';

/** Colours by role. Values are CSS colours (hex); defaults come from design/tokens.json. */
export interface CaptionPalette {
  /** Normal word fill. */
  text: string;
  /** Active / spoken word (karaoke, pop). */
  active: string;
  /** Emphasis keywords: product names, prices, numbers. */
  emphasis: string;
  /** Outline + shadow ink. */
  stroke: string;
  /** Pill / box behind words (minimal, karaoke pill). */
  box: string;
  /** Brand primary (lower thirds, CTA card). */
  primary: string;
  /** Brand accent (CTA button, logo ring). */
  accent: string;
}

/** Per-video knobs; every field optional so `captions.options` can stay `{}`. */
export interface CaptionOptions {
  /** Font id from FONTS (core/fonts.ts). */
  font?: FontId;
  /** Font size multiplier, 0.6–1.6 (1 = preset size). */
  size?: number;
  position?: CaptionPosition;
  /** Animation speed multiplier, 0.5–2 (2 = twice as fast entrances). */
  speed?: number;
  /** Outline width multiplier, 0–2 (0 = no outline). */
  stroke?: number;
  /** Drop shadow on/off. */
  shadow?: boolean;
  /** UPPERCASE words. */
  uppercase?: boolean;
  /** Max words on screen at once (overrides the preset). */
  maxWords?: number;
  /** Max lines per caption page, 1–3. */
  maxLines?: number;
  /** Partial palette; missing roles fall back to the preset, then the brand defaults. */
  colors?: Partial<CaptionPalette>;
  /** Auto-highlight numbers and prices even when they are not in `keywords`. Default true. */
  autoEmphasis?: boolean;
  /** Extra polish, each a toggle (all default on except sfx). */
  polish?: PolishToggles;
}

export interface PolishToggles {
  /** Punch-in camera zoom on emphasis words (applied to the base video). */
  punchIn?: boolean;
  /** Animated lower thirds from `overlays[kind=lower_third]`. */
  lowerThirds?: boolean;
  /** Animated CTA end card (`overlays[kind=cta]`) and logo sting (`overlays[kind=logo]`). */
  ctaCard?: boolean;
  /** Whoosh / pop sound cues on transitions and emphasis words. Default off. */
  sfx?: boolean;
}

export interface CaptionsTrack {
  styleId: PresetId | string;
  words: TimelineWord[];
  /** Words or phrases to emphasise (AI picks them). Case-insensitive, punctuation ignored. */
  keywords?: string[];
  options?: CaptionOptions;
}

export type OverlayKind = 'logo' | 'lower_third' | 'cta' | 'text';

export interface TimelineOverlay {
  kind: OverlayKind;
  atMs: number;
  durMs: number;
  props?: Record<string, unknown>;
}

/** The part of Timeline v1 this layer reads. Other fields (aroll, broll, audio, look) are ignored. */
export interface CaptionTimelineInput {
  version?: 1;
  aspect: Aspect;
  fps?: number;
  /** Total length in ms; defaults to the end of the last word / overlay. */
  durationMs?: number;
  captions?: CaptionsTrack;
  overlays?: TimelineOverlay[];
  /** Brand colours / logo from the org's video design settings. */
  brand?: { primary?: string; accent?: string; logoSrc?: string; name?: string };
}

export type FontId = 'anton' | 'montserrat' | 'poppins' | 'oswald' | 'noto';

// ---------------------------------------------------------------- resolved spec (pure output)

export interface ResolvedWord {
  text: string;
  startMs: number;
  endMs: number;
  emphasis: boolean;
  /** Emoji shown above an emphasis word (emoji_emphasis preset). */
  emoji?: string;
}

export interface ResolvedLine {
  words: ResolvedWord[];
}

/** One caption "page": the words on screen together. */
export interface ResolvedPage {
  startMs: number;
  endMs: number;
  lines: ResolvedLine[];
  /** ≤ 1: font scale so the widest line fits the safe area (a very long word). */
  scale: number;
}

export interface SafeArea {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export interface ZoomCue {
  atMs: number;
  durMs: number;
  /** Peak scale, e.g. 1.08. */
  scale: number;
}

export type SfxName = 'whoosh' | 'pop' | 'swoosh_soft' | 'sting';

export interface SfxCue {
  atMs: number;
  name: SfxName;
  /** Linear gain 0–1. */
  gain: number;
}

export interface ResolvedOverlay extends TimelineOverlay {
  props: Record<string, unknown>;
}

export interface ResolvedCaptionSpec {
  width: number;
  height: number;
  fps: number;
  durationMs: number;
  presetId: PresetId;
  preset: CaptionPreset;
  font: FontDef;
  fontPx: number;
  position: CaptionPosition;
  safe: SafeArea;
  palette: CaptionPalette;
  speed: number;
  strokePx: number;
  shadow: boolean;
  uppercase: boolean;
  pages: ResolvedPage[];
  overlays: ResolvedOverlay[];
  polish: Required<PolishToggles>;
  zoomCues: ZoomCue[];
  sfxCues: SfxCue[];
  brand: { logoSrc?: string; name?: string };
}

export type Entrance =
  | 'pop'
  | 'bounce'
  | 'fade'
  | 'type'
  | 'slide_up'
  | 'slam'
  | 'rise'
  | 'drop'
  | 'flip'
  | 'zoom'
  | 'spin'
  | 'stretch'
  | 'glitch'
  | 'swing'
  | 'wave'
  | 'blur';
export type Highlight = 'color' | 'box' | 'scale' | 'glow' | 'underline' | 'outline' | 'none';

export interface CaptionPreset {
  id: PresetId;
  /** The animation family (drives family-specific touches in the runtime). */
  family: BasePresetId;
  /** The look, when the style is a family in a look. */
  look?: LookId;
  /** Shown in editor lists only through i18n (`webVideoStudio.preset.<id>`); this is a dev label. */
  label: string;
  font: FontId;
  /** px at 1080 on the short side. */
  fontSize: number;
  weight: number;
  uppercase: boolean;
  position: CaptionPosition;
  maxWords: number;
  maxLines: number;
  /** Whole page or word by word on screen. */
  reveal: 'page' | 'word' | 'char';
  entrance: Entrance;
  highlight: Highlight;
  /** Outline at 1080 px. */
  stroke: number;
  shadow: boolean;
  /** Pill/box behind the line. */
  box: boolean;
  /** Letter spacing in em. */
  tracking: number;
  /** Emoji above emphasis words. */
  emoji: boolean;
  /** Preset colour overrides by role (resolved from tokens). */
  colors?: Partial<CaptionPalette>;
  /** Entrance duration in seconds at speed 1. */
  inDur: number;
}

export interface FontDef {
  id: FontId;
  /** CSS font-family stack, Indic + emoji fallbacks included. */
  family: string;
  /** Average glyph width in em for the line breaker (uppercase uses `capsWidth`). */
  avgWidth: number;
  capsWidth: number;
  /** Fontsource files the render adapter copies next to index.html (OFL): @font-face family, weight (or range), npm path. */
  files: { family: string; weight: string; file: string }[];
}
