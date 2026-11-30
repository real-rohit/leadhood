/**
 * Browser-preview math for the "pro editor" timeline fields: picture effects as CSS filters,
 * keyframed zoom, speed and cut transitions. Pure (no React) so tests import it. The final render
 * does the real thing in ffmpeg (backend render/effects.ts); these stay close to it.
 */
import {
  CUT_TRANSITION_DEFAULT_MS,
  arollDurMs,
  clipSpeed,
  type ArollClip,
  type CutTransition,
  type CutTransitionType,
  type Effects,
  type Timeline,
  type ZoomKeyframe,
} from '../timeline.types';

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const f3 = (n: number) => +n.toFixed(3);

/* ------------------------------------------------------------------ */
/* Effects                                                              */
/* ------------------------------------------------------------------ */

export const EFFECT_SLIDERS = [
  { key: 'brightness', min: -1, max: 1 },
  { key: 'contrast', min: -1, max: 1 },
  { key: 'saturation', min: -1, max: 1 },
  { key: 'temperature', min: -1, max: 1 },
  { key: 'fade', min: 0, max: 1 },
  { key: 'blur', min: 0, max: 1 },
  { key: 'sharpen', min: 0, max: 1 },
  { key: 'vignette', min: 0, max: 1 },
  { key: 'grain', min: 0, max: 1 },
] as const;
export type EffectSliderKey = (typeof EFFECT_SLIDERS)[number]['key'];

/** Ready-made effect mixes (one click in the Effects panel). */
export const EFFECT_PRESETS: Record<string, Effects> = {
  pop: { contrast: 0.25, saturation: 0.35, sharpen: 0.3 },
  film: { fade: 0.45, grain: 0.35, vignette: 0.4, temperature: 0.2, saturation: -0.15 },
  dreamy: { blur: 0.08, brightness: 0.15, fade: 0.3, saturation: -0.1 },
  bw: { mono: true, contrast: 0.3, grain: 0.2 },
  warm_glow: { temperature: 0.55, brightness: 0.08, vignette: 0.25 },
  cool_clean: { temperature: -0.45, contrast: 0.15, sharpen: 0.2 },
};

export function hasEffects(e: Effects | undefined | null): boolean {
  if (!e) return false;
  return (
    EFFECT_SLIDERS.some((s) => Math.abs(num(e[s.key])) > 0.001) ||
    e.mono === true ||
    (typeof e.look === 'string' && !/^(|none|off|natural)$/i.test(e.look))
  );
}

/** CSS filter close to the render's effects ('' = none). */
export function effectsCss(e: Effects | undefined | null): string {
  if (!e || !hasEffects(e)) return '';
  const out: string[] = [];
  const b = num(e.brightness);
  if (b) out.push(`brightness(${f3(1 + b * 0.35)})`);
  const c = num(e.contrast);
  if (c) out.push(`contrast(${f3(1 + c * 0.5)})`);
  if (e.mono) out.push('grayscale(1)');
  else if (num(e.saturation)) out.push(`saturate(${f3(1 + num(e.saturation))})`);
  const temp = num(e.temperature);
  if (temp > 0) out.push(`sepia(${f3(temp * 0.35)})`);
  if (temp < 0) out.push(`hue-rotate(${f3(temp * 18)}deg) saturate(${f3(1 + temp * 0.1)})`);
  const fade = num(e.fade);
  if (fade) out.push(`contrast(${f3(1 - fade * 0.2)}) brightness(${f3(1 + fade * 0.06)})`);
  const blur = num(e.blur);
  if (blur) out.push(`blur(${f3(blur * 1.6)}cqmin)`);
  const sharpen = num(e.sharpen);
  if (sharpen) out.push(`contrast(${f3(1 + sharpen * 0.08)})`);
  return out.join(' ');
}

/** Vignette as a radial gradient over the frame (null = none). */
export function vignetteCss(e: Effects | undefined | null): string | null {
  const v = clamp(num(e?.vignette), 0, 1);
  if (v < 0.001) return null;
  return `radial-gradient(ellipse at center, transparent ${Math.round(70 - v * 35)}%, color-mix(in srgb, black ${Math.round((0.35 + v * 0.5) * 100)}%, transparent) 100%)`;
}

/* ------------------------------------------------------------------ */
/* Zoom keyframes                                                      */
/* ------------------------------------------------------------------ */

const smooth = (p: number) => p * p * (3 - 2 * p);

/** Zoom at `localMs` into a clip (same easing as the render). */
export function zoomAt(
  kfs: ZoomKeyframe[] | undefined,
  localMs: number,
): { scale: number; x: number; y: number } {
  const list = [...(kfs ?? [])].sort((a, b) => a.tMs - b.tMs);
  if (!list.length) return { scale: 1, x: 0.5, y: 0.5 };
  const v = (k: ZoomKeyframe) => ({ scale: k.scale, x: k.x ?? 0.5, y: k.y ?? 0.5 });
  if (localMs <= list[0].tMs) return v(list[0]);
  for (let i = 0; i < list.length - 1; i++) {
    const a = list[i];
    const b = list[i + 1];
    if (localMs < b.tMs) {
      const span = b.tMs - a.tMs;
      const p = span < 1 ? 1 : smooth(clamp((localMs - a.tMs) / span, 0, 1));
      const va = v(a);
      const vb = v(b);
      return {
        scale: va.scale + (vb.scale - va.scale) * p,
        x: va.x + (vb.x - va.x) * p,
        y: va.y + (vb.y - va.y) * p,
      };
    }
  }
  return v(list[list.length - 1]);
}

/** Keyframes for a punch-in at `localMs`: jump to `scale` there and hold for `holdMs`. */
export function punchIn(
  kfs: ZoomKeyframe[] | undefined,
  localMs: number,
  clipMs: number,
  scale = 1.25,
  holdMs = 1500,
): ZoomKeyframe[] {
  const at = Math.round(clamp(localMs, 0, Math.max(0, clipMs - 1)));
  const before = zoomAt(kfs, at);
  const end = Math.min(clipMs, at + holdMs);
  const kept = (kfs ?? []).filter((k) => k.tMs < at - 40 || k.tMs > end + 40);
  const added: ZoomKeyframe[] = [
    { tMs: Math.max(0, at - 33), scale: f3(before.scale) },
    { tMs: at, scale },
  ];
  if (end < clipMs - 40) added.push({ tMs: end, scale }, { tMs: Math.min(clipMs, end + 33), scale: f3(before.scale) });
  return [...kept, ...added].sort((a, b) => a.tMs - b.tMs);
}

/** A slow push-in over the whole clip. */
export const pushIn = (clipMs: number, scale = 1.15): ZoomKeyframe[] => [
  { tMs: 0, scale: 1 },
  { tMs: Math.max(1, Math.round(clipMs)), scale },
];

/* ------------------------------------------------------------------ */
/* Speed                                                               */
/* ------------------------------------------------------------------ */

export const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4] as const;

/** Source time (ms in the take) at output `ms` inside an A-roll clip, its speed applied. */
export function arollSrcAt(c: ArollClip, ms: number): number {
  return Math.round(c.srcInMs + (ms - c.atMs) * clipSpeed(c));
}

/* ------------------------------------------------------------------ */
/* Cut transitions                                                     */
/* ------------------------------------------------------------------ */

/** Transition into `clip` (its own, else the timeline default); null = hard cut. */
export function transitionInto(
  t: Pick<Timeline, 'transitions'>,
  clip: Pick<ArollClip, 'transitionIn'>,
): { type: Exclude<CutTransitionType, 'cut'>; durMs: number } | null {
  const tr: CutTransition | undefined = clip.transitionIn ?? t.transitions?.default;
  if (!tr || tr.type === 'cut') return null;
  return {
    type: tr.type,
    durMs: tr.durMs ?? (tr.type === 'whip' ? 250 : CUT_TRANSITION_DEFAULT_MS),
  };
}

/** The cuts of a timeline: where clip `i` meets clip `i + 1` back to back. */
export function cutsOf(t: Timeline): { atMs: number; into: ArollClip; index: number }[] {
  const order = [...t.aroll].sort((a, b) => a.atMs - b.atMs);
  const out: { atMs: number; into: ArollClip; index: number }[] = [];
  for (let i = 1; i < order.length; i++) {
    const prev = order[i - 1];
    if (prev.atMs + arollDurMs(prev) === order[i].atMs)
      out.push({ atMs: order[i].atMs, into: order[i], index: i });
  }
  return out;
}

/** The cut transition playing at `ms`: its type and progress 0..1 (0.5 = the cut itself). */
export function transitionAt(
  t: Timeline,
  ms: number,
): { type: Exclude<CutTransitionType, 'cut'>; p: number } | null {
  for (const cut of cutsOf(t)) {
    const tr = transitionInto(t, cut.into);
    if (!tr) continue;
    const h = tr.durMs / 2;
    if (ms >= cut.atMs - h && ms < cut.atMs + h)
      return { type: tr.type, p: clamp((ms - (cut.atMs - h)) / tr.durMs, 0, 1) };
  }
  return null;
}

export interface TransitionLook {
  /** Applied to the picture that is showing (outgoing before the cut, incoming after). */
  transform?: string;
  filter?: string;
  clipPath?: string;
  opacity?: number;
  /** Colour wash over the frame (dip to black / white). */
  wash?: { color: 'black' | 'white'; opacity: number };
}

/**
 * How the preview shows a transition at progress p (0..1). The browser shows one take at a time,
 * so the first half animates the outgoing picture out and the second half the incoming one in.
 */
export function transitionLook(type: CutTransitionType, p: number): TransitionLook {
  const out = p < 0.5;
  const q = out ? p * 2 : (p - 0.5) * 2; // 0..1 within the half
  const peak = 1 - Math.abs(2 * p - 1); // 0 → 1 (at the cut) → 0
  const slide = (axis: 'X' | 'Y', sign: number) =>
    out
      ? `translate${axis}(${f3(-sign * q * 50)}%)`
      : `translate${axis}(${f3(sign * (1 - q) * 50)}%)`;
  switch (type) {
    case 'cut':
      return {};
    case 'crossfade':
    case 'dissolve':
      return { opacity: f3(1 - peak * 0.55) };
    case 'dip_black':
      return { wash: { color: 'black', opacity: f3(peak) } };
    case 'dip_white':
      return { wash: { color: 'white', opacity: f3(peak) } };
    case 'slide_left':
      return { transform: slide('X', 1) };
    case 'slide_right':
      return { transform: slide('X', -1) };
    case 'slide_up':
      return { transform: slide('Y', 1) };
    case 'slide_down':
      return { transform: slide('Y', -1) };
    case 'wipe_left':
      return out ? {} : { clipPath: `inset(0 ${f3((1 - q) * 100)}% 0 0)` };
    case 'wipe_right':
      return out ? {} : { clipPath: `inset(0 0 0 ${f3((1 - q) * 100)}%)` };
    case 'wipe_up':
      return out ? {} : { clipPath: `inset(${f3((1 - q) * 100)}% 0 0 0)` };
    case 'wipe_down':
      return out ? {} : { clipPath: `inset(0 0 ${f3((1 - q) * 100)}% 0)` };
    case 'circle':
      return out ? {} : { clipPath: `circle(${f3(q * 75)}% at 50% 50%)` };
    case 'zoom':
      return { transform: `scale(${f3(1 + peak * 0.35)})`, opacity: f3(1 - peak * 0.3) };
    case 'whip':
      return { transform: slide('X', 1), filter: `blur(${f3(peak * 2.5)}cqmin)` };
    case 'blur':
      return { filter: `blur(${f3(peak * 2)}cqmin)` };
    case 'pixelize':
      return { filter: `blur(${f3(peak * 1.2)}cqmin) contrast(${f3(1 + peak * 0.4)})` };
    case 'radial':
      return out ? {} : { clipPath: `polygon(50% 50%, 50% 0%, ${radialPoints(q)})` };
  }
}

/** Clock-wipe polygon points for the radial transition (q = 0..1 of a full turn). */
function radialPoints(q: number): string {
  const pts: string[] = [];
  const steps = 24;
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * q * Math.PI * 2;
    pts.push(`${f3(50 + Math.sin(a) * 75)}% ${f3(50 - Math.cos(a) * 75)}%`);
  }
  return pts.join(', ');
}
