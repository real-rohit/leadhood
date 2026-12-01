import { color } from '../../../../theme/tokens.generated';
import type { CaptionPalette } from './types';

/** Caption colours from design/tokens.json (`semantic.video`). Never hard-code colours here. */
export const VIDEO = color.video;

export const DEFAULT_PALETTE: CaptionPalette = {
  text: VIDEO.captionText,
  active: VIDEO.captionActive,
  emphasis: VIDEO.captionEmphasis,
  stroke: VIDEO.captionStroke,
  box: VIDEO.captionBox,
  primary: VIDEO.brandPrimary,
  accent: VIDEO.brandAccent,
};

const HEX6 = /^#[0-9a-f]{6}$/i;
const HEX8 = /^#[0-9a-f]{8}$/i;
const RGBA = /^rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*(,\s*(0|1|0?\.\d+)\s*)?\)$/i;

/** Only plain hex / rgb(a) colours get into the page (they end up inside CSS). */
export function safeColor(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  const v = value.trim();
  return HEX6.test(v) || HEX8.test(v) || RGBA.test(v) ? v : fallback;
}

/** `#rrggbb` + alpha → `#rrggbbaa` (no rgba() string literals in app code). */
export function withAlpha(hex: string, alpha: number): string {
  if (!HEX6.test(hex)) return hex;
  const a = Math.round(Math.max(0, Math.min(1, alpha)) * 255)
    .toString(16)
    .padStart(2, '0');
  return `${hex}${a}`;
}

export function resolvePalette(...layers: (Partial<CaptionPalette> | undefined)[]): CaptionPalette {
  const out = { ...DEFAULT_PALETTE };
  for (const layer of layers) {
    if (!layer) continue;
    for (const key of Object.keys(out) as (keyof CaptionPalette)[]) {
      if (layer[key] !== undefined) out[key] = safeColor(layer[key], out[key]);
    }
  }
  return out;
}
