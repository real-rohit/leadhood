/**
 * Colour maths for the wallpaper theme: sRGB parsing, WCAG luminance / contrast, alpha compositing
 * and OKLab / OKLCH (for hue). Colours are [r, g, b] in 0–1. No colour values live here: every
 * colour comes from the design tokens (tokens.generated.ts) or from the wallpaper itself.
 */
export type Rgb = [number, number, number];
/** A colour with its alpha (inks like "ivory at 78 %"). */
export type Rgba = { rgb: Rgb; a: number };

const HEX = /^#?([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const FUNC = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i;

/** Parse `#rgb`, `#rrggbb`, `#rrggbbaa`, `rgb()` / `rgba()`; null when it is none of those. */
export function parseColor(value: string): Rgba | null {
  const v = value.trim();
  const h = v.match(HEX);
  if (h) {
    let s = h[1];
    if (s.length === 3) s = s.split('').map((c) => c + c).join('');
    const n = (i: number) => parseInt(s.slice(i, i + 2), 16) / 255;
    return { rgb: [n(0), n(2), n(4)], a: s.length === 8 ? n(6) : 1 };
  }
  const f = v.match(FUNC);
  if (f) {
    const alpha = f[4] === undefined ? 1 : f[4].endsWith('%') ? parseFloat(f[4]) / 100 : Number(f[4]);
    return { rgb: [Number(f[1]) / 255, Number(f[2]) / 255, Number(f[3]) / 255], a: alpha };
  }
  return null;
}

/** Parse, or the fallback for anything unreadable. */
export function rgbaOf(value: string, fallback: Rgba = { rgb: [0, 0, 0], a: 1 }): Rgba {
  return parseColor(value) ?? fallback;
}
export const rgbOf = (value: string): Rgb => rgbaOf(value).rgb;

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** CSS text for a colour: `#rrggbb` when opaque, `rgb(r g b / a)` otherwise. */
export function css(rgb: Rgb, a = 1): string {
  const [r, g, b] = rgb.map((c) => Math.round(clamp01(c) * 255));
  if (a >= 0.999) return `#${[r, g, b].map((c) => c.toString(16).padStart(2, '0')).join('')}`;
  // eslint-disable-next-line no-restricted-syntax -- serialises a colour computed from the tokens / wallpaper, not a literal
  return `rgb(${r} ${g} ${b} / ${Math.round(clamp01(a) * 1000) / 1000})`;
}

export const mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
/** `fg` at alpha `a` painted over the opaque `bg`. */
export const over = (fg: Rgb, a: number, bg: Rgb): Rgb => mix(bg, fg, a);

const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
/** WCAG 2 relative luminance. */
export const luminance = ([r, g, b]: Rgb) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
/** WCAG 2 contrast ratio (1–21). */
export function contrast(a: Rgb, b: Rgb): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
/** Contrast of an ink (with its alpha) over an opaque background. */
export const inkContrast = (ink: Rgba, bg: Rgb) => contrast(over(ink.rgb, ink.a, bg), bg);

/** OKLab (Björn Ottosson). */
export function oklab([r, g, b]: Rgb): [number, number, number] {
  const R = lin(r), G = lin(g), B = lin(b);
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

/** OKLCH: lightness 0–1, chroma (≈0–0.37), hue in degrees. */
export function oklch(rgb: Rgb): { l: number; c: number; h: number } {
  const [l, a, b] = oklab(rgb);
  const h = (Math.atan2(b, a) * 180) / Math.PI;
  return { l, c: Math.hypot(a, b), h: h < 0 ? h + 360 : h };
}

/** Shortest distance between two hues (degrees). */
export function hueDistance(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}
