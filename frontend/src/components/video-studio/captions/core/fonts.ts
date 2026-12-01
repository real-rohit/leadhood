import type { FontDef, FontId } from './types';

/** Indic + emoji fallbacks after every display font, so Hindi words and emoji still render. */
const FALLBACK =
  "'Noto Sans Devanagari Variable', 'Noto Sans Devanagari', 'Noto Sans', 'Noto Color Emoji', 'Liberation Sans', sans-serif";

/**
 * Caption fonts. All SIL Open Font License 1.1 via Fontsource (npm), so the browser preview and
 * the render page load the same files: the editor imports the Fontsource CSS, the render adapter
 * copies the listed woff2 files next to index.html (no CDN at render time).
 * `avgWidth` / `capsWidth` are measured average advance widths (em) used by the line breaker,
 * which must not depend on fonts being loaded (layout is pure and identical everywhere).
 */
export const FONTS: Record<FontId, FontDef> = {
  anton: {
    id: 'anton',
    family: `'Anton', ${FALLBACK}`,
    avgWidth: 0.48,
    capsWidth: 0.52,
    files: [{ family: 'Anton', weight: '400', file: '@fontsource/anton/files/anton-latin-400-normal.woff2' }],
  },
  montserrat: {
    id: 'montserrat',
    family: `'Montserrat', ${FALLBACK}`,
    avgWidth: 0.6,
    capsWidth: 0.74,
    files: [
      { family: 'Montserrat', weight: '700', file: '@fontsource/montserrat/files/montserrat-latin-700-normal.woff2' },
      { family: 'Montserrat', weight: '800', file: '@fontsource/montserrat/files/montserrat-latin-800-normal.woff2' },
      { family: 'Montserrat', weight: '900', file: '@fontsource/montserrat/files/montserrat-latin-900-normal.woff2' },
    ],
  },
  poppins: {
    id: 'poppins',
    family: `'Poppins', ${FALLBACK}`,
    avgWidth: 0.58,
    capsWidth: 0.72,
    files: [
      { family: 'Poppins', weight: '600', file: '@fontsource/poppins/files/poppins-latin-600-normal.woff2' },
      { family: 'Poppins', weight: '800', file: '@fontsource/poppins/files/poppins-latin-800-normal.woff2' },
    ],
  },
  oswald: {
    id: 'oswald',
    family: `'Oswald Variable', 'Oswald', ${FALLBACK}`,
    avgWidth: 0.45,
    capsWidth: 0.5,
    files: [{ family: 'Oswald Variable', weight: '200 700', file: '@fontsource-variable/oswald/files/oswald-latin-wght-normal.woff2' }],
  },
  noto: {
    id: 'noto',
    family: FALLBACK,
    avgWidth: 0.56,
    capsWidth: 0.68,
    files: [],
  },
};

export const FONT_IDS = Object.keys(FONTS) as FontId[];

export function fontFor(id: unknown, fallback: FontId): FontDef {
  return typeof id === 'string' && id in FONTS ? FONTS[id as FontId] : FONTS[fallback];
}
