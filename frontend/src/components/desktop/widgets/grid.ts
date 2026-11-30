import type { LayoutItem } from 'react-grid-layout';
import { SIZE_CELLS, type WidgetSize } from './types';

/**
 * The desktop widget grid, shared with the shell (the agent's centre column lines up with it).
 *
 * - One square unit `u` and one gutter `GUTTER`. Footprints: small 2×2, medium 4×2, large 4×4,
 *   extra large 8×4 — so a small widget is `2u + g` square, like a macOS / iOS small widget.
 * - lg (12 cols): left column x0–3, the agent x4–7, right column x8–11. Both side columns are
 *   packed to the same 6 rows first (tops and bottoms line up), then keep growing down both sides:
 *   the page scrolls and the agent floats in the middle (its column runs as deep as the sides, the
 *   agent itself is sticky). Extra large widgets go below, in full rows.
 * - Big screens (a 65-inch TV, a 4K monitor): the unit grows up to UNIT_MAX, so every widget is
 *   bigger and lists inside show more rows (FitList / container queries).
 * - md (8 cols): the agent is a band across the top, widgets in two 4-col columns below it.
 * - sm (4 cols, phones): one column, every widget full width.
 */
/** lg starts where 12 columns of the smallest unit fit (12 × 64 + 11 × 16 = 944), so a 1177 px laptop
 * keeps the three-column desktop instead of the stacked one that scrolls under the dock. */
export const BREAKPOINTS = { lg: 944, md: 700, sm: 0 } as const;
export const COLS = { lg: 12, md: 8, sm: 4 } as const;
export type Bp = keyof typeof COLS;
export const BPS: Bp[] = ['lg', 'md', 'sm'];

/** One gutter everywhere (between widgets and around the agent). */
export const GUTTER = 16;
/** Rows the side columns fill at lg (= the agent's height). */
export const SIDE_ROWS = 6;
/** Square unit bounds (px). Below MIN the grid scrolls instead of shrinking further. */
export const UNIT_MIN = 64;
export const UNIT_MAX = 168;
/** Phones: fixed row height, every widget full width. */
export const PHONE_ROW = 80;

export const AGENT_CELL = '__agent';
export const AGENT_SLOT: Record<Bp, LayoutItem> = {
  lg: { i: AGENT_CELL, x: 4, y: 0, w: 4, h: SIDE_ROWS, static: true },
  md: { i: AGENT_CELL, x: 0, y: 0, w: 8, h: 4, static: true },
  // phones: one row more, so the whole orb, greeting, field and all chips fit above the widgets
  sm: { i: AGENT_CELL, x: 0, y: 0, w: 4, h: 5, static: true },
};

/** Rows the side columns use at lg (widgets left of x4 or from x8 on). */
export function sideRows(l: readonly LayoutItem[]): number {
  return l.reduce((m, it) => (it.i !== AGENT_CELL && (it.x + it.w <= 4 || it.x >= 8) ? Math.max(m, it.y + it.h) : m), 0);
}

/**
 * The agent's cell for a layout: at lg its column runs as deep as the side columns, so no widget
 * lands under the floating agent and the page can scroll past it.
 */
export function agentSlotFor(bp: Bp, l: readonly LayoutItem[]): LayoutItem {
  if (bp !== 'lg') return AGENT_SLOT[bp];
  return { ...AGENT_SLOT.lg, h: Math.max(SIDE_ROWS, sideRows(l)) };
}

/**
 * The square unit for a container. lg fits 12 columns across and the 6 side rows down (so the
 * whole desktop is visible above the dock); md / sm only fit the width.
 */
export function unitFor(bp: Bp, width: number, height: number): number {
  const cols = COLS[bp];
  const byWidth = (width - (cols - 1) * GUTTER) / cols;
  if (bp === 'sm') return PHONE_ROW;
  const byHeight = bp === 'lg' && height > 0 ? (height - (SIDE_ROWS - 1) * GUTTER) / SIDE_ROWS : Infinity;
  return Math.floor(Math.max(UNIT_MIN, Math.min(UNIT_MAX, byWidth, byHeight)));
}

/** Width of `n` columns in px. */
export const span = (n: number, unit: number) => n * unit + (n - 1) * GUTTER;

/** A widget's footprint on a breakpoint (phones: always full width). */
export function footprint(size: WidgetSize, bp: Bp): { w: number; h: number } {
  const { w, h } = SIZE_CELLS[size];
  if (bp === 'sm') return { w: COLS.sm, h: size === 'small' ? 2 : h };
  return { w: Math.min(w, COLS[bp]), h };
}

const hits = (l: readonly LayoutItem[], x: number, y: number, w: number, h: number) =>
  l.some((it) => x < it.x + it.w && x + w > it.x && y < it.y + it.h && y + h > it.y);

const bottom = (l: readonly LayoutItem[]) => l.reduce((m, it) => Math.max(m, it.y + it.h), 0);

/** First free spot, rows top-down, inside [x0, x0 + cols) and above `maxRows` (if given). */
export function firstFit(
  l: readonly LayoutItem[],
  w: number,
  h: number,
  cols: number,
  opts: { x0?: number; maxRows?: number } = {},
): { x: number; y: number } | null {
  const x0 = opts.x0 ?? 0;
  const limit = opts.maxRows ?? bottom(l) + h;
  for (let y = 0; y + h <= limit; y++) {
    for (let x = x0; x + w <= x0 + cols; x++) if (!hits(l, x, y, w, h)) return { x, y };
  }
  return opts.maxRows === undefined ? { x: x0, y: bottom(l) } : null;
}

export interface PackInput {
  i: string;
  size: WidgetSize;
}

/**
 * "Arrange": packs widgets around the agent with no holes.
 * lg: each widget goes to the emptier side column (left on a tie) while it fits in the 6 rows;
 * what doesn't fit (extra large, or too many widgets) flows below in full rows.
 * md / sm: first fit, top-down, under the agent band.
 */
export function pack(items: PackInput[], bp: Bp, reserveCenter = true): LayoutItem[] {
  const cols = COLS[bp];
  const placed: LayoutItem[] = reserveCenter ? [AGENT_SLOT[bp]] : [];
  const out: LayoutItem[] = [];
  const put = (it: PackInput, x: number, y: number, w: number, h: number) => {
    const cell = { i: it.i, x, y, w, h, isResizable: false };
    placed.push(cell);
    out.push(cell);
  };
  const rest: PackInput[] = [];

  if (bp === 'lg' && reserveCenter) {
    const sides = [{ x0: 0, used: 0 }, { x0: 8, used: 0 }];
    for (const it of items) {
      const { w, h } = footprint(it.size, bp);
      if (w > 4) {
        rest.push(it);
        continue;
      }
      const order = sides[1].used < sides[0].used ? [sides[1], sides[0]] : sides;
      // The first 6 rows on both sides, then further down both sides (the page scrolls).
      const fit = (s: (typeof sides)[number], maxRows: number) => firstFit(placed, w, h, 4, { x0: s.x0, maxRows });
      let side = order.find((s) => fit(s, SIDE_ROWS));
      let at = side && fit(side, SIDE_ROWS);
      if (!side || !at) {
        side = order[0];
        at = fit(side, Math.max(SIDE_ROWS, bottom(placed)) + h);
      }
      if (!side || !at) {
        rest.push(it);
        continue;
      }
      side.used += w * h;
      put(it, at.x, at.y, w, h);
    }
    // The agent's column runs down to the bottom of the sides; extra large widgets go below it.
    placed[0] = agentSlotFor(bp, placed);
  } else {
    rest.push(...items);
  }

  // Bigger first so the overflow rows close up without holes.
  const area = (s: WidgetSize) => SIZE_CELLS[s].w * SIZE_CELLS[s].h;
  for (const it of [...rest].sort((a, b) => area(b.size) - area(a.size))) {
    const { w, h } = footprint(it.size, bp);
    const at = firstFit(placed, w, h, cols) ?? { x: 0, y: bottom(placed) };
    put(it, at.x, at.y, w, h);
  }
  return out;
}
