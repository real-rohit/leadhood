// A designed house as 3D geometry (Leadhood only): room floor slabs, walls with door / window openings, stacked
// storeys. Pure data in metres; the 3D view turns it into meshes. Scene axes: x = plan right, z = plan down
// (towards the road), y = up; the plan centre is the origin.

import { FT } from './geo';
import type { Floor, OpeningSpec, OpeningType, PlanPoint, Rect, Room, RoomSide, RoomType, VastuState } from './types';

/** One storey, metres. */
export const STOREY_M = 10 * FT;
export const WALL_H = 9.5 * FT;
export const SLAB_M = 0.15;
const DOOR_W = 0.9, DOOR_H = 2.1, MAIN_DOOR_W = 1.2, WIN_W = 1.2, WIN_SILL = 0.9, WIN_H = 1.2;
const OUTER_T = 0.23, INNER_T = 0.12;
const EPS = 1e-4;

export interface Opening {
  /** Distance along the wall from its start, metres. */
  at: number;
  width: number;
  /** Bottom and top of the hole, metres above the storey floor. */
  bottom: number;
  top: number;
  kind: 'door' | 'main' | 'window';
  /** What the user picked (absent on automatic openings of older code paths). */
  type?: OpeningType;
  /** Glazed to the floor (glass door): drawn with glass in 3D. */
  glass?: boolean;
}

/** Size and kind of each opening type a user can put in a wall (metres; bottom / top above the floor). */
export const OPENING_TYPES: Record<OpeningType, { w: number; bottom: number; top: number; kind: Opening['kind']; glass?: boolean }> = {
  window: { w: 1.2, bottom: 0.9, top: 2.1, kind: 'window' },
  ventilator: { w: 0.6, bottom: 2.0, top: 2.45, kind: 'window' },
  door: { w: 0.9, bottom: 0, top: 2.1, kind: 'door' },
  glass: { w: 1.8, bottom: 0, top: 2.1, kind: 'door', glass: true },
  arch: { w: 1.5, bottom: 0, top: 2.4, kind: 'door' },
  main: { w: 1.2, bottom: 0, top: 2.3, kind: 'main' },
};
/** Key of a room side's openings in HouseDesign.openings. */
export const openingKey = (storey: number, roomId: string, side: RoomSide) => `${storey}:${roomId}:${side}`;
const ROOM_SIDES: RoomSide[] = ['top', 'right', 'bottom', 'left'];

/** A picked opening on a wall of length L (metres): kept inside the wall, at least 5 cm from each end. */
export function specToOpening(o: OpeningSpec, L: number): Opening | null {
  const t = OPENING_TYPES[o.type];
  const width = Math.min(Math.max(0.3, o.w), L - 0.1);
  if (!t || width < 0.3) return null;
  const at = Math.min(L - width / 2 - 0.05, Math.max(width / 2 + 0.05, o.at * L));
  return { at, width, bottom: t.bottom, top: t.top, kind: t.kind, type: o.type, ...(t.glass ? { glass: true } : {}) };
}

export interface Wall3D {
  x1: number;
  z1: number;
  x2: number;
  z2: number;
  thick: number;
  outer: boolean;
  openings: Opening[];
}

export interface Slab3D {
  /** Centre and size on the ground plane, metres. */
  x: number;
  z: number;
  w: number;
  d: number;
  roomId: string | null;
  name: string;
  type: RoomType | 'open';
  /** Parking / lawn outside the house. */
  outside: boolean;
}

export interface Storey3D {
  index: number;
  name: string;
  /** Height of this storey's floor, metres. */
  y: number;
  slabs: Slab3D[];
  walls: Wall3D[];
  /** Built area outline (x, z, w, d), metres. */
  box: { x: number; z: number; w: number; d: number };
}

export interface House3D {
  /** Plot size, metres. */
  W: number;
  D: number;
  storeys: Storey3D[];
  /** Angle (degrees, clockwise seen from above) from the plan's up direction to true north. */
  northDeg: number;
  /** Main door (ground floor), metres, if any; (nx, nz) = the way out, a unit vector. */
  door: { x: number; z: number; nx: number; nz: number } | null;
}

const key = (n: number) => Math.round(n / EPS);

/** Plan fractions → scene metres. */
function frame(W: number, D: number) {
  return {
    X: (fx: number) => (fx - 0.5) * W,
    Z: (fy: number) => (fy - 0.5) * D,
    box: (r: Rect) => ({ x: (r.x + r.w / 2 - 0.5) * W, z: (r.y + r.h / 2 - 0.5) * D, w: r.w * W, d: r.h * D }),
  };
}

type Side4 = 'top' | 'right' | 'bottom' | 'left';

/** Outline side of the built area nearest the main door (designed houses: always the bottom = road side). */
function doorSide(B: Rect, door: { fx: number; fy: number }): Side4 {
  const d: [Side4, number][] = [
    ['bottom', Math.abs(door.fy - (B.y + B.h))], ['top', Math.abs(door.fy - B.y)],
    ['left', Math.abs(door.fx - B.x)], ['right', Math.abs(door.fx - (B.x + B.w))],
  ];
  return d.sort((p, q) => p[1] - q[1])[0][0];
}

/** Rooms people walk through: other rooms open onto these. */
const HALL = new Set<string>(['living', 'lounge', 'dining', 'open']);
/** How good a doorway from a room of type `from` into a cell of type `to` is (0 = none). */
function doorScore(from: string, to: string): number {
  if (from === 'kitchen' && to === 'dining') return 6;
  if (from === 'toilet' && (to === 'master_bedroom' || to === 'bedroom' || to === 'guest_bedroom')) return 6;
  if (to === 'open') return 5;
  if (HALL.has(to)) return 4;
  if (to === 'staircase') return 3;
  if (from === 'balcony' || from === 'staircase') return 2;
  return 1;
}

/**
 * One inside door per room, like a real house: on the edge it shares with the best neighbour (a passage / open cell,
 * the living or dining, a bedroom for an attached toilet, the dining for a kitchen), centred on the shared stretch.
 * Then any room still cut off from the stair / passages / living gets a door into the part that is reachable.
 * Map key `${room}:${edge}` (edges top, right, bottom, left) → the door's distance from the edge start (m).
 */
export function innerDoors(f: Pick<Floor, 'rects' | 'open'>, inside: (r: Rect) => boolean, W: number, D: number): Map<string, number> {
  const cells = [...f.rects.map(r => ({ r, type: r.type as string })), ...f.open.map(o => ({ r: o as Rect, type: 'open' }))];
  type Cand = { i: number; j: number; key: string; at: number; score: number; len: number };
  const cands: Cand[] = [];
  const better = (p: Cand, q: Cand | undefined) => !q || p.score > q.score || (p.score === q.score && p.len > q.len);
  for (const [i, { r }] of cells.entries()) {
    if (!inside(r)) continue;
    for (const [j, c] of cells.entries()) {
      if (j === i || !inside(c.r)) continue;
      const o = c.r;
      // shared stretch along each of r's four edges, in floor fractions
      const sides: [number, boolean, number, number, number][] = [
        [0, Math.abs(o.y + o.h - r.y) < EPS, Math.max(r.x, o.x), Math.min(r.x + r.w, o.x + o.w), r.x],
        [1, Math.abs(o.x - (r.x + r.w)) < EPS, Math.max(r.y, o.y), Math.min(r.y + r.h, o.y + o.h), r.y],
        [2, Math.abs(o.y - (r.y + r.h)) < EPS, Math.max(r.x, o.x), Math.min(r.x + r.w, o.x + o.w), r.x],
        [3, Math.abs(o.x + o.w - r.x) < EPS, Math.max(r.y, o.y), Math.min(r.y + r.h, o.y + o.h), r.y],
      ];
      for (const [si, touches, a, b, start] of sides) {
        const k = si % 2 ? D : W, len = (b - a) * k;
        // a door needs room for its frame; open cells join each other without walls
        const passage = i >= f.rects.length && j >= f.rects.length;
        if (touches && (passage ? len > EPS : i < f.rects.length && len >= DOOR_W + 0.5)) {
          cands.push({ i, j, key: `${i}:${si}`, at: ((a + b) / 2 - start) * k, score: doorScore(cells[i].type, c.type), len });
        }
      }
    }
  }
  const out = new Map<string, number>(), links = cells.map(() => new Set<number>());
  const link = (c: Cand) => { links[c.i].add(c.j); links[c.j].add(c.i); };
  for (const c of cands) if (c.i >= f.rects.length && c.j >= f.rects.length) link(c);
  const pick = new Map<number, Cand>();
  for (const c of cands) if (c.i < f.rects.length && better(c, pick.get(c.i))) pick.set(c.i, c);
  for (const c of pick.values()) { out.set(c.key, c.at); link(c); }
  // Reachable part: from the hubs (or the biggest room when a floor has none), through doors and passages.
  const hubs = cells.map((c, i) => (inside(c.r) && ['open', 'living', 'lounge', 'staircase'].includes(c.type) ? i : -1)).filter(i => i >= 0);
  if (!hubs.length && f.rects.length) hubs.push(f.rects.reduce((m, r, i) => (r.w * r.h > f.rects[m].w * f.rects[m].h ? i : m), 0));
  const reached = new Set<number>();
  const grow = (from: number[]) => {
    const q = from.filter(i => !reached.has(i));
    q.forEach(i => reached.add(i));
    while (q.length) for (const j of links[q.shift()!]) if (!reached.has(j)) { reached.add(j); q.push(j); }
  };
  grow(hubs);
  for (;;) {
    let best: Cand | undefined;
    for (const c of cands) if (c.i < f.rects.length && !reached.has(c.i) && reached.has(c.j) && !out.has(c.key) && better(c, best)) best = c;
    if (!best) break;
    out.set(best.key, best.at);
    link(best);
    grow([best.i]);
  }
  return out;
}

function storey(f: Floor, index: number, W: number, D: number, door: { fx: number; fy: number } | null, over?: Record<string, OpeningSpec[]>): Storey3D {
  const { X, Z, box } = frame(W, D), B = f.B;
  const dSide = door && index === 0 ? doorSide(B, door) : null;
  /** Is this outline edge on the door's side with the door along it? Returns the door's distance from the edge start. */
  const doorAt = (e: [number, number, number, number]): number | null => {
    if (!door || !dSide) return null;
    const onSide =
      dSide === 'bottom' ? Math.abs(e[1] - (B.y + B.h)) < EPS && Math.abs(e[3] - (B.y + B.h)) < EPS
      : dSide === 'top' ? Math.abs(e[1] - B.y) < EPS && Math.abs(e[3] - B.y) < EPS
      : dSide === 'left' ? Math.abs(e[0] - B.x) < EPS && Math.abs(e[2] - B.x) < EPS
      : Math.abs(e[0] - (B.x + B.w)) < EPS && Math.abs(e[2] - (B.x + B.w)) < EPS;
    if (!onSide) return null;
    if (dSide === 'bottom' || dSide === 'top') {
      return door.fx >= Math.min(e[0], e[2]) - EPS && door.fx <= Math.max(e[0], e[2]) + EPS ? Math.abs(door.fx - e[0]) * W : null;
    }
    return door.fy >= Math.min(e[1], e[3]) - EPS && door.fy <= Math.max(e[1], e[3]) + EPS ? Math.abs(door.fy - e[1]) * D : null;
  };
  const inB = (r: Rect) => r.x >= B.x - EPS && r.y >= B.y - EPS && r.x + r.w <= B.x + B.w + EPS && r.y + r.h <= B.y + B.h + EPS;
  const slabs: Slab3D[] = [
    ...f.rects.map((r, i) => ({ ...box(r), roomId: f.rooms[i]?.id ?? null, name: r.name, type: r.type, outside: !inB(r) })),
    ...f.open.map(o => ({ ...box(o), roomId: null, name: o.centre ? 'Brahmasthan' : 'Open', type: 'open' as const, outside: false })),
  ];

  // Walls: the built area's outline, plus every room edge inside it (shared edges once).
  const walls: Wall3D[] = [];
  const seen = new Map<string, number>();
  const onOutline = (fx1: number, fy1: number, fx2: number, fy2: number) =>
    (Math.abs(fx1 - fx2) < EPS && (Math.abs(fx1 - B.x) < EPS || Math.abs(fx1 - B.x - B.w) < EPS)) ||
    (Math.abs(fy1 - fy2) < EPS && (Math.abs(fy1 - B.y) < EPS || Math.abs(fy1 - B.y - B.h) < EPS));
  /** `picked`: the user set this side's openings, so they win over the other room's automatic door on a shared wall. */
  const add = (fx1: number, fy1: number, fx2: number, fy2: number, outer: boolean, openings: Opening[], picked = false) => {
    const k = [key(Math.min(fx1, fx2)), key(Math.min(fy1, fy2)), key(Math.max(fx1, fx2)), key(Math.max(fy1, fy2))].join(',');
    const was = seen.get(k);
    if (was != null) {
      // the other room's side of a shared wall: its door (or the user's picks) still counts
      if (picked || (!walls[was].openings.length && openings.length)) walls[was] = { x1: X(fx1), z1: Z(fy1), x2: X(fx2), z2: Z(fy2), thick: walls[was].thick, outer, openings };
      return;
    }
    seen.set(k, walls.length);
    walls.push({ x1: X(fx1), z1: Z(fy1), x2: X(fx2), z2: Z(fy2), thick: outer ? OUTER_T : INNER_T, outer, openings });
  };
  const len = (fx1: number, fy1: number, fx2: number, fy2: number) => Math.hypot((fx2 - fx1) * W, (fy2 - fy1) * D);

  const doors = innerDoors(f, inB, W, D);
  // Outline in pieces per room, so each room's outer wall gets its own window (the front one the main door).
  for (const [i, r] of f.rects.entries()) {
    if (!inB(r)) continue;
    const edges: [number, number, number, number][] = [[r.x, r.y, r.x + r.w, r.y], [r.x + r.w, r.y, r.x + r.w, r.y + r.h], [r.x, r.y + r.h, r.x + r.w, r.y + r.h], [r.x, r.y, r.x, r.y + r.h]];
    for (const [si, e] of edges.entries()) {
      const L = len(...e), outer = onOutline(...e);
      let openings: Opening[] = [];
      const id = f.rooms[i]?.id, mine = id ? over?.[openingKey(index, id, ROOM_SIDES[si])] : undefined;
      if (outer && r.type === 'balcony' && doorAt(e) == null) continue;
      if (mine) {
        openings = mine.map(o => specToOpening(o, L)).filter((o): o is Opening => !!o);
        add(...e, outer, openings, true);
        continue;
      }
      if (outer) {
        const at = doorAt(e);
        // A balcony is open to the outside: a railing (lib/exterior.ts balconyRails) instead of an outer wall.
        if (at != null) {
          openings.push({ at, width: MAIN_DOOR_W, bottom: 0, top: DOOR_H + 0.2, kind: 'main', type: 'main' });
        } else if (L >= WIN_W + 0.6 && f.rects[i].type !== 'staircase') {
          openings.push({ at: L / 2, width: WIN_W, bottom: WIN_SILL, top: WIN_SILL + WIN_H, kind: 'window', type: 'window' });
        }
      } else {
        const at = doors.get(`${i}:${si}`);
        if (at != null) openings.push({ at, width: DOOR_W, bottom: 0, top: DOOR_H, kind: 'door', type: 'door' });
      }
      add(...e, outer, openings);
    }
  }
  // Outline pieces that border open cells (lobby, Brahmasthan) still need an outer wall.
  for (const o of f.open) {
    const edges: [number, number, number, number][] = [[o.x, o.y, o.x + o.w, o.y], [o.x + o.w, o.y, o.x + o.w, o.y + o.h], [o.x, o.y + o.h, o.x + o.w, o.y + o.h], [o.x, o.y, o.x, o.y + o.h]];
    for (const e of edges) if (onOutline(...e)) add(...e, true, []);
  }
  return { index, name: f.name, y: index * STOREY_M, slabs, walls: mergeWalls(walls), box: box(B) };
}

/**
 * Collinear walls that overlap or touch become one wall carrying all their openings (rooms of different sizes
 * share a line in pieces); an opening that overlaps an earlier one is dropped.
 */
function mergeWalls(walls: Wall3D[]): Wall3D[] {
  const groups = new Map<string, { h: boolean; line: number; outer: boolean; thick: number; parts: { a: number; b: number; holes: (Opening & { abs: number })[] }[] }>();
  for (const w of walls) {
    const h = Math.abs(w.z1 - w.z2) < EPS, line = h ? w.z1 : w.x1;
    const a = h ? Math.min(w.x1, w.x2) : Math.min(w.z1, w.z2), b = h ? Math.max(w.x1, w.x2) : Math.max(w.z1, w.z2);
    const start = h ? w.x1 : w.z1, dir = (h ? w.x2 - w.x1 : w.z2 - w.z1) >= 0 ? 1 : -1;
    const k = `${h ? 'h' : 'v'}${key(line)}${w.outer ? 'o' : 'i'}`;
    const g = groups.get(k) ?? { h, line, outer: w.outer, thick: w.thick, parts: [] };
    g.parts.push({ a, b, holes: w.openings.map(o => ({ ...o, abs: start + dir * o.at })) });
    groups.set(k, g);
  }
  const out: Wall3D[] = [];
  for (const g of groups.values()) {
    const parts = g.parts.sort((p, q) => p.a - q.a), merged: typeof parts = [];
    for (const p of parts) {
      const last = merged[merged.length - 1];
      if (last && p.a <= last.b + EPS) { last.b = Math.max(last.b, p.b); last.holes.push(...p.holes); } else merged.push({ ...p, holes: [...p.holes] });
    }
    // Where walls of the other direction meet this line: a doorway must not run into them.
    const junctions = walls
      .filter(w => (Math.abs(w.z1 - w.z2) < EPS) !== g.h)
      .flatMap(w => (g.h ? [[w.x1, w.z1], [w.x2, w.z2]] : [[w.z1, w.x1], [w.z2, w.x2]]))
      .filter(([, across]) => Math.abs(across - g.line) < EPS)
      .map(([along]) => along);
    for (const m of merged) {
      const holes: Opening[] = [];
      const inner = junctions.filter(j => j > m.a + EPS && j < m.b - EPS);
      for (const o of m.holes.sort((p, q) => p.abs - q.abs)) {
        let at = o.abs - m.a;
        const clear = o.width / 2 + 0.12;
        const hit = inner.find(j => Math.abs(j - m.a - at) < clear);
        if (hit != null) {
          // Slide the opening off the junction, to the side where it still fits; else leave it out.
          const left = hit - m.a - clear, right = hit - m.a + clear;
          const ok = (x: number) => x - clear >= 0 && x + clear <= m.b - m.a && !inner.some(j => Math.abs(j - m.a - x) < clear - EPS);
          at = ok(at < hit - m.a ? left : right) ? (at < hit - m.a ? left : right) : ok(at < hit - m.a ? right : left) ? (at < hit - m.a ? right : left) : NaN;
          if (Number.isNaN(at)) continue;
        }
        if (holes.some(x => Math.abs(x.at - at) < (x.width + o.width) / 2)) continue;
        holes.push({ kind: o.kind, width: o.width, bottom: o.bottom, top: o.top, at, ...(o.type ? { type: o.type } : {}), ...(o.glass ? { glass: true } : {}) });
      }
      out.push(g.h
        ? { x1: m.a, z1: g.line, x2: m.b, z2: g.line, thick: g.thick, outer: g.outer, openings: holes }
        : { x1: g.line, z1: m.a, x2: g.line, z2: m.b, thick: g.thick, outer: g.outer, openings: holes });
    }
  }
  return out;
}

/**
 * Uploaded plan → one floor of room rectangles, from the boxes AI read for each room. Edges that nearly meet are
 * snapped onto one line (about 1 ft), so neighbouring rooms share a wall; a box mostly inside a bigger one (a
 * dressing area inside a bedroom) is left out; parking is kept outside the walls. null with fewer than two boxes.
 */
export function tracedFloor(rooms: Room[], W: number, D: number, door: PlanPoint | null): Floor | null {
  const boxed = rooms.filter((r): r is Room & { box: Rect } => !!r.box && r.box.w > 0 && r.box.h > 0);
  if (boxed.length < 2) return null;
  const snapper = (vals: number[], tol: number) => {
    const sorted = [...vals].sort((a, b) => a - b), groups: number[][] = [];
    for (const v of sorted) {
      const g = groups[groups.length - 1];
      if (g && v - g[g.length - 1] <= tol) g.push(v); else groups.push([v]);
    }
    const lines = groups.map(g => ({ lo: g[0], hi: g[g.length - 1], at: g.reduce((a, b) => a + b, 0) / g.length }));
    return (v: number) => lines.find(l => v >= l.lo - EPS && v <= l.hi + EPS)?.at ?? v;
  };
  const tol = (side: number) => Math.min(0.04, Math.max(0.01, 0.3 / Math.max(side, 1)));
  const sx = snapper(boxed.flatMap(r => [r.box.x, r.box.x + r.box.w]), tol(W));
  const sy = snapper(boxed.flatMap(r => [r.box.y, r.box.y + r.box.h]), tol(D));
  let items = boxed
    .map(r => {
      const x = sx(r.box.x), y = sy(r.box.y);
      return { room: r, rect: { x, y, w: sx(r.box.x + r.box.w) - x, h: sy(r.box.y + r.box.h) - y } };
    })
    .filter(it => it.rect.w > 0.01 && it.rect.h > 0.01);
  const area = (r: Rect) => r.w * r.h;
  const overlap = (a: Rect, b: Rect) =>
    Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  items = items.filter(it => !items.some(o => o !== it && area(o.rect) > area(it.rect) && overlap(o.rect, it.rect) > 0.6 * area(it.rect)));
  if (items.length < 2) return null;
  // Built area = the rooms' outline; parking stays outside it (a slab without walls), as in a designed house.
  const built = items.filter(it => it.room.type !== 'parking');
  const core = built.length ? built : items;
  const x0 = Math.min(...core.map(it => it.rect.x)), y0 = Math.min(...core.map(it => it.rect.y));
  const x1 = Math.max(...core.map(it => it.rect.x + it.rect.w)), y1 = Math.max(...core.map(it => it.rect.y + it.rect.h));
  return {
    name: 'Ground', short: 'G',
    rects: items.map(it => ({ type: it.room.type, name: it.room.name, ...it.rect })),
    open: [], door, doorPada: '',
    B: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 },
    sb: { front: 0, back: 0, left: 0, right: 0 },
    w: 0, h: 0, crop: { x: 0, y: 0, w: 1, h: 1 },
    rooms: items.map(it => it.room),
  };
}

/**
 * An edited traced floor (wall moved, rooms swapped) written back onto the uploaded plan's rooms: each room keeps
 * its id and gets its rectangle's name, type, box and centre. Rooms not on the floor are left as they are.
 */
export function tracedToRooms(rooms: Room[], f: Floor): Room[] {
  const byId = new Map(f.rooms.map((m, i) => [m.id, f.rects[i]] as const));
  return rooms.map(r => {
    const rc = byId.get(r.id);
    if (!rc) return r;
    return { ...r, type: rc.type, name: rc.name, fx: rc.x + rc.w / 2, fy: rc.y + rc.h / 2, box: { x: rc.x, y: rc.y, w: rc.w, h: rc.h } };
  });
}

type ModelInput = Pick<VastuState, 'floorsData' | 'genCtx' | 'decl' | 'rot' | 'door' | 'curFloor' | 'rooms' | 'W' | 'D' | 'unit' | 'design' | 'upper'>;

const UPPER_NAMES = { first: ['First', '1'], second: ['Second', '2'], third: ['Third', '3'] } as const;

/** Floors and size (metres) to build in 3D: the designed house, else an uploaded plan whose rooms AI boxed. */
function modelSource(s: ModelInput): { floors: Floor[]; W: number; D: number } | null {
  if (s.floorsData?.length && s.genCtx) return { floors: s.floorsData, W: s.genCtx.W * FT, D: s.genCtx.D * FT };
  if (!s.W || !s.D) return null;
  const k = s.unit === 'm' ? 1 : FT, W = s.W * k, D = s.D * k;
  const f = tracedFloor(s.rooms, W, D, s.door);
  if (!f) return null;
  // Upper floors uploaded on their own, stacked in order (a floor AI could not box is left out).
  const ups = [...(s.upper ?? [])].sort((a, b) => Object.keys(UPPER_NAMES).indexOf(a.name) - Object.keys(UPPER_NAMES).indexOf(b.name))
    .map((u): Floor | null => {
      const uf = tracedFloor(u.rooms, W, D, null);
      return uf ? { ...uf, name: UPPER_NAMES[u.name][0], short: UPPER_NAMES[u.name][1] } : null;
    })
    .filter((x): x is Floor => !!x);
  return { floors: [f, ...ups], W, D };
}

/** Can this project be shown in 3D? */
export function has3dModel(s: ModelInput): boolean {
  return !!modelSource(s);
}

/** The house of a project in 3D (designed, or traced from an uploaded plan); null when there is nothing to build. */
export function houseModel(s: ModelInput): House3D | null {
  const src = modelSource(s);
  if (!src) return null;
  const { floors, W, D } = src;
  const groundDoor = floors[0]?.door ?? null;
  const out = groundDoor ? doorSide(floors[0].B, groundDoor) : null;
  const n = out === 'top' ? [0, -1] : out === 'left' ? [-1, 0] : out === 'right' ? [1, 0] : [0, 1];
  return {
    W, D,
    storeys: floors.map((f, i) => storey(f, i, W, D, groundDoor, s.design?.openings)),
    northDeg: -s.rot,
    door: groundDoor ? { x: (groundDoor.fx - 0.5) * W, z: (groundDoor.fy - 0.5) * D, nx: n[0], nz: n[1] } : null,
  };
}

/** Solid pieces of a wall around its openings: [start, end, bottom, top] in metres along the wall. */
export function wallPieces(w: Wall3D): [number, number, number, number][] {
  const L = Math.hypot(w.x2 - w.x1, w.z2 - w.z1), out: [number, number, number, number][] = [];
  const holes = [...w.openings].sort((a, b) => a.at - b.at).map(o => ({ a: Math.max(0, o.at - o.width / 2), b: Math.min(L, o.at + o.width / 2), o }));
  let pos = 0;
  for (const h of holes) {
    if (h.a > pos) out.push([pos, h.a, 0, WALL_H]);
    if (h.o.bottom > 0) out.push([h.a, h.b, 0, h.o.bottom]);
    if (h.o.top < WALL_H) out.push([h.a, h.b, h.o.top, WALL_H]);
    pos = Math.max(pos, h.b);
  }
  if (pos < L) out.push([pos, L, 0, WALL_H]);
  return out.filter(p => p[1] - p[0] > 0.01 && p[3] - p[2] > 0.01);
}

/**
 * Can a person at (x, z) step to (nx, nz) on this storey? Blocked by any solid wall piece lower than head
 * height within `radius` of the path (door gaps let you through, windows don't), or by furniture boxes.
 */
export function canWalk(st: Storey3D, nx: number, nz: number, radius = 0.25, obstacles: { x: number; z: number; hx: number; hz: number }[] = []): boolean {
  // Furniture: boxes on the floor, grown by the person's radius.
  if (obstacles.some(o => Math.abs(nx - o.x) < o.hx + radius && Math.abs(nz - o.z) < o.hz + radius)) return false;
  for (const w of st.walls) {
    const dx = w.x2 - w.x1, dz = w.z2 - w.z1, L = Math.hypot(dx, dz);
    if (L < EPS) continue;
    const t = ((nx - w.x1) * dx + (nz - w.z1) * dz) / (L * L), along = t * L;
    const cx = w.x1 + Math.max(0, Math.min(1, t)) * dx, cz = w.z1 + Math.max(0, Math.min(1, t)) * dz;
    if (Math.hypot(nx - cx, nz - cz) > radius + w.thick / 2) continue;
    const inDoor = w.openings.some(o => o.bottom === 0 && Math.abs(along - o.at) < o.width / 2 - 0.1);
    if (!inDoor) return false;
  }
  return true;
}

/** Room under a point on a storey (null outside / in a corridor). */
export function slabAt(st: Storey3D, x: number, z: number): Slab3D | null {
  return st.slabs.find(sl => Math.abs(x - sl.x) <= sl.w / 2 && Math.abs(z - sl.z) <= sl.d / 2) ?? null;
}

export interface RoomSideOpenings {
  side: RoomSide;
  /** Wall length, metres. */
  L: number;
  outer: boolean;
  /** The user set this side (else the automatic window / door is shown). */
  picked: boolean;
  openings: OpeningSpec[];
}

/**
 * The four walls of a room on a storey with their openings, for the doors and windows editor: the user's picks,
 * else what the house gets automatically (window in an outer wall, door in an inner one, the main door). A
 * balcony's open side (railing, no wall) is left out.
 */
export function roomOpenings(s: ModelInput, storeyIndex: number, roomId: string): RoomSideOpenings[] {
  const src = modelSource(s);
  const f = src?.floors[storeyIndex];
  const i = f ? f.rooms.findIndex(m => m.id === roomId) : -1;
  if (!src || !f || i < 0) return [];
  const r = f.rects[i], { W, D } = src;
  const bare = storey({ ...f, rects: [r], rooms: [f.rooms[i]], open: [] }, storeyIndex, W, D, storeyIndex === 0 ? src.floors[0].door : null, s.design?.openings);
  const B = f.B;
  const onOutline = (side: RoomSide) =>
    side === 'top' ? Math.abs(r.y - B.y) < EPS : side === 'bottom' ? Math.abs(r.y + r.h - B.y - B.h) < EPS
    : side === 'left' ? Math.abs(r.x - B.x) < EPS : Math.abs(r.x + r.w - B.x - B.w) < EPS;
  const out: RoomSideOpenings[] = [];
  for (const side of ROOM_SIDES) {
    const L = side === 'top' || side === 'bottom' ? r.w * W : r.h * D;
    const picked = s.design?.openings?.[openingKey(storeyIndex, roomId, side)];
    if (picked) { out.push({ side, L, outer: onOutline(side), picked: true, openings: picked }); continue; }
    // The room alone: its own wall on this side, with the automatic openings (main door / window / door).
    const x0 = (r.x - 0.5) * W, z0 = (r.y - 0.5) * D, x1 = (r.x + r.w - 0.5) * W, z1 = (r.y + r.h - 0.5) * D;
    const wall = bare.walls.find(w =>
      side === 'top' ? Math.abs(w.z1 - z0) < 1e-3 && Math.abs(w.z2 - z0) < 1e-3
      : side === 'bottom' ? Math.abs(w.z1 - z1) < 1e-3 && Math.abs(w.z2 - z1) < 1e-3
      : side === 'left' ? Math.abs(w.x1 - x0) < 1e-3 && Math.abs(w.x2 - x0) < 1e-3
      : Math.abs(w.x1 - x1) < 1e-3 && Math.abs(w.x2 - x1) < 1e-3);
    if (!wall) continue;
    // The floor's outline is kept, so an inner side gets the automatic door and an outer one its window.
    const outer = onOutline(side);
    const auto: OpeningSpec[] = wall.openings.map(o => ({ type: o.type ?? (o.kind === 'main' ? 'main' : o.kind === 'door' ? 'door' : 'window'), at: o.at / L, w: o.width }));
    out.push({ side, L, outer, picked: false, openings: auto });
  }
  return out;
}
