/**
 * Recolors a dashboard's HTML to the Leadhood palette when it is saved, so what is stored is
 * what the team sees (no runtime rewriting). Each color snaps to the nearest step, by
 * lightness, of the ramp for its hue: blues / teals / violets → navy, greens (incl. emerald) → jade,
 * yellows → gold, oranges → terracotta, reds → brick, pinks → rose, greys → stone.
 * Meaning survives (red stays a red); colors already in the app's palette are kept.
 * Pure white becomes the card color, borders get the app's border color, CSS color words
 * (white, grey, red…) are treated like their hex, and a small base block adds the app's
 * page background and fonts.
 *
 * Opt out per page with <meta name="ventaiq-theme" content="off">.
 */
import {
  DASHBOARD_RAMPS,
  DASHBOARD_FONTS,
  DASHBOARD_SERIES,
  DASHBOARD_THEME,
  THEME_COLORS,
} from './dashboard-theme.generated.js';

type Rgb = [number, number, number];
type RampName = keyof typeof DASHBOARD_RAMPS;

const KEEP = new Set(THEME_COLORS.map((h) => h.toUpperCase()));
// The app has a few pure-white spots, but a dashboard's white panels are cards.
KEEP.delete('#FFFFFF');

function hexToRgb(hex: string): Rgb {
  const h = hex.replace('#', '');
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as Rgb;
}

function toHex([r, g, b]: Rgb): string {
  return `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`.toUpperCase();
}

function hsl([r, g, b]: Rgb): [number, number, number] {
  const R = r / 255;
  const G = g / 255;
  const B = b / 255;
  const max = Math.max(R, G, B);
  const min = Math.min(R, G, B);
  const l = (max + min) / 2;
  const d = max - min;
  if (!d) return [0, 0, l];
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h =
    max === R
      ? (G - B) / d + (G < B ? 6 : 0)
      : max === G
        ? (B - R) / d + 2
        : (R - G) / d + 4;
  h *= 60;
  return [h, s, l];
}

type Step = { rgb: Rgb; l: number; index: number };

const step = (hex: string, index: number): Step => ({
  rgb: hexToRgb(hex),
  l: hsl(hexToRgb(hex))[2],
  index,
});

const RAMP_STEPS = Object.fromEntries(
  (Object.keys(DASHBOARD_RAMPS) as RampName[]).map((name) => [
    name,
    DASHBOARD_RAMPS[name].map((hex, i) => step(hex, i)),
  ]),
) as Record<RampName, Step[]>;
// Greys can also land on the app's own border colors.
RAMP_STEPS.stone.push(
  step(DASHBOARD_THEME.border, 2),
  step(DASHBOARD_THEME.borderStrong, 3),
);

/**
 * Strong mid-tone colors (buttons, badges, chart bars) take the ramp's solid steps, which
 * is what the app uses for primary / success / danger; matching lightness alone would turn
 * a bright blue into a washed-out periwinkle. Navy's ramp sits darker, so it starts at 6.
 */
const SOLID_RANGE: Partial<Record<RampName, [number, number]>> = {
  navy: [6, 7],
  jade: [5, 7],
  brick: [5, 7],
  terracotta: [5, 7],
  gold: [5, 7],
  rose: [5, 7],
};

function family(h: number, s: number, l: number): RampName {
  // Greys, near-white and near-black (text) stay neutral.
  if (s < 0.25 || l > 0.96 || (l < 0.2 && s < 0.6)) return 'stone';
  if (h < 14 || h >= 345) return 'brick';
  if (h < 38) return 'terracotta';
  if (h < 66) return 'gold';
  if (h < 170) return 'jade';
  if (h < 290) return 'navy';
  return 'rose';
}

const cache = new Map<string, Rgb>();

export function themeRgb(rgb: Rgb): Rgb {
  const hex = toHex(rgb);
  if (KEEP.has(hex)) return rgb;
  const hit = cache.get(hex);
  if (hit) return hit;
  const [h, s, l] = hsl(rgb);
  const fam = family(h, s, l);
  let steps = RAMP_STEPS[fam];
  const solid = SOLID_RANGE[fam];
  if (solid && s >= 0.45 && l >= 0.3 && l <= 0.65) {
    steps = steps.filter((x) => x.index >= solid[0] && x.index <= solid[1]);
  }
  let best = steps[0];
  for (const x of steps) {
    if (Math.abs(x.l - l) < Math.abs(best.l - l)) best = x;
  }
  cache.set(hex, best.rgb);
  return best.rgb;
}

function expand(hex: string): string {
  const h = hex.slice(1);
  return h.length === 3 || h.length === 4
    ? h
        .split('')
        .map((c) => c + c)
        .join('')
    : h;
}

function recolorHex(match: string): string {
  const h = expand(match);
  const mapped = toHex(themeRgb(hexToRgb(h)));
  if (h.length === 8) return `${mapped}${h.slice(6, 8).toUpperCase()}`;
  // Keep the author's case style so diffs stay readable.
  return match === match.toLowerCase() ? mapped.toLowerCase() : mapped;
}

const RGB_RE =
  /rgba?\(\s*(\d{1,3}(?:\.\d+)?)\s*,\s*(\d{1,3}(?:\.\d+)?)\s*,\s*(\d{1,3}(?:\.\d+)?)\s*(,\s*[\d.]+%?\s*)?\)/gi;
/** Long hex is safe anywhere (chart configs in JS too) — but not HTML entities like &#128512;. */
const HEX_LONG_RE = /(?<![&\w])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6})\b/g;
/** Short hex (#fff) only inside a CSS value, where it can't be an id like #add. */
const HEX_ANY_RE =
  /(?<![&\w])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})\b/g;
/** A CSS declaration value: `prop: value` ending in ; or } (selectors end in { and are skipped). */
const CSS_DECL_RE = /([-\w]+\s*:\s*)([^;{}]+)(?=[;}])/g;
/** Color attributes on SVG / legacy HTML: fill="#fff". */
const COLOR_ATTR_RE =
  /(\s(?:fill|stroke|stop-color|color|bgcolor)\s*=\s*["'])(#[0-9a-fA-F]{3,8})(?=["'])/gi;

function recolorRgb(
  _m: string,
  r: string,
  g: string,
  b: string,
  alpha?: string,
) {
  const [R, G, B] = themeRgb(
    [r, g, b].map((v) => Math.min(255, Math.round(+v))) as Rgb,
  );
  return alpha
    ? `rgba(${R}, ${G}, ${B}${alpha.replace(/\s+/g, ' ')})`
    : `rgb(${R}, ${G}, ${B})`;
}

/** CSS color words dashboards use; rarer ones are left as they are. */
const NAMED_COLORS: Record<string, string> = {
  white: '#FFFFFF',
  black: '#000000',
  snow: '#FFFAFA',
  ivory: '#FFFFF0',
  ghostwhite: '#F8F8FF',
  whitesmoke: '#F5F5F5',
  aliceblue: '#F0F8FF',
  gainsboro: '#DCDCDC',
  lightgray: '#D3D3D3',
  lightgrey: '#D3D3D3',
  silver: '#C0C0C0',
  darkgray: '#A9A9A9',
  darkgrey: '#A9A9A9',
  gray: '#808080',
  grey: '#808080',
  dimgray: '#696969',
  dimgrey: '#696969',
  red: '#FF0000',
  crimson: '#DC143C',
  tomato: '#FF6347',
  orange: '#FFA500',
  gold: '#FFD700',
  yellow: '#FFFF00',
  green: '#008000',
  limegreen: '#32CD32',
  seagreen: '#2E8B57',
  teal: '#008080',
  blue: '#0000FF',
  royalblue: '#4169E1',
  steelblue: '#4682B4',
  navy: '#000080',
  purple: '#800080',
  pink: '#FFC0CB',
};
const NAMED_RE = new RegExp(
  `(?<![-\\w#.'"/])(${Object.keys(NAMED_COLORS).join('|')})(?![-\\w'"])`,
  'gi',
);
/** Properties whose value is a color (font-family, grid areas and content are never touched). */
const COLOR_PROP_RE =
  /^(--[-\w]+|color|background(-color)?|border(-[a-z]+)*|outline(-color)?|fill|stroke|stop-color|box-shadow|text-shadow|caret-color|accent-color|text-decoration(-color)?|column-rule(-color)?)$/i;
/** Borders, dividers and the custom properties pages name for them (--line, --border). */
const BORDER_PROP_RE =
  /^(border(-[a-z]+)*|outline(-color)?|column-rule(-color)?|--[-\w]*(line|border|divider|rule|stroke|sep)[-\w]*)$/i;

const BORDER_RGB = hexToRgb(DASHBOARD_THEME.border);
const BORDER_L = hsl(BORDER_RGB)[2];

function recolorValue(value: string, prop = ''): string {
  const name = prop.replace(/\s*:\s*$/, '');
  let v = value;
  if (COLOR_PROP_RE.test(name) && !/url\(/i.test(v)) {
    v = v.replace(NAMED_RE, (w: string) => NAMED_COLORS[w.toLowerCase()]);
  }
  v = v.replace(RGB_RE, recolorRgb).replace(HEX_ANY_RE, recolorHex);
  if (BORDER_PROP_RE.test(name)) {
    // A near-invisible line (ivory, pale blue) becomes the app's border.
    v = v.replace(HEX_ANY_RE, (hex: string) => {
      const h = expand(hex);
      if (h.length === 8) return hex;
      return hsl(hexToRgb(h))[2] > BORDER_L
        ? hex === hex.toLowerCase()
          ? DASHBOARD_THEME.border.toLowerCase()
          : DASHBOARD_THEME.border
        : hex;
    });
  }
  return v;
}

/** Markup and scripts: rgb() and long hex only. */
function recolorLoose(text: string): string {
  return text
    .replace(
      COLOR_ATTR_RE,
      (_m, pre: string, hex: string) => `${pre}${recolorHex(hex)}`,
    )
    .replace(RGB_RE, recolorRgb)
    .replace(HEX_LONG_RE, recolorHex);
}

/**
 * Leadhood is light only: a page's dark-mode block would flip it dark on a phone or Mac in
 * dark mode. `(max-width: 0px)` never matches, so the block stays in the file but is off.
 */
const DARK_SCHEME_RE = /\(\s*prefers-color-scheme\s*:\s*dark\s*\)/gi;

/** A stylesheet: only declaration values, never selectors. */
function recolorCss(css: string): string {
  return css
    .replace(DARK_SCHEME_RE, '(max-width: 0px)')
    .replace(
      CSS_DECL_RE,
      (_m, prop: string, value: string) =>
        `${prop}${recolorValue(value, prop)}`,
    );
}

export function themeOptOut(html: string): boolean {
  return /<meta[^>]+name=["']ventaiq-theme["'][^>]+content=["']off["']/i.test(
    html,
  );
}

const BASE_MARK = 'data-ventaiq-theme';
const BASE_RE = new RegExp(
  `<link\\b[^>]*\\s${BASE_MARK}[^>]*>|<style\\b[^>]*\\s${BASE_MARK}[^>]*>[\\s\\S]*?<\\/style>`,
  'gi',
);

/**
 * The app's page background and fonts, added after the page's own styles so equal selectors
 * lose to it. Cards keep their own colors (already themed above).
 */
function themeBase(): string {
  const f = DASHBOARD_FONTS;
  const fam = (name: string) =>
    `family=${name.replace(/ /g, '+')}:wght@400;500;600;700`;
  const href = `https://fonts.googleapis.com/css2?${[f.body, f.heading, f.mono].map(fam).join('&')}&display=swap`;
  const t = DASHBOARD_THEME;
  const css = [
    `html,body{background:${t.pageBackground}}`,
    `body,button,input,select,textarea{font-family:'${f.body}',system-ui,-apple-system,'Segoe UI',sans-serif}`,
    `h1{font-family:'${f.heading}',Georgia,serif;font-weight:600;letter-spacing:-0.01em}`,
    `code,pre,kbd{font-family:'${f.mono}',ui-monospace,monospace}`,
  ].join('');
  return `<link rel="stylesheet" href="${href}" ${BASE_MARK}><style ${BASE_MARK}>${css}</style>`;
}

function withThemeBase(html: string): string {
  const base = themeBase();
  const close = html.search(/<\/head\s*>/i);
  if (close >= 0) return html.slice(0, close) + base + html.slice(close);
  const body = html.match(/<body(\s[^>]*)?>/i);
  if (body && body.index != null) {
    const at = body.index + body[0].length;
    return html.slice(0, at) + base + html.slice(at);
  }
  return base + html;
}

/** The saved form of a dashboard: same HTML, colors moved onto the Leadhood palette. */
export function applyDashboardTheme(source: string): string {
  if (!source || themeOptOut(source)) return source;
  // Saved again: the base block is rebuilt, never stacked.
  const html = source.replace(BASE_RE, '');
  // CSS blocks and style="" attributes get the full treatment; everything else (scripts,
  // chart configs, data attributes) only long hex and rgb() — never "#abc"-style text.
  const CSS_BLOCK =
    /(<style\b[^>]*>)([\s\S]*?)(<\/style>)|(\sstyle\s*=\s*)(["'])([\s\S]*?)\5/gi;
  let out = '';
  let last = 0;
  for (const m of html.matchAll(CSS_BLOCK)) {
    out += recolorLoose(html.slice(last, m.index));
    out +=
      m[1] !== undefined
        ? `${m[1]}${recolorCss(m[2])}${m[3]}`
        : `${m[4]}${m[5]}${recolorInline(m[6])}${m[5]}`;
    last = m.index + m[0].length;
  }
  out += recolorLoose(html.slice(last));
  return withThemeBase(out);
}

/** style="color: white; border: 1px solid #eee" — each declaration with its property. */
function recolorInline(style: string): string {
  return style.replace(
    /([-\w]+\s*:\s*)([^;]+)/g,
    (_m, prop: string, value: string) => `${prop}${recolorValue(value, prop)}`,
  );
}

/** Theme section of the MCP dashboard guide, built from the same tokens. */
export function dashboardThemeGuide(): string {
  const t = DASHBOARD_THEME;
  return [
    'VENTAIQ THEME (use exactly these colors — the app is light only):',
    `- Page background ${t.pageBackground}; cards / panels ${t.card} with a 1px ${t.border} border, 8px radius; subtle fills ${t.subtle}.`,
    `- Text ${t.text}; secondary ${t.textSecondary}; muted / labels ${t.textMuted}.`,
    `- Primary (buttons, active tabs, links, key numbers) ${t.primary}, hover ${t.primaryHover}, soft background ${t.primarySoft}, text on primary ${t.onPrimary}. Sidebars and headers use the light card / page colors, not dark panels.`,
    `- Accent / money (₹ values, highlights) ${t.accent} on ${t.accentSoft}.`,
    `- Status — success ${t.success} on ${t.successSoft}; danger ${t.danger} on ${t.dangerSoft}; warning ${t.warning} on ${t.warningSoft}; info ${t.info} on ${t.infoSoft}.`,
    `- Chart series in this order: ${DASHBOARD_SERIES.join(', ')}.`,
    `- Fonts (Google Fonts): ${DASHBOARD_FONTS.body} for text, ${DASHBOARD_FONTS.heading} for page titles, ${DASHBOARD_FONTS.mono} for numbers / code.`,
    '- On save Leadhood snaps any other color in the HTML to the nearest theme color (blues → navy, greens → jade, yellows → gold, reds → brick, greys → stone; pure white → card; faint borders → the border color) and adds the page background and fonts, so off-palette colors change. Add <meta name="ventaiq-theme" content="off"> only if the page must keep its own colors.',
  ].join('\n');
}
