/**
 * Template videos (plan §11, Tier 1). A video is a list of scenes; each scene is a background
 * (a photo that slowly zooms, or a flat brand colour) under a text overlay rendered by Chromium.
 * This file holds the pure parts: template ids, sizes, timing and the ffmpeg filter graph
 * (the fallback engine; HyperFrames compositions are built in video-composition.util.ts).
 */
import type { MarketingVideoOptions } from '../../core/database/schema/marketing_videos.js';

export const VIDEO_TEMPLATES = [
  'product_spotlight',
  'new_arrivals',
  'testimonial',
  'offer',
  'showcase',
  'catalogue',
  'before_after',
] as const;
export type VideoTemplate = (typeof VIDEO_TEMPLATES)[number];

export const VIDEO_ASPECTS = ['9:16', '1:1', '4:5', '16:9'] as const;
export type VideoAspect = (typeof VIDEO_ASPECTS)[number];

export const VIDEO_STYLES = ['bold', 'elegant', 'minimal'] as const;
export type VideoStyle = (typeof VIDEO_STYLES)[number];

export const VIDEO_TRANSITIONS = [
  'wipe',
  'slide',
  'zoom',
  'fade',
  'mix',
] as const;
export type VideoTransition = (typeof VIDEO_TRANSITIONS)[number];

/**
 * Ready-made designs for product videos: background colours, accent, text colour, style and
 * transition together. "my_brand" uses the org's own colours (Video design settings, else the
 * website brand, toned down when it is very bright). Fixed designs only (GSAP licence).
 */
export const VIDEO_LOOKS = ['marble_luxe', 'bold_pop', 'clean_white', 'earth_stone', 'showroom_night', 'my_brand'] as const;
export type VideoLook = (typeof VIDEO_LOOKS)[number];

export interface LookSpec {
  style: VideoStyle;
  transition: VideoTransition;
  /** Card / end-card background, top-left → bottom-right. */
  bg1: string;
  bg2: string;
  accent: string;
  /** Text colour on cards (photos always use white on a dark scrim). */
  ink: string;
}

export const LOOK_SPECS: Record<Exclude<VideoLook, 'my_brand'>, LookSpec> = {
  marble_luxe: { style: 'elegant', transition: 'fade', bg1: '#24211d', bg2: '#0b0a09', accent: '#c9a45c', ink: '#ffffff' },
  bold_pop: { style: 'bold', transition: 'wipe', bg1: '#d9480f', bg2: '#7a1508', accent: '#ffd43b', ink: '#ffffff' },
  clean_white: { style: 'minimal', transition: 'slide', bg1: '#f8f6f1', bg2: '#e6e0d3', accent: '#1f2937', ink: '#1a1a1a' },
  earth_stone: { style: 'bold', transition: 'mix', bg1: '#8a6a4f', bg2: '#3b2a1e', accent: '#e9c46a', ink: '#ffffff' },
  showroom_night: { style: 'elegant', transition: 'zoom', bg1: '#123049', bg2: '#050c16', accent: '#2ec4b6', ink: '#ffffff' },
};

const HEX6 = /^#[0-9a-f]{6}$/i;

function hexToHsl(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  const r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h / 6, s, l];
}

function hslToHex(h: number, s: number, l: number): string {
  const f = (n: number) => {
    const k = (n + h * 12) % 12;
    const a = s * Math.min(l, 1 - l);
    const c = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(c * 255).toString(16).padStart(2, '0');
  };
  return `#${f(0)}${f(8)}${f(4)}`;
}

/** A very bright colour (e.g. #1900ff) as a calmer, darker background of the same hue. */
export function calmBackground(hex: string): string {
  if (!HEX6.test(hex)) return '#1f2937';
  const [h, s, l] = hexToHsl(hex);
  return hslToHex(h, Math.min(s, 0.6), Math.min(Math.max(l, 0.18), 0.32));
}

/** #rrggbb → relative luminance 0..1 (sRGB). */
export function luminance(hex: string): number {
  if (!HEX6.test(hex)) return 0;
  const n = parseInt(hex.slice(1), 16);
  const ch = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * ch((n >> 16) & 255) + 0.7152 * ch((n >> 8) & 255) + 0.0722 * ch(n & 255);
}

/** The colours and motion of a look; "my_brand" from the saved custom colours or the brand. */
export function resolveLook(
  look: VideoLook,
  brand: { primary: string; accent: string },
  custom?: { bg1?: string | null; bg2?: string | null; accent?: string | null } | null,
): LookSpec {
  if (look !== 'my_brand') return LOOK_SPECS[look];
  const bg1 = custom?.bg1 && HEX6.test(custom.bg1) ? custom.bg1 : calmBackground(brand.primary);
  const bg2 = custom?.bg2 && HEX6.test(custom.bg2) ? custom.bg2 : darken(bg1);
  const accent = custom?.accent && HEX6.test(custom.accent) ? custom.accent : HEX6.test(brand.accent) ? brand.accent : '#f2a541';
  return { style: 'bold', transition: 'mix', bg1, bg2, accent, ink: luminance(bg1) > 0.45 ? '#1a1a1a' : '#ffffff' };
}

/**
 * The look that suits a video's content ("Match the content" mode), or null when nothing
 * clearly fits (the rotation picks then). Template first (an offer is loud, a review is calm),
 * then the stone named in the products / headline. Only looks in `allowed` are returned.
 */
export function lookForContent(
  template: VideoTemplate,
  text: string,
  allowed: readonly VideoLook[],
): VideoLook | null {
  const s = ` ${(text || '').toLowerCase()} `;
  const has = (...words: string[]) => words.some((w) => s.includes(w));
  const wants: VideoLook[] = [];
  if (template === 'offer' || has('offer', 'sale', 'discount', ' off ', 'deal', 'diwali', 'festival')) wants.push('bold_pop');
  if (template === 'new_arrivals' || has('new stock', 'naya stock', 'new arrival', 'just arrived', 'fresh')) wants.push('bold_pop');
  if (template === 'testimonial') wants.push('showroom_night');
  if (has('italian', 'onyx', 'statuario', 'calacatta', 'carrara', 'botticino', 'lasa', 'marble', 'marbel')) wants.push('marble_luxe');
  if (has('granite', 'alaska', 'black galaxy', 'quartzite')) wants.push('earth_stone');
  if (template === 'catalogue' || has('quartz', 'tile', 'catalogue', 'catalog', 'collection')) wants.push('clean_white');
  if (template === 'before_after' || has('project', 'installed', 'site', 'villa', 'home')) wants.push('showroom_night');
  return wants.find((l) => allowed.includes(l)) ?? null;
}

function darken(hex: string): string {
  const [h, s, l] = hexToHsl(hex);
  return hslToHex(h, s, Math.max(0.04, l * 0.45));
}

/**
 * Template video options as stored in marketing_videos.options. The look options are only used
 * by the HyperFrames engine; unset means the default (bold, mix, price/logo/end card shown).
 */
export interface TemplateVideoOptions extends MarketingVideoOptions {
  /** Ready-made design; unset at create time = the org's Video design setting picks one. */
  look?: VideoLook;
  style?: VideoStyle;
  transition?: VideoTransition;
  /** Default true: show the product price when it has one. */
  showPrice?: boolean;
  /** Default true: the org logo as a corner watermark and on the end card. */
  showLogo?: boolean;
  /** Default true: end card with the business name and the call to action. */
  outro?: boolean;
}

export const VIDEO_FPS = 30;
export const TRANSITION_SECONDS = 0.5;
export const MAX_SCENES = 10;
export const MAX_TOTAL_SECONDS = 45;

export function videoSize(aspect: VideoAspect): {
  width: number;
  height: number;
} {
  switch (aspect) {
    case '1:1':
      return { width: 1080, height: 1080 };
    case '4:5':
      return { width: 1080, height: 1350 };
    case '16:9':
      return { width: 1920, height: 1080 };
    default:
      return { width: 1080, height: 1920 };
  }
}

export type OverlayLayout =
  'intro' | 'product' | 'quote' | 'offer' | 'caption' | 'outro';

export interface SceneOverlay {
  layout: OverlayLayout;
  title: string;
  subtitle?: string;
  price?: string;
  badge?: string;
  footer?: string;
  logoUrl?: string;
}

export interface Scene {
  /** Local file path of the background photo; absent = flat brand colour. */
  backgroundFile?: string;
  backgroundColor: string;
  overlay: SceneOverlay;
  seconds: number;
}

/** Clamp per-scene time and drop scenes so the video stays short enough for Reels/Status. */
export function fitScenes<T extends Pick<Scene, 'seconds'>>(
  scenes: T[],
  maxTotal = MAX_TOTAL_SECONDS,
): T[] {
  const out = scenes.slice(0, MAX_SCENES).map((s) => ({
    ...s,
    seconds: Math.min(5, Math.max(2, s.seconds)),
  }));
  // Keep the outro (last scene); drop middle scenes until it fits.
  while (out.length > 2 && totalSeconds(out) > maxTotal)
    out.splice(out.length - 2, 1);
  return out;
}

/** Length after crossfades overlap neighbouring scenes. */
export function totalSeconds(scenes: Pick<Scene, 'seconds'>[]): number {
  if (!scenes.length) return 0;
  const sum = scenes.reduce((t, s) => t + s.seconds, 0);
  return round3(sum - (scenes.length - 1) * TRANSITION_SECONDS);
}

/** Start offset of each crossfade: the k-th transition begins `offset_k` into the output. */
export function xfadeOffsets(scenes: Pick<Scene, 'seconds'>[]): number[] {
  const offsets: number[] = [];
  let elapsed = 0;
  for (let k = 1; k < scenes.length; k += 1) {
    elapsed += scenes[k - 1].seconds;
    offsets.push(round3(elapsed - k * TRANSITION_SECONDS));
  }
  return offsets;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

const HEX = /^#[0-9a-f]{6}$/i;

/**
 * ffmpeg arguments for the whole video. Inputs per scene: a background (photo file, or a
 * lavfi colour source) then the overlay PNG; a silent AAC track is added last because some
 * platforms reject video-only uploads.
 */
export function buildFfmpegArgs(
  scenes: Scene[],
  overlayFiles: string[],
  aspect: VideoAspect,
  outFile: string,
): string[] {
  if (!scenes.length || scenes.length !== overlayFiles.length) {
    throw new Error('Each scene needs exactly one overlay');
  }
  const { width: W, height: H } = videoSize(aspect);
  const args: string[] = ['-y', '-hide_banner', '-loglevel', 'error'];
  const filters: string[] = [];

  scenes.forEach((scene, i) => {
    const frames = Math.round(scene.seconds * VIDEO_FPS);
    if (scene.backgroundFile) {
      args.push('-i', scene.backgroundFile);
    } else {
      const color = HEX.test(scene.backgroundColor)
        ? scene.backgroundColor
        : '#1f2937';
      args.push(
        '-f',
        'lavfi',
        '-i',
        `color=c=${color}:s=${W}x${H}:r=${VIDEO_FPS}:d=${scene.seconds}`,
      );
    }
    args.push(
      '-loop',
      '1',
      '-framerate',
      String(VIDEO_FPS),
      '-t',
      String(scene.seconds),
      '-i',
      overlayFiles[i],
    );

    const bg = 2 * i;
    const ov = 2 * i + 1;
    if (scene.backgroundFile) {
      // Upscale 2x before zoompan to avoid its integer-rounding jitter, then a gentle 8% push-in.
      const inc = (0.08 / frames).toFixed(6);
      filters.push(
        `[${bg}:v]scale=${W * 2}:${H * 2}:force_original_aspect_ratio=increase,crop=${W * 2}:${H * 2},` +
          `zoompan=z='min(zoom+${inc},1.08)':d=${frames}:x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':s=${W}x${H}:fps=${VIDEO_FPS},setsar=1[bg${i}]`,
      );
    } else {
      filters.push(`[${bg}:v]setsar=1[bg${i}]`);
    }
    filters.push(
      `[bg${i}][${ov}:v]overlay=0:0:format=auto,format=yuv420p,trim=duration=${scene.seconds},setpts=PTS-STARTPTS[s${i}]`,
    );
  });

  let last = 's0';
  xfadeOffsets(scenes).forEach((offset, k) => {
    const out = `x${k + 1}`;
    filters.push(
      `[${last}][s${k + 1}]xfade=transition=fade:duration=${TRANSITION_SECONDS}:offset=${offset}[${out}]`,
    );
    last = out;
  });

  const total = totalSeconds(scenes);
  args.push(
    '-f',
    'lavfi',
    '-t',
    String(total),
    '-i',
    'anullsrc=r=48000:cl=stereo',
  );
  const audioIndex = scenes.length * 2;

  args.push(
    '-filter_complex',
    filters.join(';'),
    '-map',
    `[${last}]`,
    '-map',
    `${audioIndex}:a`,
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '22',
    '-r',
    String(VIDEO_FPS),
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-b:a',
    '128k',
    '-t',
    String(total),
    '-movflags',
    '+faststart',
    outFile,
  );
  return args;
}

export function escapeHtml(text: string | null | undefined): string {
  return (text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export const TEMPLATE_LABELS: Record<VideoTemplate, string> = {
  product_spotlight: 'Product spotlight',
  new_arrivals: 'New arrivals',
  testimonial: 'Customer review',
  offer: 'Offer',
  showcase: 'Photo showcase',
  catalogue: 'Catalogue',
  before_after: 'Before and after',
};

export type VideoTemplateInput =
  | 'products'
  | 'photos'
  | 'headline'
  | 'text'
  | 'ctaText'
  | 'secondsPerScene'
  | 'showPrice';

/** What the maker asks for per template (labels come from the web i18n by template id). */
export interface VideoTemplateInfo {
  id: VideoTemplate;
  inputs: VideoTemplateInput[];
  /** Product picks: min needed (0 = optional, the latest are used) and max used. */
  products: { min: number; max: number } | null;
  /** Marketing photo picks, same rules. */
  photos: { min: number; max: number } | null;
  /** Where content comes from when nothing is picked. */
  source:
    | 'latest_products'
    | 'testimonials'
    | 'current_offer'
    | 'latest_photos'
    | 'picked_pairs';
  aspects: readonly VideoAspect[];
  styles: readonly VideoStyle[];
  transitions: readonly VideoTransition[];
  maxScenes: number;
  defaultSecondsPerScene: number;
}

const TEXT_INPUTS: VideoTemplateInput[] = ['headline', 'text', 'ctaText'];

type TemplateBasics = Pick<
  VideoTemplateInfo,
  'id' | 'inputs' | 'products' | 'photos' | 'source'
>;

const TEMPLATE_BASICS: TemplateBasics[] = [
  {
    id: 'product_spotlight',
    inputs: ['products', ...TEXT_INPUTS, 'secondsPerScene', 'showPrice'],
    products: { min: 0, max: 3 },
    photos: null,
    source: 'latest_products',
  },
  {
    id: 'new_arrivals',
    inputs: ['products', ...TEXT_INPUTS, 'secondsPerScene', 'showPrice'],
    products: { min: 0, max: 6 },
    photos: null,
    source: 'latest_products',
  },
  {
    id: 'testimonial',
    inputs: ['photos', ...TEXT_INPUTS],
    products: null,
    photos: { min: 0, max: 3 },
    source: 'testimonials',
  },
  {
    id: 'offer',
    inputs: ['photos', ...TEXT_INPUTS, 'secondsPerScene', 'showPrice'],
    products: null,
    photos: { min: 0, max: 3 },
    source: 'current_offer',
  },
  {
    id: 'showcase',
    inputs: ['photos', ...TEXT_INPUTS, 'secondsPerScene'],
    products: null,
    photos: { min: 0, max: 6 },
    source: 'latest_photos',
  },
  {
    id: 'catalogue',
    inputs: ['products', ...TEXT_INPUTS, 'secondsPerScene', 'showPrice'],
    products: { min: 0, max: 6 },
    photos: null,
    source: 'latest_products',
  },
  {
    id: 'before_after',
    inputs: ['photos', 'products', ...TEXT_INPUTS],
    products: { min: 0, max: 2 },
    photos: { min: 0, max: 4 },
    source: 'picked_pairs',
  },
];

export const VIDEO_TEMPLATE_INFO: VideoTemplateInfo[] = TEMPLATE_BASICS.map(
  (t) => ({
    ...t,
    aspects: VIDEO_ASPECTS,
    styles: VIDEO_STYLES,
    transitions: VIDEO_TRANSITIONS,
    maxScenes: MAX_SCENES,
    defaultSecondsPerScene: 3.5,
  }),
);

/**
 * CSS background for the card behind the logo: the colour at (100 - transparency)% opacity, or
 * null when it is fully transparent (the default: the logo as it is, no card).
 */
export function logoCardCss(color: string | null | undefined, transparency: number | null | undefined): string | null {
  const t = Math.min(100, Math.max(0, Math.round(Number(transparency ?? 100))));
  if (t >= 100) return null;
  const hex = /^#[0-9a-f]{6}$/i.test(String(color || '')) ? String(color) : '#ffffff';
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return `rgba(${r},${g},${b},${((100 - t) / 100).toFixed(2)})`;
}
