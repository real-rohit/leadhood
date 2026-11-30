/**
 * Mission Control layout. Every window gets the same scale (macOS keeps relative sizes), and
 * windows are packed into rows with equal gaps; each row is centred, and the rows are centred
 * vertically in `area`. The largest scale that still fits is found by bisection, so the
 * thumbnails grow to use the space instead of floating in oversized grid cells.
 * Windows keep their order (sorted by their position on screen, top-left first), so the picture
 * matches where they were.
 */
import type { Rect } from './genieMath';

export interface Slot extends Rect {
  scale: number;
}

interface Opts {
  /** Gap between thumbnails, both ways (px). */
  gap?: number;
  /** Room under each thumbnail for its label (px). */
  label?: number;
  /** Never grow a window past this scale. */
  maxScale?: number;
}

function pack(windows: Rect[], order: number[], area: Rect, s: number, gap: number, label: number) {
  const rows: number[][] = [];
  let row: number[] = [];
  let w = 0;
  for (const i of order) {
    const ww = windows[i].width * s;
    if (row.length && w + gap + ww > area.width) {
      rows.push(row);
      row = [];
      w = 0;
    }
    w += (row.length ? gap : 0) + ww;
    row.push(i);
  }
  if (row.length) rows.push(row);
  const heights = rows.map((r) => Math.max(...r.map((i) => windows[i].height * s)) + label);
  const total = heights.reduce((a, b) => a + b, 0) + gap * (rows.length - 1);
  const widest = Math.max(...rows.map((r) => r.reduce((a, i) => a + windows[i].width * s, 0) + gap * (r.length - 1)));
  return { rows, heights, total, fits: total <= area.height && widest <= area.width };
}

export function missionLayout(windows: Rect[], area: Rect, opts: Opts = {}): Slot[] {
  const n = windows.length;
  if (!n) return [];
  const gap = opts.gap ?? 48;
  const label = opts.label ?? 30;
  const maxScale = opts.maxScale ?? 0.9;
  const order = windows
    .map((w, i) => ({ i, key: Math.round(w.y / 80) * 100000 + w.x }))
    .sort((a, b) => a.key - b.key)
    .map((o) => o.i);

  let lo = 0.05;
  let hi = maxScale;
  if (!pack(windows, order, area, lo, gap, label).fits) hi = lo;
  for (let k = 0; k < 24 && hi - lo > 0.002; k++) {
    const mid = (lo + hi) / 2;
    if (pack(windows, order, area, mid, gap, label).fits) lo = mid;
    else hi = mid;
  }
  const s = pack(windows, order, area, hi, gap, label).fits ? hi : lo;
  const { rows, heights, total } = pack(windows, order, area, s, gap, label);

  const slots: Slot[] = new Array(n);
  let y = area.y + (area.height - total) / 2;
  rows.forEach((r, ri) => {
    const rowW = r.reduce((a, i) => a + windows[i].width * s, 0) + gap * (r.length - 1);
    let x = area.x + (area.width - rowW) / 2;
    const rowH = heights[ri] - label;
    for (const i of r) {
      const width = windows[i].width * s;
      const height = windows[i].height * s;
      // Bottom-align in the row so the labels sit on one line.
      slots[i] = { x, y: y + rowH - height, width, height, scale: s };
      x += width + gap;
    }
    y += heights[ri] + gap;
  });
  return slots;
}
