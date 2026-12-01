// Interior walls of a designed floor and moving them (Leadhood only). A wall is a straight line inside the built
// area where rooms / open cells meet; moving it grows the spaces on one side and shrinks the other side.

import { SMALL_ROOMS } from './builder';
import type { Floor, LayoutRoom, OpenCell, Rect, Room } from './types';

const EPS = 1e-6;
/** Smallest side a space may be squeezed to by a wall move, in feet. */
export const WALL_MIN_FT = { room: 8, small: 4, open: 3 } as const;

/** One piece of the floor a wall touches: a room rectangle or an open cell (by index). */
export interface WallMember {
  kind: 'rect' | 'open';
  i: number;
}

export interface Wall {
  /** 'v' = vertical line at x = pos (moves left / right), 'h' = horizontal line at y = pos (moves up / down). */
  orient: 'v' | 'h';
  /** Plan fraction of the line. */
  pos: number;
  /** Extent along the line (plan fractions). */
  from: number;
  to: number;
  /** Spaces whose right (v) / bottom (h) edge is the wall. */
  before: WallMember[];
  /** Spaces whose left (v) / top (h) edge is the wall. */
  after: WallMember[];
}

type Item = WallMember & { r: Rect; minFt: number };

const near = (a: number, b: number) => Math.abs(a - b) < EPS;

function items(f: Floor): Item[] {
  const B = f.B;
  const inside = (r: Rect) => r.x >= B.x - EPS && r.x + r.w <= B.x + B.w + EPS && r.y >= B.y - EPS && r.y + r.h <= B.y + B.h + EPS;
  const rects = f.rects
    .map((r, i): Item => ({ kind: 'rect', i, r, minFt: SMALL_ROOMS.includes(r.type) ? WALL_MIN_FT.small : WALL_MIN_FT.room }))
    .filter(it => inside(it.r));
  const open = f.open.map((r, i): Item => ({ kind: 'open', i, r, minFt: WALL_MIN_FT.open })).filter(it => inside(it.r));
  return [...rects, ...open];
}

/** Every interior wall of a designed floor (lines on the built area's outline are not walls you can move). */
export function floorWalls(f: Floor): Wall[] {
  const all = items(f), B = f.B, out: Wall[] = [];
  for (const orient of ['v', 'h'] as const) {
    const lo = (r: Rect) => (orient === 'v' ? r.x : r.y), len = (r: Rect) => (orient === 'v' ? r.w : r.h);
    const a0 = (r: Rect) => (orient === 'v' ? r.y : r.x), al = (r: Rect) => (orient === 'v' ? r.h : r.w);
    const edgeLo = orient === 'v' ? B.x : B.y, edgeHi = orient === 'v' ? B.x + B.w : B.y + B.h;
    const positions: number[] = [];
    for (const it of all) for (const p of [lo(it.r), lo(it.r) + len(it.r)]) {
      if (near(p, edgeLo) || near(p, edgeHi) || positions.some(q => near(q, p))) continue;
      positions.push(p);
    }
    for (const pos of positions) {
      const touching = all
        .map(it => ({ it, side: near(lo(it.r) + len(it.r), pos) ? 'before' as const : near(lo(it.r), pos) ? 'after' as const : null }))
        .filter((x): x is { it: Item; side: 'before' | 'after' } => !!x.side);
      // Group spaces whose extents along the line overlap or touch: one group = one straight wall.
      const groups: (typeof touching)[] = [];
      for (const t of [...touching].sort((p, q) => a0(p.it.r) - a0(q.it.r))) {
        const g = groups.find(gr => gr.some(x => a0(x.it.r) <= a0(t.it.r) + al(t.it.r) + EPS && a0(t.it.r) <= a0(x.it.r) + al(x.it.r) + EPS));
        if (g) g.push(t); else groups.push([t]);
      }
      for (const g of groups) {
        const before = g.filter(x => x.side === 'before'), after = g.filter(x => x.side === 'after');
        if (!before.length || !after.length) continue;
        const span = (xs: typeof g) => xs.reduce((s, x) => s + al(x.it.r), 0);
        const from = Math.min(...g.map(x => a0(x.it.r))), to = Math.max(...g.map(x => a0(x.it.r) + al(x.it.r)));
        // Both sides must cover the same stretch, otherwise moving the line would open a gap or overlap rooms.
        if (!near(span(before), span(after)) || !near(span(before), to - from)) continue;
        out.push({
          orient, pos, from, to,
          before: before.map(x => ({ kind: x.it.kind, i: x.it.i })),
          after: after.map(x => ({ kind: x.it.kind, i: x.it.i })),
        });
      }
    }
  }
  return out;
}

/**
 * The wall moved to `newPos` (plan fraction), clamped so no space gets smaller than its minimum (`WALL_MIN_FT`).
 * W, D = plot size in feet. Returns the edited floor (room markers re-centred, image key cleared) and the
 * position actually used.
 */
export function moveWall(f: Floor, wall: Wall, newPos: number, W: number, D: number): { floor: Floor; pos: number } {
  const all = items(f);
  const get = (m: WallMember) => all.find(it => it.kind === m.kind && it.i === m.i)!;
  const size = wall.orient === 'v' ? W : D;
  const len = (r: Rect) => (wall.orient === 'v' ? r.w : r.h);
  let lo = -Infinity, hi = Infinity;
  for (const m of wall.before) { const it = get(m); lo = Math.max(lo, wall.pos - (len(it.r) - it.minFt / size)); }
  for (const m of wall.after) { const it = get(m); hi = Math.min(hi, wall.pos + (len(it.r) - it.minFt / size)); }
  const pos = Math.min(Math.max(newPos, Math.min(lo, wall.pos)), Math.max(hi, wall.pos));
  const d = pos - wall.pos;
  const rects: LayoutRoom[] = f.rects.map(r => ({ ...r }));
  const open: OpenCell[] = f.open.map(o => ({ ...o }));
  const pick = (m: WallMember): Rect => (m.kind === 'rect' ? rects[m.i] : open[m.i]);
  for (const m of wall.before) { const r = pick(m); if (wall.orient === 'v') r.w += d; else r.h += d; }
  for (const m of wall.after) {
    const r = pick(m);
    if (wall.orient === 'v') { r.x += d; r.w -= d; } else { r.y += d; r.h -= d; }
  }
  const rooms: Room[] = rects.map((r, i) => ({ ...(f.rooms[i] ?? { id: `w${i}`, type: r.type, name: r.name }), fx: r.x + r.w / 2, fy: r.y + r.h / 2 }));
  return { floor: { ...f, rects, open, rooms, imageKey: null }, pos };
}
