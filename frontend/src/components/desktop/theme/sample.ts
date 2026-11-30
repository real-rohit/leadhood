/**
 * Wallpaper theme, the sampling part: a coarse colour grid of the wallpaper (top row first) and the
 * colours behind each desk region.
 *  - Fluid: its palette tokens (fluidMeshGrid; the drifting fields stay within that palette).
 *  - Stone wallpapers (dusk, makrana, jade, sandstone, galaxy): computed once from the same token
 *    colours and gradient geometry as their SVG (Wallpaper.tsx recipe), without rasterising it.
 */
import { color } from '@/theme/tokens.generated';
import type { WallpaperId } from '../look';
import { luminance, mix, oklab, oklch, rgbaOf, type Rgb } from './color';
import type { Region, RegionSample, WallSample } from './derive';

export type Grid = {
  w: number;
  h: number;
  /** mean colour per cell, top row first */
  cells: Rgb[];
  /** darkest and lightest pixel per cell (= the cell itself on a computed wallpaper) */
  peaks: Array<[Rgb, Rgb]>;
  /** thin features (veins, flecks) the bare text may sit on */
  fine: Rgb[];
  /** the backdrop the colours move over (Fluid), weighed less for the dominant hue */
  base?: Rgb;
};

export const GRID_W = 16;
export const GRID_H = 10;

/** How much finer the live frame is read than the grid (64×40 → 16×10): thin swirls are not missed. */
const D = color.desk;
const rgba = (v: string) => rgbaOf(v);
/** Paint a token colour (with its own alpha) at strength `k` over `bg`. */
const paint = (bg: Rgb, value: string, k: number): Rgb => {
  const c = rgba(value);
  return mix(bg, c.rgb, Math.max(0, Math.min(1, c.a * k)));
};

type Recipe = { base: string; mid: string; glowA: string; glowB: string; glowBOpacity: number; cloud: string; vignette: string; vein: string; veinFine: string; veinOpacity: number; flecks?: string };

/** The same colours as Wallpaper.tsx `recipe()` (token values, resolved). */
function recipe(id: Exclude<WallpaperId, 'fluid'>): Recipe {
  switch (id) {
    case 'makrana':
      return { base: D.makranaBase, mid: D.makranaShade, glowA: D.makranaBase, glowB: D.makranaGold, glowBOpacity: 0.35, cloud: D.makranaShade, vignette: D.makranaShade, vein: D.makranaVein, veinFine: D.makranaGold, veinOpacity: 0.42 };
    case 'jade':
      return { base: D.jadeBase, mid: D.jadeMid, glowA: D.jadeMid, glowB: D.glowWarm, glowBOpacity: 0.6, cloud: D.jadeMid, vignette: D.dusk, vein: D.jadeVein, veinFine: D.vein, veinOpacity: 0.38 };
    case 'sandstone':
      return { base: D.sandBase, mid: D.sandMid, glowA: D.sandMid, glowB: D.glowWarm, glowBOpacity: 0.7, cloud: D.sandMid, vignette: D.dusk, vein: D.sandVein, veinFine: D.veinBright, veinOpacity: 0.34 };
    case 'galaxy':
      return { base: D.galaxyBase, mid: D.galaxyMid, glowA: D.galaxyMid, glowB: D.navyGlow, glowBOpacity: 0.8, cloud: D.galaxyMid, vignette: D.dusk, vein: D.vein, veinFine: D.veinBright, veinOpacity: 0.07, flecks: D.galaxyFleck };
    default:
      return { base: D.dusk, mid: D.navy, glowA: D.navyGlow, glowB: D.glowWarm, glowBOpacity: 0.55, cloud: D.navyMid, vignette: D.dusk, vein: D.vein, veinFine: D.veinBright, veinOpacity: 0.3 };
  }
}

/** A radial gradient's coverage (1 at the centre → 0 at radius r), in the SVG's 1600×1000 box. */
function radial(x: number, y: number, cx: number, cy: number, r: number) {
  const dx = (x - cx) * 1.6;
  const dy = y - cy;
  return Math.max(0, 1 - Math.hypot(dx, dy) / (r * 1.6));
}

/** A stone wallpaper as a grid, from its tokens (the SVG layers in order, noise as its average). */
export function stoneGrid(id: Exclude<WallpaperId, 'fluid'>, w = GRID_W, h = GRID_H): Grid {
  const r = recipe(id);
  const base = rgba(r.base).rgb;
  const mid = rgba(r.mid).rgb;
  const cells: Rgb[] = [];
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const x = (i + 0.5) / w;
      const y = (j + 0.5) / h;
      // diagonal base → mid (0.55) → base
      const t = (x * 1600 + y * 1000) / 2600;
      let c = t < 0.55 ? mix(base, mid, t / 0.55) : mix(mid, base, (t - 0.55) / 0.45);
      c = paint(c, r.cloud, 0.55 * 0.2); // cloud noise: ~20 % coverage on average
      c = paint(c, r.glowA, 0.7 * radial(x, y, 0.82, 0.12, 0.75));
      c = paint(c, r.glowB, r.glowBOpacity * radial(x, y, 0.14, 0.96, 0.6));
      const v = 1 - radial(x, y, 0.5, 0.45, 0.85);
      c = paint(c, r.vignette, 0.55 * Math.max(0, (v - 0.45) / 0.55));
      cells.push(c);
    }
  }
  // Veins and flecks are thin; glass blurs them away, but bare text (the greeting) can sit on one.
  const fine = [rgba(r.vein).rgb, rgba(r.veinFine).rgb].map((v) => mix(mid, v, r.veinOpacity));
  if (r.flecks) fine.push(mix(base, rgba(r.flecks).rgb, 0.6));
  return { w, h, cells, peaks: cells.map((c) => [c, c] as [Rgb, Rgb]), fine };
}

/** The colour Fluid's waves move over. */
export const fluidBase = (appearance: 'light' | 'dark'): Rgb => rgba(appearance === 'light' ? D.fluidLightBase : D.fluidBase).rgb;

/** Fluid without a live simulation (CSS mesh fallback): its base with the palette blobs over it. */
export function fluidMeshGrid(appearance: 'light' | 'dark', w = GRID_W, h = GRID_H): Grid {
  const base = fluidBase(appearance);
  const pal = (appearance === 'light' ? [D.fluidLightNavy, D.fluidLightSea, D.fluidLightRose, D.fluidLightGold, D.fluidLightJade] : [D.fluidNavy, D.fluidSea, D.fluidRose, D.fluidGold, D.fluidJade]).map((v) => rgba(v).rgb);
  const cells: Rgb[] = [];
  for (let k = 0; k < w * h; k++) cells.push(mix(base, pal[k % pal.length], 0.6));
  return { w, h, cells, peaks: cells.map((c) => [c, c] as [Rgb, Rgb]), fine: [], base };
}

/** Colour stats: the mean of the cells, the darkest / lightest of the extremes. */
function stats(cells: Rgb[], extremes: Rgb[]): RegionSample {
  let darkest = extremes[0];
  let lightest = extremes[0];
  let lo = Infinity;
  let hi = -Infinity;
  for (const c of extremes) {
    const l = luminance(c);
    if (l < lo) [lo, darkest] = [l, c];
    if (l > hi) [hi, lightest] = [l, c];
  }
  const sum: Rgb = [0, 0, 0];
  for (const c of cells) {
    sum[0] += c[0];
    sum[1] += c[1];
    sum[2] += c[2];
  }
  return { avg: [sum[0] / cells.length, sum[1] / cells.length, sum[2] / cells.length], darkest, lightest };
}

/** Cells under a box (0–1 of the screen), one cell of margin all round (the waves move on). */
export function cellsUnder(grid: Grid, box: { x0: number; y0: number; x1: number; y1: number }): number[] {
  const i0 = Math.max(0, Math.floor(box.x0 * grid.w) - 1);
  const i1 = Math.min(grid.w - 1, Math.floor(box.x1 * grid.w) + 1);
  const j0 = Math.max(0, Math.floor(box.y0 * grid.h) - 1);
  const j1 = Math.min(grid.h - 1, Math.floor(box.y1 * grid.h) + 1);
  const out: number[] = [];
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) out.push(j * grid.w + i);
  return out;
}

/**
 * Dominant hue: a hue histogram (12 bins) weighted by chroma², so vivid colours outvote quiet ones.
 * With a `base` (Fluid: the colour the waves move over), cells close to it count less: the colours
 * of the moment lead, not the backdrop. The heaviest bin (with half of each neighbour) gives the
 * mean angle; `chroma` is the mean chroma of the coloured cells (0 when under a tenth of the screen
 * is coloured), which decides "grey wallpaper".
 */
export function dominantHue(cells: Rgb[], base?: Rgb): { hue: number; chroma: number } {
  const bins = Array.from({ length: 12 }, () => ({ w: 0, x: 0, y: 0 }));
  const b0 = base ? oklab(base) : null;
  let cSum = 0;
  let fSum = 0;
  for (const cell of cells) {
    const { c, h } = oklch(cell);
    let f = 1;
    if (b0) {
      const p = oklab(cell);
      f = Math.min(1, Math.hypot(p[0] - b0[0], p[1] - b0[1], p[2] - b0[2]) / 0.08);
    }
    const bin = bins[Math.floor(h / 30) % 12];
    const w = c * c * (0.05 + f);
    bin.w += w;
    bin.x += Math.cos((h * Math.PI) / 180) * w;
    bin.y += Math.sin((h * Math.PI) / 180) * w;
    cSum += c * f;
    fSum += f;
  }
  const near = (i: number) => [bins[(i + 11) % 12], bins[i], bins[(i + 1) % 12]];
  const scoreOf = (i: number) => bins[i].w + 0.5 * (bins[(i + 11) % 12].w + bins[(i + 1) % 12].w);
  let bi = 0;
  for (let i = 1; i < 12; i++) if (scoreOf(i) > scoreOf(bi)) bi = i;
  const x = near(bi).reduce((s, b) => s + b.x, 0);
  const y = near(bi).reduce((s, b) => s + b.y, 0);
  const h = (Math.atan2(y, x) * 180) / Math.PI;
  const coloured = cells.length ? fSum / cells.length : 0;
  return { hue: h < 0 ? h + 360 : h, chroma: coloured < 0.1 || !fSum ? 0 : cSum / fSum };
}

export type Boxes = Partial<Record<Region, Array<{ x0: number; y0: number; x1: number; y1: number }>>>;

/** The grid + the regions' boxes → what derive() needs. */
export function sampleRegions(grid: Grid, boxes: Boxes): WallSample {
  const regions: Partial<Record<Region, RegionSample>> = {};
  for (const [region, list] of Object.entries(boxes) as Array<[Region, NonNullable<Boxes[Region]>]>) {
    if (!list?.length) continue;
    const idx = [...new Set(list.flatMap((b) => cellsUnder(grid, b)))];
    if (!idx.length) continue;
    const extremes = idx.flatMap((i) => grid.peaks[i]);
    // bare text and the unblurred widget glass can sit on a vein or a fleck
    if (region === 'agent' || region === 'widgets') extremes.push(...grid.fine);
    regions[region] = stats(idx.map((i) => grid.cells[i]), extremes);
  }
  regions.all = stats(grid.cells, grid.peaks.flat());
  const { hue, chroma } = dominantHue(grid.cells, grid.base);
  return { regions, hue, chroma, luminance: grid.cells.reduce((s, c) => s + luminance(c), 0) / grid.cells.length };
}

/** Where each region is on screen now (0–1 boxes of the desk). */
export const REGION_SELECTORS: Record<Exclude<Region, 'all'>, string> = {
  dock: '.vq-dock',
  tray: '[data-testid="desktop-tray"]',
  strip: '.vq-side-slot .vq-de-dock',
  widgets: '[data-widget]',
  agent: '.vq-agent2__hello, .vq-chips2',
};

export function readBoxes(desk: HTMLElement): Boxes {
  const d = desk.getBoundingClientRect();
  if (!d.width || !d.height) return {};
  const out: Boxes = {};
  for (const [region, sel] of Object.entries(REGION_SELECTORS) as Array<[Exclude<Region, 'all'>, string]>) {
    const els = Array.from(desk.querySelectorAll<HTMLElement>(sel));
    const boxes = els
      .map((el) => el.getBoundingClientRect())
      .filter((r) => r.width > 0 && r.height > 0 && r.bottom > d.top && r.top < d.bottom)
      .map((r) => {
        // the dock's tooltips and magnified icons rise ~56 px above it
        const top = region === 'dock' ? r.top - 56 : r.top;
        return { x0: (r.left - d.left) / d.width, y0: (top - d.top) / d.height, x1: (r.right - d.left) / d.width, y1: (r.bottom - d.top) / d.height };
      });
    if (boxes.length) out[region] = boxes;
  }
  return out;
}
