/**
 * Wallpaper theme, the pure part: what the wallpaper looks like behind each desk region in, CSS
 * variables out. No DOM here (unit-testable, and the hook stays thin).
 *
 * Rules (owner 2026-11-13: "every element picks its colour from the wallpaper and stays clearly
 * visible"):
 *  - Colours are always brand ramp steps (palette in tokens.generated.ts), never the wallpaper's own
 *    pixels: the wallpaper only picks WHICH ramp (its dominant hue → the nearest brand hue) and how
 *    much glass each region needs.
 *  - Every ink on every region's glass is checked with the WCAG ratio against the darkest and the
 *    lightest wallpaper cell behind it (plus a safety margin, the wallpaper keeps moving between
 *    samples): ≥ 4.5:1. If it is not, the glass gets more opaque; if even the most opaque glass is
 *    not enough, the region switches its text tone (light ↔ dark).
 *  - Hysteresis everywhere: a new accent ramp must win clearly twice in a row, glass gets stronger
 *    at once but lighter only after a clear drop, a tone flips back only with room to spare.
 */
import { color, palette } from '@/theme/tokens.generated';
import { contrast, css, hueDistance, inkContrast, mix, oklch, over, rgbaOf, rgbOf, type Rgb, type Rgba } from './color';

export type Tone = 'light' | 'dark';
export const REGIONS = ['dock', 'tray', 'strip', 'widgets', 'agent', 'all'] as const;
export type Region = (typeof REGIONS)[number];
export type RegionSample = { avg: Rgb; darkest: Rgb; lightest: Rgb };
export type WallSample = {
  regions: Partial<Record<Region, RegionSample>>;
  /** Dominant hue (OKLCH degrees) and how colourful it is (0 = grey). */
  hue: number;
  chroma: number;
  /** Mean WCAG luminance of the whole wallpaper. */
  luminance: number;
};

/** The accent can follow these brand ramps (the Fluid and stone wallpapers are made of them). */
export const ACCENT_RAMPS = ['navy', 'gold', 'jade', 'sea', 'rose', 'terracotta'] as const;
export type AccentRamp = (typeof ACCENT_RAMPS)[number];

export type ThemeState = {
  ramp: AccentRamp;
  neutral: boolean;
  pending: { ramp: AccentRamp; count: number } | null;
  tones: Record<Region, Tone>;
  alpha: Record<Region, number>;
};

/** Everything the derivation needs from the tokens, resolved to numbers once. */
export type Kit = {
  ivory: Rgb;
  dusk: Rgb;
  white: Rgb;
  page: Rgb;
  inks: Record<Tone, [Rgba, Rgba, Rgba]>;
  /** Status chips on the widgets (text over its own translucent fill), per tone. */
  chips: Record<Tone, Array<{ ink: Rgba; fill: Rgba }>>;
  ramps: Record<AccentRamp, Rgb[]>;
  /** Hue (OKLCH) of each ramp's middle step. */
  hues: Record<AccentRamp, number>;
};

export function tokenKit(read: (cssVar: string, fallback: string) => string = (_v, f) => f): Kit {
  const d = color.desk;
  const ramps = Object.fromEntries(ACCENT_RAMPS.map((r) => [r, palette[r].map(rgbOf)])) as Record<AccentRamp, Rgb[]>;
  const hues = Object.fromEntries(ACCENT_RAMPS.map((r) => [r, hueOf(ramps[r][5])])) as Record<AccentRamp, number>;
  const ink = (v: string, f: string) => rgbaOf(read(v, f), rgbaOf(f));
  return {
    ivory: rgbOf(read('--color-desk-makrana-base', d.makranaBase)),
    dusk: rgbOf(read('--color-desk-dusk', d.dusk)),
    white: rgbOf(read('--mantine-color-white', color.text.onPrimary)),
    page: rgbOf(read('--color-bg-page', color.bg.page)),
    inks: {
      light: [ink('--color-desk-ink-on-light', d.inkOnLight), ink('--color-desk-ink-on-light-dim', d.inkOnLightDim), ink('--color-desk-ink-on-light-faint', d.inkOnLightFaint)],
      dark: [ink('--color-desk-ink-on-dark', d.inkOnDark), ink('--color-desk-ink-on-dark-dim', d.inkOnDarkDim), ink('--color-desk-ink-on-dark-faint', d.inkOnDarkFaint)],
    },
    chips: {
      light: [],
      dark: [
        [d.onDarkDanger, d.onDarkDangerBg],
        [d.onDarkWarning, d.onDarkWarningBg],
        [d.onDarkCaution, d.onDarkCautionBg],
        [d.onDarkSuccess, d.onDarkSuccessBg],
        [d.onDarkInfo, d.onDarkInfoBg],
      ].map(([i, f]) => ({ ink: rgbaOf(i), fill: rgbaOf(f) })),
    },
    ramps,
    hues,
  };
}

const hueOf = (rgb: Rgb) => oklch(rgb).h;

/** Glass opacity range per region and appearance: [min, max]. Min sits a little under the static design. */
const ALPHA: Record<Region, Record<Tone, [number, number]>> = {
  dock: { light: [0.52, 0.96], dark: [0.44, 0.96] },
  tray: { light: [0.32, 0.96], dark: [0.22, 0.96] },
  strip: { light: [0.48, 0.96], dark: [0.42, 0.96] },
  widgets: { light: [0.72, 0.97], dark: [0.6, 0.97] },
  // the greeting sits on the bare wallpaper: a soft scrim only when it is needed
  agent: { light: [0, 0.9], dark: [0, 0.9] },
  // Launchpad veil over the blurred wallpaper
  all: { light: [0.26, 0.92], dark: [0.3, 0.92] },
};
/** Margins over 4.5:1 (main / dim / faint ink): the sample is coarse and the waves move on. */
const NEED: [number, number, number] = [4.5 * 1.25, 4.5 * 1.15, 4.5 * 1.05];
const STEP = 0.02;

export function initialState(appearance: Tone): ThemeState {
  const tones = Object.fromEntries(REGIONS.map((r) => [r, appearance])) as Record<Region, Tone>;
  const alpha = Object.fromEntries(REGIONS.map((r) => [r, ALPHA[r][appearance][0]])) as Record<Region, number>;
  return { ramp: appearance === 'light' ? 'navy' : 'gold', neutral: true, pending: null, tones, alpha };
}

/** The opaque glass colour for a tone, tinted towards the accent ramp. */
export function tintFor(kit: Kit, ramp: AccentRamp, tone: Tone): Rgb {
  const r = kit.ramps[ramp];
  return tone === 'light' ? mix(kit.ivory, r[1], 0.3) : mix(kit.dusk, r[9], 0.28);
}

/** Lowest WCAG ratio / need over the three inks on glass `g` at `a` over the region's extremes (≥ 1 passes). */
function score(kit: Kit, tone: Tone, g: Rgb, a: number, s: RegionSample, inks = 3, chips = false): number {
  let worst = Infinity;
  for (const bg of [s.darkest, s.lightest, s.avg]) {
    const c = over(g, a, bg);
    kit.inks[tone].slice(0, inks).forEach((ink, i) => {
      worst = Math.min(worst, inkContrast(ink, c) / NEED[i]);
    });
    if (chips) for (const chip of kit.chips[tone]) worst = Math.min(worst, inkContrast(chip.ink, over(chip.fill.rgb, chip.fill.a, c)) / NEED[2]);
  }
  return worst;
}
/** The greeting and the tray only show the main and the dim ink. */
const INKS: Record<Region, number> = { dock: 3, tray: 2, strip: 3, widgets: 3, agent: 2, all: 3 };

/** Smallest glass opacity in range that passes, or null. */
function solve(kit: Kit, tone: Tone, g: Rgb, s: RegionSample, [lo, hi]: [number, number], inks: number, chips: boolean): number | null {
  for (let a = lo; a <= hi + 1e-9; a += STEP) if (score(kit, tone, g, a, s, inks, chips) >= 1) return Math.round(a * 100) / 100;
  return null;
}

function pickRamp(kit: Kit, sample: WallSample, appearance: Tone, prev: ThemeState): Pick<ThemeState, 'ramp' | 'neutral' | 'pending'> {
  // grey wallpaper: the appearance's own accent (light: navy, dark: gold); enter < 0.025, leave > 0.04
  const neutral = prev.neutral ? sample.chroma < 0.04 : sample.chroma < 0.025;
  if (neutral) return { ramp: appearance === 'light' ? 'navy' : 'gold', neutral: true, pending: null };
  let best: AccentRamp = prev.ramp;
  let bestD = Infinity;
  for (const r of ACCENT_RAMPS) {
    const d = hueDistance(kit.hues[r], sample.hue);
    if (d < bestD) {
      bestD = d;
      best = r;
    }
  }
  if (prev.neutral) return { ramp: best, neutral: false, pending: null };
  if (best === prev.ramp) return { ramp: prev.ramp, neutral: false, pending: null };
  // must be clearly nearer (15°) and stay so for two samples in a row
  if (hueDistance(kit.hues[prev.ramp], sample.hue) - bestD < 15) return { ramp: prev.ramp, neutral: false, pending: null };
  const count = prev.pending?.ramp === best ? prev.pending.count + 1 : 1;
  if (count >= 2) return { ramp: best, neutral: false, pending: null };
  return { ramp: prev.ramp, neutral: false, pending: { ramp: best, count } };
}

/** First ramp step from `from` towards `dir` that keeps `need`:1 against every background. */
function stepFor(ramp: Rgb[], from: number, dir: 1 | -1, need: number, against: Rgb[]): number {
  for (let i = from; i >= 0 && i <= 9; i += dir) if (against.every((b) => contrast(ramp[i], b) >= need)) return i;
  return dir === 1 ? 9 : 0;
}

export type Derived = { state: ThemeState; vars: Record<string, string>; report: Record<string, number> };

export function derive(kit: Kit, sample: WallSample, appearance: Tone, prev: ThemeState = initialState(appearance)): Derived {
  const pick = pickRamp(kit, sample, appearance, prev);
  const ramp = kit.ramps[pick.ramp];
  const tones = { ...prev.tones };
  const alpha = { ...prev.alpha };
  const vars: Record<string, string> = {};
  const report: Record<string, number> = {};

  for (const region of REGIONS) {
    const s = sample.regions[region];
    if (!s) continue;
    const other: Tone = appearance === 'light' ? 'dark' : 'light';
    const own = solve(kit, appearance, tintFor(kit, pick.ramp, appearance), s, ALPHA[region][appearance], INKS[region], region === 'widgets');
    let tone: Tone = appearance;
    let a: number;
    if (own !== null && (prev.tones[region] === appearance || own <= ALPHA[region][appearance][1] - 0.1)) {
      a = own;
    } else {
      // switch the text tone only when the own tone cannot make it (or, coming back, with room to spare)
      const flipped = solve(kit, other, tintFor(kit, pick.ramp, other), s, ALPHA[region][other], INKS[region], region === 'widgets');
      if (flipped !== null) {
        tone = other;
        a = flipped;
      } else {
        a = own ?? ALPHA[region][appearance][1];
      }
    }
    // hysteresis: stronger at once, lighter only after a clear drop
    if (tone === prev.tones[region] && a < prev.alpha[region] && prev.alpha[region] - a < 0.06) a = prev.alpha[region];
    tones[region] = tone;
    alpha[region] = a;
    const g = tintFor(kit, pick.ramp, tone);
    const [ink, dim, faint] = kit.inks[tone];
    report[region] = Math.round(score(kit, tone, g, a, s, INKS[region], region === 'widgets') * 4.5 * 100) / 100;
    if (region === 'all') {
      vars['--vqt-veil'] = css(g, a);
      // the veil may flip tone (a dark wallpaper under light appearance): Launchpad then needs its ink
      vars['--vqt-veil-ink'] = css(ink.rgb, ink.a);
      vars['--vqt-veil-ink-dim'] = css(dim.rgb, dim.a);
      vars['--vqt-veil-ink-faint'] = css(faint.rgb, faint.a);
      vars['--vqt-veil-halo'] = tone === 'light' ? css(kit.white, 0.8) : css(kit.inks.light[0].rgb, 0.5);
      continue;
    }
    if (region === 'agent') {
      vars['--vqt-agent-scrim'] = css(g, a);
      vars['--vqt-agent-glass'] = css(g, Math.max(a, ALPHA.widgets[tone][0] - 0.06));
    } else {
      vars[`--vqt-${region}-glass`] = css(g, a);
    }
    if (region === 'dock') vars['--vqt-dock-strong'] = css(g, Math.max(0.88, Math.min(0.97, a + 0.3)));
    vars[`--vqt-${region}-ink`] = css(ink.rgb, ink.a);
    vars[`--vqt-${region}-ink-dim`] = css(dim.rgb, dim.a);
    vars[`--vqt-${region}-ink-faint`] = css(faint.rgb, faint.a);
  }

  // Accent on the desk glass (focus rings, drop targets, selection), checked on the dock's glass.
  const tone = appearance;
  const tint = tintFor(kit, pick.ramp, tone);
  const dockS = sample.regions.dock ?? sample.regions.all;
  const behind = dockS ? [over(tint, alpha.dock, dockS.avg), over(tint, alpha.dock, dockS.darkest), over(tint, alpha.dock, dockS.lightest)] : [tint];
  const accentI = tone === 'light' ? stepFor(ramp, 5, 1, 3, behind) : stepFor(ramp, 3, -1, 3, behind);
  const accentInkI = tone === 'light' ? stepFor(ramp, 6, 1, 4.5, behind) : stepFor(ramp, 2, -1, 4.5, behind);
  const accent = ramp[accentI];
  const onAccent = contrast(kit.white, accent) >= contrast(kit.inks.light[0].rgb, accent) ? kit.white : kit.inks.light[0].rgb;
  vars['--vqt-accent'] = css(accent);
  vars['--vqt-accent-ink'] = css(ramp[accentInkI]);
  vars['--vqt-accent-contrast'] = css(onAccent);
  vars['--vqt-tint'] = css(tint);
  vars['--vqt-glass-strong'] = css(tint, tone === 'light' ? 0.94 : 0.92);
  vars['--vqt-hairline'] = tone === 'light' ? css(ramp[9], 0.13) : css(ramp[1], 0.17);
  vars['--vqt-selection'] = tone === 'light' ? css(ramp[2], 0.75) : css(ramp[7], 0.8);
  vars['--vqt-orb-glow'] = tone === 'light' ? css(ramp[3], 0.5) : css(ramp[4], 0.55);
  report.accent = Math.round(Math.min(...behind.map((b) => contrast(accent, b))) * 100) / 100;

  // App windows: the Mantine primary from the same ramp, at the first step (6 or darker) that keeps
  // white on it and it on the page ≥ 4.5:1.
  const filled = stepFor(ramp, 6, 1, 4.5, [kit.white, kit.page]);
  for (let i = 0; i < 10; i++) vars[`--vqt-p${i}`] = css(i < 6 ? ramp[i] : ramp[Math.min(9, filled + i - 6)]);
  vars['--vqt-p-filled'] = css(ramp[filled]);
  vars['--vqt-p-hover'] = css(ramp[Math.min(9, filled + 1)]);
  vars['--vqt-p-contrast'] = css(kit.white);
  report.primaryOnWhite = Math.round(contrast(ramp[filled], kit.white) * 100) / 100;
  report.primaryOnPage = Math.round(contrast(ramp[filled], kit.page) * 100) / 100;

  return { state: { ramp: pick.ramp, neutral: pick.neutral, pending: pick.pending, tones, alpha }, vars, report };
}

/** Every variable the theme writes, with the token it starts from (registered as animatable colours). */
export function registeredVars(kit: Kit, appearance: Tone): Record<string, string> {
  const navy = kit.ramps.navy;
  const t = tintFor(kit, 'navy', appearance);
  const [ink, dim, faint] = kit.inks[appearance];
  const out: Record<string, string> = {
    '--vqt-accent': css(navy[6]),
    '--vqt-accent-ink': css(navy[7]),
    '--vqt-accent-contrast': css(kit.white),
    '--vqt-tint': css(t),
    '--vqt-glass-strong': css(t, 0.92),
    '--vqt-hairline': css(navy[9], 0.12),
    '--vqt-selection': css(navy[2], 0.75),
    '--vqt-orb-glow': css(navy[3], 0.5),
    '--vqt-veil': css(t, 0.3),
    '--vqt-veil-halo': appearance === 'light' ? css(kit.white, 0.8) : css(kit.inks.light[0].rgb, 0.5),
    '--vqt-agent-scrim': css(t, 0),
    '--vqt-agent-glass': css(t, 0.7),
    '--vqt-dock-strong': css(t, 0.9),
    '--vqt-p-filled': css(navy[6]),
    '--vqt-p-hover': css(navy[7]),
    '--vqt-p-contrast': css(kit.white),
  };
  for (let i = 0; i < 10; i++) out[`--vqt-p${i}`] = css(navy[i]);
  for (const r of ['dock', 'tray', 'strip', 'widgets'] as const) out[`--vqt-${r}-glass`] = css(t, 0.7);
  for (const r of ['dock', 'tray', 'strip', 'widgets', 'agent', 'veil'] as const) {
    out[`--vqt-${r}-ink`] = css(ink.rgb, ink.a);
    out[`--vqt-${r}-ink-dim`] = css(dim.rgb, dim.a);
    out[`--vqt-${r}-ink-faint`] = css(faint.rgb, faint.a);
  }
  return out;
}
