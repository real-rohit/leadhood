import { VIDEO, withAlpha } from './palette';
import { FAMILY_IDS, PRESETS } from './presets';
import type { BasePresetId, CaptionPalette, CaptionPreset, LookId, PresetId } from './types';

/**
 * The caption style catalog: every animation family (presets.ts) in every look below, so
 * 22 families × 10 looks = 220 styles. A style id is the family (`pop`, its own classic look)
 * or `family__look` (`pop__sunset`). Every colour is a design token (palette.ts); a brand
 * palette or `captions.options.colors` still recolours any style on top.
 */
export const CAPTION_LOOKS: Record<LookId, Partial<CaptionPalette>> = {
  classic: {},
  sunset: { text: VIDEO.captionCream, active: VIDEO.captionOrange, emphasis: VIDEO.captionRed, stroke: VIDEO.captionInk },
  electric: { text: VIDEO.captionText, active: VIDEO.captionSky, emphasis: VIDEO.captionViolet, stroke: VIDEO.captionInk },
  lime: { text: VIDEO.captionText, active: VIDEO.captionLime, emphasis: VIDEO.captionMint, stroke: VIDEO.captionInk },
  candy: { text: VIDEO.captionText, active: VIDEO.captionHot, emphasis: VIDEO.captionViolet, stroke: VIDEO.captionInk },
  gold: { text: VIDEO.captionCream, active: VIDEO.captionGold, emphasis: VIDEO.captionActive, stroke: VIDEO.captionInk },
  mint: { text: VIDEO.captionText, active: VIDEO.captionMint, emphasis: VIDEO.captionSky, stroke: VIDEO.captionInk },
  coral: { text: VIDEO.captionText, active: VIDEO.captionCoral, emphasis: VIDEO.captionActive, stroke: VIDEO.captionInk },
  mono: { text: VIDEO.captionCream, active: VIDEO.captionText, emphasis: VIDEO.captionGold, stroke: VIDEO.captionInk },
  paper: {
    text: VIDEO.captionInk,
    active: VIDEO.captionRed,
    emphasis: VIDEO.brandPrimary,
    stroke: VIDEO.captionCream,
    box: withAlpha(VIDEO.captionCream, 0.92),
  },
};

export const LOOK_IDS = Object.keys(CAPTION_LOOKS) as LookId[];
export { FAMILY_IDS };

export function styleIdOf(family: BasePresetId, look: LookId): PresetId {
  return look === 'classic' ? family : `${family}__${look}`;
}

/** Every style id, family by family (classic look first). */
export const CAPTION_STYLE_IDS: PresetId[] = FAMILY_IDS.flatMap((f) => LOOK_IDS.map((l) => styleIdOf(f, l)));

/** `pop__sunset` → { family: 'pop', look: 'sunset' }; null for an id that is not in the catalog. */
export function parseStyleId(id: string): { family: BasePresetId; look: LookId } | null {
  const [family, look = 'classic', extra] = id.split('__');
  if (extra !== undefined) return null;
  if (!(family in PRESETS) || !(look in CAPTION_LOOKS)) return null;
  return { family: family as BasePresetId, look: look as LookId };
}

/** The full preset for a style id (call presetIdFor first for ids from outside). */
export function getPreset(id: PresetId): CaptionPreset {
  const parsed = parseStyleId(id) ?? { family: 'pop' as const, look: 'classic' as const };
  const base = PRESETS[parsed.family];
  if (parsed.look === 'classic') return base;
  return { ...base, id: styleIdOf(parsed.family, parsed.look), look: parsed.look, colors: { ...base.colors, ...CAPTION_LOOKS[parsed.look] } };
}

/** Old caption style ids (videos module) map onto the new styles. */
const ALIASES: Record<string, PresetId> = {
  bold_pop: 'pop',
  clean_line: 'minimal',
  word_pop: 'pop',
  bold: 'hormozi',
  clean: 'minimal',
  slam: 'kinetic_slam',
  neon: 'neon_glow',
  emoji: 'emoji_emphasis',
  slide: 'slide_lines',
  boxed: 'boxed_bold',
};

/** Any stored / typed style id → a style id in the catalog (unknown → `pop`). */
export function presetIdFor(styleId: unknown): PresetId {
  if (typeof styleId !== 'string') return 'pop';
  const id = styleId.trim().toLowerCase().replace(/-/g, '_');
  if (parseStyleId(id)) return id.endsWith('__classic') ? id.slice(0, -'__classic'.length) : id;
  return ALIASES[id] ?? 'pop';
}
