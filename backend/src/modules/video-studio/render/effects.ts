/**
 * Pure ffmpeg pieces for the "pro editor" timeline fields: picture effects, cut transitions
 * (xfade), speed, keyframed zoom and voice enhancement. No files, no ffmpeg: unit-tested
 * directly and used by filter-graph.ts. Every filter here exists in Debian's ffmpeg 5.1 (prod).
 */
import type {
  CutTransition,
  CutTransitionType,
  Effects,
  TimelineV1,
  VoiceEnhance,
  VoicePreset,
  ZoomKeyframe,
} from './timeline.types.js';
import {
  CUT_TRANSITION_DEFAULT_MS,
  CUT_TRANSITION_MAX_MS,
  CUT_TRANSITION_MIN_MS,
} from './timeline.types.js';

const FPS = 30;
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const clamp = (n: number, lo: number, hi: number) =>
  Math.max(lo, Math.min(hi, n));
const num = (v: unknown): number =>
  typeof v === 'number' && Number.isFinite(v) ? v : 0;

/* ------------------------------------------------------------------ */
/* Picture effects                                                     */
/* ------------------------------------------------------------------ */

/** True when the effects change the picture at all. */
export function hasEffects(e: Effects | undefined | null): e is Effects {
  if (!e) return false;
  return (
    Math.abs(num(e.brightness)) > 0.001 ||
    Math.abs(num(e.contrast)) > 0.001 ||
    Math.abs(num(e.saturation)) > 0.001 ||
    Math.abs(num(e.temperature)) > 0.001 ||
    num(e.fade) > 0.001 ||
    num(e.blur) > 0.001 ||
    num(e.sharpen) > 0.001 ||
    num(e.vignette) > 0.001 ||
    num(e.grain) > 0.001 ||
    e.mono === true ||
    (typeof e.look === 'string' &&
      !/^(|none|off|natural)$/i.test(e.look.trim()))
  );
}

/** Look preset of a clip's effects, or null (the LUT file is `look-<preset>.cube`). */
export function effectLook(e: Effects | undefined | null): string | null {
  const look = typeof e?.look === 'string' ? e.look.trim().toLowerCase() : '';
  if (
    !look ||
    !/^[a-z0-9_-]{1,40}$/.test(look) ||
    /^(none|off|natural)$/.test(look)
  )
    return null;
  return look;
}

/** LUT asset name of a per-clip look. */
export const effectLutName = (look: string) => `look-${look}.cube`;

/**
 * Comma-joined filters for the effects (no labels), for a W×H yuv picture; '' when nothing
 * changes. `lutAvailable` says whether the per-clip look's LUT file will be written.
 */
export function effectsFilters(
  e: Effects | undefined | null,
  W: number,
  H: number,
  lutAvailable = true,
): string {
  if (!hasEffects(e)) return '';
  const parts: string[] = [];
  const look = effectLook(e);
  if (look && lutAvailable)
    parts.push(`lut3d=file=${effectLutName(look)}:interp=tetrahedral`);
  const b = clamp(num(e.brightness), -1, 1);
  const c = clamp(num(e.contrast), -1, 1);
  const s = clamp(num(e.saturation), -1, 1);
  const eq: string[] = [];
  if (Math.abs(b) > 0.001) eq.push(`brightness=${r3(b * 0.25)}`);
  if (Math.abs(c) > 0.001) eq.push(`contrast=${r3(1 + c * 0.5)}`);
  if (e.mono) eq.push('saturation=0');
  else if (Math.abs(s) > 0.001) eq.push(`saturation=${r3(1 + s)}`);
  if (eq.length) parts.push(`eq=${eq.join(':')}`);
  const temp = clamp(num(e.temperature), -1, 1);
  if (Math.abs(temp) > 0.001) {
    const k = r3(temp * 0.12);
    const m = r3(temp * 0.07);
    parts.push(`colorbalance=rs=${k}:bs=${r3(-k)}:rm=${m}:bm=${r3(-m)}`);
  }
  const fade = clamp(num(e.fade), 0, 1);
  if (fade > 0.001) {
    const lo = r3(0.14 * fade);
    const hi = r3(1 - 0.08 * fade);
    parts.push(`curves=all='0/${lo} 1/${hi}'`);
  }
  const short = Math.min(W, H);
  const blur = clamp(num(e.blur), 0, 1);
  if (blur > 0.001)
    parts.push(`gblur=sigma=${r3(Math.max(0.5, blur * 18 * (short / 1080)))}`);
  const sharpen = clamp(num(e.sharpen), 0, 1);
  if (sharpen > 0.001) parts.push(`unsharp=5:5:${r3(sharpen * 1.6)}:5:5:0`);
  const vig = clamp(num(e.vignette), 0, 1);
  if (vig > 0.001) parts.push(`vignette=angle=${r3(0.25 + vig * 0.75)}`);
  const grain = clamp(num(e.grain), 0, 1);
  if (grain > 0.001)
    parts.push(`noise=alls=${Math.max(1, Math.round(grain * 26))}:allf=t`);
  if (!parts.length) return '';
  parts.push('format=yuv420p');
  return parts.join(',');
}

/* ------------------------------------------------------------------ */
/* Speed                                                               */
/* ------------------------------------------------------------------ */

export function speedOf(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) && v > 0
    ? clamp(v, 0.25, 4)
    : 1;
}

/** atempo filters for a speed (each instance stays in 0.5..2, the safe range everywhere). */
export function atempoChain(speed: number): string {
  const s = speedOf(speed);
  if (Math.abs(s - 1) < 0.001) return '';
  const out: string[] = [];
  let left = s;
  while (left > 2) {
    out.push('atempo=2');
    left /= 2;
  }
  while (left < 0.5) {
    out.push('atempo=0.5');
    left /= 0.5;
  }
  if (Math.abs(left - 1) > 0.0005) out.push(`atempo=${r3(left)}`);
  return out.join(',');
}

/* ------------------------------------------------------------------ */
/* Keyframed zoom                                                      */
/* ------------------------------------------------------------------ */

/** Keyframes sorted by time with defaults filled; [] when nothing zooms. */
export function normalizeZoom(
  kfs: ZoomKeyframe[] | undefined | null,
): Required<ZoomKeyframe>[] {
  const list = (kfs ?? [])
    .filter((k) => k && Number.isFinite(k.tMs) && Number.isFinite(k.scale))
    .map((k) => ({
      tMs: Math.max(0, Math.round(k.tMs)),
      scale: clamp(k.scale, 1, 3),
      x: clamp(typeof k.x === 'number' ? k.x : 0.5, 0, 1),
      y: clamp(typeof k.y === 'number' ? k.y : 0.5, 0, 1),
    }))
    .sort((a, b) => a.tMs - b.tMs);
  if (!list.some((k) => k.scale > 1.001)) return [];
  return list;
}

/**
 * Piecewise expression of one keyframe value over time `T` (seconds), eased (smoothstep)
 * between keyframes and held before the first / after the last.
 */
export function keyframeExpr(
  kfs: Required<ZoomKeyframe>[],
  pick: (k: Required<ZoomKeyframe>) => number,
  T: string,
): string {
  if (!kfs.length) return '1';
  let expr = String(r3(pick(kfs[kfs.length - 1])));
  for (let i = kfs.length - 2; i >= 0; i--) {
    const a = kfs[i];
    const b = kfs[i + 1];
    const ta = r3(a.tMs / 1000);
    const tb = r3(b.tMs / 1000);
    const va = r3(pick(a));
    const vb = r3(pick(b));
    const p = `clip((${T}-${ta})/${r3(tb - ta)},0,1)`;
    const seg =
      tb - ta < 0.001 || va === vb
        ? String(vb)
        : `${va}+(${r3(vb - va)})*(${p}*${p}*(3-2*${p}))`;
    expr = `if(lt(${T},${tb}),${seg},${expr})`;
  }
  // Before the first keyframe: its value.
  const first = kfs[0];
  return `if(lt(${T},${r3(first.tMs / 1000)}),${r3(pick(first))},${expr})`;
}

/**
 * zoompan filter for a keyframed zoom on a video (one output frame per input frame), cropping
 * from the source picture straight to W×H (sharper than zooming the scaled frame).
 * `offsetMs` = where this piece starts inside the clip (transition pieces start mid-clip).
 */
export function zoomFilter(
  kfs: ZoomKeyframe[] | undefined | null,
  W: number,
  H: number,
  offsetMs = 0,
): string {
  const list = normalizeZoom(kfs);
  if (!list.length) return '';
  const T = `(on/${FPS}+${r3(offsetMs / 1000)})`;
  const z = keyframeExpr(list, (k) => k.scale, T);
  const cx = keyframeExpr(list, (k) => k.x, T);
  const cy = keyframeExpr(list, (k) => k.y, T);
  return (
    `zoompan=z='${z}':x='clip(iw*(${cx})-iw/zoom/2,0,iw-iw/zoom)':` +
    `y='clip(ih*(${cy})-ih/zoom/2,0,ih-ih/zoom)':d=1:s=${W}x${H}:fps=${FPS}`
  );
}

/* ------------------------------------------------------------------ */
/* Cut transitions                                                     */
/* ------------------------------------------------------------------ */

/** ffmpeg xfade transition per cut transition (all exist in ffmpeg 5.1). */
export const XFADE_OF: Record<Exclude<CutTransitionType, 'cut'>, string> = {
  crossfade: 'fade',
  dissolve: 'dissolve',
  dip_black: 'fadeblack',
  dip_white: 'fadewhite',
  slide_left: 'slideleft',
  slide_right: 'slideright',
  slide_up: 'slideup',
  slide_down: 'slidedown',
  wipe_left: 'wipeleft',
  wipe_right: 'wiperight',
  wipe_up: 'wipeup',
  wipe_down: 'wipedown',
  circle: 'circleopen',
  zoom: 'zoomin',
  whip: 'slideleft',
  blur: 'fade',
  pixelize: 'pixelize',
  radial: 'radial',
};

/** The transition into a clip: its own, else the timeline default; null = hard cut. */
export function cutTransitionFor(
  t: Pick<TimelineV1, 'transitions'>,
  own: CutTransition | undefined | null,
): { type: Exclude<CutTransitionType, 'cut'>; durMs: number } | null {
  const tr = own ?? t.transitions?.default;
  if (!tr || tr.type === 'cut' || !(tr.type in XFADE_OF)) return null;
  const fallback = tr.type === 'whip' ? 250 : CUT_TRANSITION_DEFAULT_MS;
  const durMs = clamp(
    Math.round(typeof tr.durMs === 'number' ? tr.durMs : fallback),
    CUT_TRANSITION_MIN_MS,
    CUT_TRANSITION_MAX_MS,
  );
  return { type: tr.type as Exclude<CutTransitionType, 'cut'>, durMs };
}

/**
 * Filters for a transition piece: `[a][b]` (both exactly `durMs` long, same size) → `[out]`.
 * Whip and blur add a blur over the middle of the move.
 */
export function transitionGraph(
  type: Exclude<CutTransitionType, 'cut'>,
  durMs: number,
  W: number,
  H: number,
  a: string,
  b: string,
  out: string,
): string {
  const d = r3(durMs / 1000);
  const xf = `[${a}][${b}]xfade=transition=${XFADE_OF[type]}:duration=${d}:offset=0`;
  const short = Math.min(W, H);
  if (type === 'whip') {
    const size = Math.max(4, Math.round(short * 0.06));
    return `${xf},avgblur=sizeX=${size}:sizeY=1:enable='between(t,${r3(d * 0.15)},${r3(d * 0.85)})',format=yuv420p[${out}]`;
  }
  if (type === 'blur') {
    const sigma = r3(Math.max(2, short / 60));
    return `${xf},gblur=sigma=${sigma}:enable='between(t,${r3(d * 0.2)},${r3(d * 0.8)})',format=yuv420p[${out}]`;
  }
  return `${xf},format=yuv420p[${out}]`;
}

/* ------------------------------------------------------------------ */
/* Voice enhancement                                                   */
/* ------------------------------------------------------------------ */

type EnhanceValues = Required<Omit<VoiceEnhance, 'preset'>>;

/** What each preset switches on (fields set on the timeline win). */
export const VOICE_PRESET_VALUES: Record<
  Exclude<VoicePreset, 'off' | 'custom'>,
  EnhanceValues
> = {
  clear: {
    level: true,
    denoise: 0.4,
    deess: true,
    warmth: 0,
    clarity: 0.6,
    compress: 0.45,
    pitch: 0,
  },
  warm: {
    level: true,
    denoise: 0.35,
    deess: true,
    warmth: 0.6,
    clarity: 0.3,
    compress: 0.5,
    pitch: 0,
  },
  podcast: {
    level: true,
    denoise: 0.5,
    deess: true,
    warmth: 0.35,
    clarity: 0.5,
    compress: 0.8,
    pitch: 0,
  },
  radio: {
    level: true,
    denoise: 0.45,
    deess: true,
    warmth: 0.8,
    clarity: 0.75,
    compress: 1,
    pitch: 0,
  },
};

const NO_ENHANCE: EnhanceValues = {
  level: false,
  denoise: 0,
  deess: false,
  warmth: 0,
  clarity: 0,
  compress: 0,
  pitch: 0,
};

/** The enhancement values in effect (preset + overrides); null = off. */
export function resolveEnhance(
  e: VoiceEnhance | undefined | null,
): EnhanceValues | null {
  if (!e || e.preset === 'off') return null;
  const base =
    e.preset === 'custom'
      ? NO_ENHANCE
      : (VOICE_PRESET_VALUES[e.preset] ?? NO_ENHANCE);
  const v: EnhanceValues = {
    level: e.level ?? base.level,
    denoise: clamp(e.denoise ?? base.denoise, 0, 1),
    deess: e.deess ?? base.deess,
    warmth: clamp(e.warmth ?? base.warmth, -1, 1),
    clarity: clamp(e.clarity ?? base.clarity, 0, 1),
    compress: clamp(e.compress ?? base.compress, 0, 1),
    pitch: clamp(Math.round((e.pitch ?? base.pitch) * 10) / 10, -4, 4),
  };
  const any =
    v.level ||
    v.denoise > 0.001 ||
    v.deess ||
    Math.abs(v.warmth) > 0.001 ||
    v.clarity > 0.001 ||
    v.compress > 0.001 ||
    Math.abs(v.pitch) > 0.05;
  return any ? v : null;
}

/**
 * Voice chain (comma-joined, no labels) for the enhancement; '' when off. Runs on the voice
 * before music is mixed in; the loudness target (loudnorm) still comes last.
 *  rumble cut → extra denoise → level (dynaudnorm lifts quiet words) → EQ (warmth, mud cut,
 *  presence, air) → de-esser → compressor → pitch → safety limiter.
 */
export function voiceEnhanceFilters(
  e: VoiceEnhance | undefined | null,
): string {
  const v = resolveEnhance(e);
  if (!v) return '';
  const f: string[] = ['highpass=f=75'];
  if (v.denoise > 0.001) {
    f.push(`afftdn=nr=${Math.round(6 + v.denoise * 14)}:nf=-42:tn=1`);
  }
  // Gentle levelling: a long window and at most 4x lift, so pauses (room noise, breaths) are not
  // pumped up between words (m=12 with a short window made the voice sound harsh).
  if (v.level) f.push('dynaudnorm=f=500:g=31:p=0.9:m=4:r=0.5');
  if (Math.abs(v.warmth) > 0.001) {
    f.push(`equalizer=f=170:t=q:w=0.9:g=${r3(v.warmth * 3.5)}`);
    if (v.warmth > 0)
      f.push(`equalizer=f=380:t=q:w=1.4:g=${r3(-v.warmth * 2)}`);
    else f.push(`equalizer=f=6000:t=q:w=1:g=${r3(-v.warmth * 2)}`);
  }
  if (v.clarity > 0.001) {
    f.push(`equalizer=f=3200:t=q:w=1.1:g=${r3(v.clarity * 4)}`);
    f.push(`treble=g=${r3(v.clarity * 2)}:f=9000`);
  }
  if (v.deess) f.push('deesser=i=0.45:m=0.5:f=0.5:s=o');
  if (v.compress > 0.001) {
    const thresholdDb = -16 - v.compress * 10;
    const threshold = r3(Math.max(0.001, 10 ** (thresholdDb / 20)));
    const ratio = r3(2 + v.compress * 3);
    const makeup = r3(clamp(10 ** ((v.compress * 5) / 20), 1, 64));
    f.push(
      `acompressor=threshold=${threshold}:ratio=${ratio}:attack=8:release=160:makeup=${makeup}`,
    );
  }
  if (Math.abs(v.pitch) > 0.05) {
    f.push(`rubberband=pitch=${r3(2 ** (v.pitch / 12))}:formant=preserved`);
  }
  f.push('alimiter=limit=0.95:level=disabled');
  return f.join(',');
}
