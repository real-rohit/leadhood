import type { SiteTheme } from './site-blocks.util.js';

/**
 * G3.2: a website that looks like the business. Brand colours come from the logo's own pixels;
 * the style comes from the industry. Pure functions: the service only reads the logo.
 */

type Rgb = [number, number, number];

export interface LogoPalette {
  /** Main brand colour, darkened if needed so white button text stays readable. */
  primaryColor: string;
  /** A second colour from the logo with a clearly different hue, if it has one. */
  accentColor: string | null;
  /** Black/white/grey logo: no brand colour to take. */
  monochrome: boolean;
}

function hex([r, g, b]: Rgb): string {
  return `#${[r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
}

function hsl([r, g, b]: Rgb): { h: number; s: number; l: number } {
  const [rn, gn, bn] = [r / 255, g / 255, b / 255];
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h =
    max === rn
      ? ((gn - bn) / d + (gn < bn ? 6 : 0)) * 60
      : max === gn
        ? ((bn - rn) / d + 2) * 60
        : ((rn - gn) / d + 4) * 60;
  return { h, s, l };
}

function luminance([r, g, b]: Rgb): number {
  const lin = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/** WCAG contrast ratio between a colour and white. */
export function contrastWithWhite(color: Rgb): number {
  return 1.05 / (luminance(color) + 0.05);
}

/** Darken until white text on it reads well (WCAG AA for normal text). */
function readableOnWhiteText(color: Rgb): Rgb {
  let c = color;
  for (let i = 0; i < 20 && contrastWithWhite(c) < 4.5; i++) {
    c = [c[0] * 0.92, c[1] * 0.92, c[2] * 0.92];
  }
  return c;
}

function hueGap(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

/**
 * Brand colours from a logo's RGBA pixels (a small thumbnail is plenty). Transparent pixels,
 * near-white backgrounds and greys are ignored when looking for the brand colour.
 */
export function paletteFromPixels(rgba: Uint8Array): LogoPalette | null {
  const buckets = new Map<number, { n: number; sum: Rgb }>();
  let darkN = 0;
  const darkSum: Rgb = [0, 0, 0];
  for (let i = 0; i + 3 < rgba.length; i += 4) {
    if (rgba[i + 3] < 128) continue;
    const px: Rgb = [rgba[i], rgba[i + 1], rgba[i + 2]];
    const { s, l } = hsl(px);
    if (l < 0.35 && s < 0.25) {
      darkN += 1;
      darkSum[0] += px[0];
      darkSum[1] += px[1];
      darkSum[2] += px[2];
    }
    if (s < 0.25 || l < 0.12 || l > 0.9) continue;
    // 8 levels per channel: similar shades fall in one bucket.
    const key = ((px[0] >> 5) << 6) | ((px[1] >> 5) << 3) | (px[2] >> 5);
    const b = buckets.get(key) ?? { n: 0, sum: [0, 0, 0] as Rgb };
    b.n += 1;
    b.sum[0] += px[0];
    b.sum[1] += px[1];
    b.sum[2] += px[2];
    buckets.set(key, b);
  }
  const ranked = [...buckets.values()]
    .map((b) => ({ n: b.n, rgb: b.sum.map((v) => v / b.n) as Rgb }))
    .sort((a, b) => b.n - a.n);
  const colourful = ranked.reduce((sum, b) => sum + b.n, 0);

  // Too few coloured pixels to call it a brand colour (a black or grey logo).
  if (colourful < 12) {
    if (!darkN) return null;
    const dark = darkSum.map((v) => v / darkN) as Rgb;
    return {
      primaryColor: hex(readableOnWhiteText(dark)),
      accentColor: null,
      monochrome: true,
    };
  }
  const primary = ranked[0].rgb;
  const primaryHue = hsl(primary).h;
  const accent = ranked
    .slice(1)
    .find(
      (b) => b.n >= colourful * 0.05 && hueGap(hsl(b.rgb).h, primaryHue) >= 30,
    );
  return {
    primaryColor: hex(readableOnWhiteText(primary)),
    accentColor: accent ? hex(accent.rgb) : null,
    monochrome: false,
  };
}

const INDUSTRY_STYLES: { style: SiteTheme; words: RegExp }[] = [
  {
    style: 'luxe',
    words:
      /\b(marble|granite|quartz|onyx|stone|slab|jewel+e?ry|jeweller|gold|diamond|luxury|premium|interior)/i,
  },
  {
    style: 'industrial',
    words:
      /\b(factory|manufactur|construction|builder|steel|metal|machin|engineering|fabricat|cement|concrete|brick|timber|plywood|hardware|logistic|transport|industrial|tiles?)\b/i,
  },
  {
    style: 'heritage',
    words:
      /\b(sweets?|mithai|bakery|restaurant|cafe|food|catering|dhaba|handicraft|handloom|textile|saree|craft|ayurved|heritage|traditional|furniture)/i,
  },
  {
    style: 'elegant',
    words:
      /\b(salon|beauty|bridal|makeup|spa|boutique|fashion|wedding|event|photograph|decor)/i,
  },
  {
    style: 'fresh',
    words:
      /\b(clinic|doctor|dental|health|pharma|organic|farm|agri|nursery|garden|yoga|fitness|gym|school|tuition|coaching)/i,
  },
  {
    style: 'studio',
    words:
      /\b(architect|design studio|designer|agency|studio|real estate|realty)/i,
  },
  {
    style: 'modern',
    words:
      /\b(software|saas|tech|it services|digital|app|startup|electronics|mobile|solar)/i,
  },
];

/** The style that suits the business: its industry first, then its description, then its name. */
export function suggestStyle(
  industry: string | null,
  description: string | null,
  name: string | null = null,
): SiteTheme {
  for (const text of [industry, description, name]) {
    if (!text) continue;
    const hit = INDUSTRY_STYLES.find((s) => s.words.test(text));
    if (hit) return hit.style;
  }
  return 'classic';
}
