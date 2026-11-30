// Interior finishes of the 3D house (Leadhood only): what makes a room read as finished and lived in — stone
// skirting, window boards and trims, curtains or blinds at the windows, a stone TV wall in the living, a headboard
// panel in the master bedroom, tiles to 7 ft in toilets, a backsplash behind the kitchen counter, switchboards by
// the doors and wall lights by the beds. Pure data in metres (scene axes as lib/house3d.ts): each part sits on a
// room's wall face, placed by distance along the face, so nothing runs through a door or a window.

import { FT } from './geo';
import { FURNITURE, type FurnitureItem } from './furniture';
import { WALL_H, type Storey3D } from './house3d';
import type { RoomSide, RoomType } from './types';
import type { DetailBox } from './details';

const EPS = 1e-3;
/** Toilet tiles up to 7 ft; kitchen backsplash between the counter and the wall cabinets. */
export const TILE_TOP = 7 * FT;
export const SPLASH = { bottom: 0.9, top: 1.5 } as const;
/** Switchboards at 4 ft, wall lights at about 5.5 ft. */
export const SWITCH_Y = 1.2, SCONCE_Y = 1.65;
/** Tops of the tall finishes stay under a false ceiling (its band hangs about 0.35 m). */
const TALL_TOP = WALL_H - 0.38;

export interface FaceHole {
  /** Along the face from its start, metres. */
  a: number;
  b: number;
  bottom: number;
  top: number;
  kind: 'door' | 'main' | 'window';
  glass: boolean;
  ventilator: boolean;
}

/** One stretch of wall as a room sees it: the plane of the wall's face on the room's side. */
export interface RoomFace {
  roomId: string;
  type: RoomType;
  side: RoomSide;
  /** Start of the face on the floor (on the face plane), unit direction along it (+x or +z) and into the room. */
  ox: number;
  oz: number;
  ux: number;
  uz: number;
  nx: number;
  nz: number;
  L: number;
  /** Thickness of the wall behind (window reveals). */
  thick: number;
  outer: boolean;
  holes: FaceHole[];
}

/**
 * The wall faces of every room on a storey (open cells and rooms outside the walls left out). Each face runs
 * between the faces of the walls at its ends, so finishes stop at the corners instead of entering the next wall.
 */
export function roomFaces(st: Storey3D): RoomFace[] {
  const out: RoomFace[] = [];
  const horiz = st.walls.filter(w => Math.abs(w.z1 - w.z2) < EPS), vert = st.walls.filter(w => Math.abs(w.x1 - w.x2) < EPS);
  /** Walls on a line (h: z = line) overlapping [lo, hi] along it. */
  const on = (h: boolean, line: number, lo: number, hi: number) =>
    (h ? horiz : vert).filter(w => Math.abs((h ? w.z1 : w.x1) - line) < EPS && Math.max(h ? w.x1 : w.z1, h ? w.x2 : w.z2) > lo + EPS && Math.min(h ? w.x1 : w.z1, h ? w.x2 : w.z2) < hi - EPS);
  const half = (h: boolean, line: number, lo: number, hi: number) => Math.max(0, ...on(h, line, lo, hi).map(w => w.thick / 2));
  for (const sl of st.slabs) {
    if (!sl.roomId || sl.outside || sl.type === 'open') continue;
    const x0 = sl.x - sl.w / 2, x1 = sl.x + sl.w / 2, z0 = sl.z - sl.d / 2, z1 = sl.z + sl.d / 2;
    const edges: { side: RoomSide; h: boolean; line: number; lo: number; hi: number; n: 1 | -1 }[] = [
      { side: 'top', h: true, line: z0, lo: x0, hi: x1, n: 1 },
      { side: 'bottom', h: true, line: z1, lo: x0, hi: x1, n: -1 },
      { side: 'left', h: false, line: x0, lo: z0, hi: z1, n: 1 },
      { side: 'right', h: false, line: x1, lo: z0, hi: z1, n: -1 },
    ];
    for (const e of edges) {
      // the walls at the two ends of this edge (the room's other sides) trim it
      const lo = e.lo + half(!e.h, e.lo, e.h ? z0 : x0, e.h ? z1 : x1), hi = e.hi - half(!e.h, e.hi, e.h ? z0 : x0, e.h ? z1 : x1);
      for (const w of on(e.h, e.line, lo, hi)) {
        const ws = e.h ? Math.min(w.x1, w.x2) : Math.min(w.z1, w.z2), we = e.h ? Math.max(w.x1, w.x2) : Math.max(w.z1, w.z2);
        const a = Math.max(lo, ws), b = Math.min(hi, we);
        if (b - a < 0.2) continue;
        const dir = (e.h ? w.x2 - w.x1 : w.z2 - w.z1) >= 0 ? 1 : -1, start = e.h ? w.x1 : w.z1;
        const holes: FaceHole[] = w.openings
          .map(o => {
            const c = start + dir * o.at;
            return { a: Math.max(0, c - o.width / 2 - a), b: Math.min(b - a, c + o.width / 2 - a), c, o };
          })
          .filter(h => h.c > a - EPS && h.c < b + EPS && h.b - h.a > 0.05)
          .map(({ a: ha, b: hb, o }) => ({ a: ha, b: hb, bottom: o.bottom, top: o.top, kind: o.kind, glass: !!o.glass, ventilator: o.type === 'ventilator' }))
          .sort((p, q) => p.a - q.a);
        const off = w.thick / 2;
        out.push({
          roomId: sl.roomId, type: sl.type as RoomType, side: e.side,
          ox: e.h ? a : e.line + e.n * off, oz: e.h ? e.line + e.n * off : a,
          ux: e.h ? 1 : 0, uz: e.h ? 0 : 1, nx: e.h ? 0 : e.n, nz: e.h ? e.n : 0,
          L: b - a, thick: w.thick, outer: w.outer, holes,
        });
      }
    }
  }
  return out;
}

/** Stretches [a, b] of a face with no opening in the height band [lo, hi]. */
export function solidRuns(f: RoomFace, lo: number, hi: number, minLen = 0.05): [number, number][] {
  const runs: [number, number][] = [];
  let from = 0;
  for (const h of f.holes) {
    if (h.top <= lo + EPS || h.bottom >= hi - EPS) continue;
    if (h.a > from + minLen) runs.push([from, h.a]);
    from = Math.max(from, h.b);
  }
  if (f.L > from + minLen) runs.push([from, f.L]);
  return runs;
}

/** Rectangles [a, b, bottom, top] covering the band [lo, hi] of a stretch [s, e] of a face, around its openings. */
export function bandPieces(f: RoomFace, lo: number, hi: number, s = 0, e = f.L): [number, number, number, number][] {
  const out: [number, number, number, number][] = [];
  let pos = s;
  for (const h of f.holes) {
    const ha = Math.max(s, h.a), hb = Math.min(e, h.b);
    if (hb <= ha || h.top <= lo || h.bottom >= hi) continue;
    if (ha > pos) out.push([pos, ha, lo, hi]);
    if (h.bottom > lo) out.push([ha, hb, lo, Math.min(hi, h.bottom)]);
    if (h.top < hi) out.push([ha, hb, Math.max(lo, h.top), hi]);
    pos = Math.max(pos, hb);
  }
  if (pos < e) out.push([pos, e, lo, hi]);
  return out.filter(p => p[1] - p[0] > 0.02 && p[3] - p[2] > 0.02);
}

export type FinishPart =
  /** Stone skirting along a stretch (the room's floor stone). */
  | { kind: 'skirting'; face: number; a: number; b: number }
  /** Stone window board at the bottom of a window, and a painted trim round it. */
  | { kind: 'sill'; face: number; a: number; b: number; y: number }
  | { kind: 'trim'; face: number; a: number; b: number; bottom: number; top: number; sill: boolean }
  /** Curtains: a rod over [a, b], open drapes at both ends and a sheer across the opening [ha, hb]. */
  | { kind: 'curtain'; face: number; a: number; b: number; ha: number; hb: number; top: number }
  /** A blind set in the window's reveal: venetian (kitchen) or roller (toilet). */
  | { kind: 'blind'; face: number; a: number; b: number; bottom: number; top: number; style: 'venetian' | 'roller' }
  /** Wall tiles (toilets) and backsplash (kitchen): rectangles on a face. */
  | { kind: 'tiles'; face: number; a: number; b: number; bottom: number; top: number }
  | { kind: 'splash'; face: number; a: number; b: number; bottom: number; top: number }
  /** Living: a stone feature wall [a, b] with fluted wooden panels [pa, pb] on each side. */
  | { kind: 'tvwall'; face: number; a: number; b: number; pa: number; pb: number; top: number }
  /** Master bedroom: a wooden wall panel [a, b] with an upholstered headboard [ha, hb]. */
  | { kind: 'headboard'; face: number; a: number; b: number; ha: number; hb: number; top: number }
  | { kind: 'switch'; face: number; at: number; y: number }
  | { kind: 'sconce'; face: number; at: number; y: number }
  /** Door handle on a leaf (both faces), scene metres; `rotY` = the leaf's turn. */
  | { kind: 'handle'; x: number; y: number; z: number; rotY: number; main: boolean };

const BEDROOMS = new Set<string>(['master_bedroom', 'bedroom', 'kids_bedroom', 'guest_bedroom']);
const CURTAINS = new Set<string>([...BEDROOMS, 'living', 'lounge', 'dining', 'study', 'office', 'pooja']);
const BLINDS = new Set<string>(['kitchen', 'toilet', 'utility']);

/** Is the point (x, z) inside the room's slab? */
const inRoom = (st: Storey3D, roomId: string, x: number, z: number) =>
  st.slabs.some(sl => sl.roomId === roomId && Math.abs(x - sl.x) <= sl.w / 2 && Math.abs(z - sl.z) <= sl.d / 2);

/** The face an item stands with its back against (its back within 0.4 m of it), and where along it. */
function backFace(faces: RoomFace[], idx: number[], it: FurnitureItem, depth: number): { face: number; at: number } | null {
  const a = ((it.rot + 180) * Math.PI) / 180, bx = Math.sin(a), bz = -Math.cos(a);
  let best: { face: number; at: number; gap: number } | null = null;
  for (const i of idx) {
    const f = faces[i];
    if (f.nx * bx + f.nz * bz > -0.9) continue;
    const gap = (it.x - f.ox) * f.nx + (it.z - f.oz) * f.nz - depth / 2;
    const at = (it.x - f.ox) * f.ux + (it.z - f.oz) * f.uz;
    if (gap < 0.4 && gap > -0.3 && at > -0.2 && at < f.L + 0.2 && (!best || gap < best.gap)) best = { face: i, at, gap };
  }
  return best && { face: best.face, at: best.at };
}

/** The longest stretch of the room's faces with no opening up to `hi` (a wall for a feature panel). */
function longestRun(faces: RoomFace[], idx: number[], hi: number, avoid?: (f: RoomFace) => boolean) {
  let best: { face: number; a: number; b: number } | null = null;
  for (const i of idx) {
    if (avoid?.(faces[i])) continue;
    for (const [a, b] of solidRuns(faces[i], 0, hi)) if (!best || b - a > best.b - best.a) best = { face: i, a, b };
  }
  return best;
}

/** The solid stretch of a face (no opening up to `hi`, at least `min` long) nearest `at`. */
function runNear(f: RoomFace, at: number, hi: number, min: number): [number, number] | null {
  const gap = ([a, b]: [number, number]) => (at < a ? a - at : at > b ? at - b : 0);
  return solidRuns(f, 0, hi).filter(([a, b]) => b - a >= min).sort((p, q) => gap(p) - gap(q))[0] ?? null;
}

/** A stretch of width `w` centred on `at`, kept inside [a, b] (null when it does not fit `min`). */
function fit(at: number, w: number, [a, b]: [number, number], min: number): [number, number] | null {
  const ww = Math.min(w, b - a);
  if (ww < min) return null;
  const s = Math.min(b - ww, Math.max(a, at - ww / 2));
  return [s, s + ww];
}

/**
 * Every interior finish of a storey's rooms. `items` = the placed furniture (the bed sets the headboard wall, the
 * TV or sofa the TV wall, the counter the backsplash); `leaves` = the door leaves of archDetails (for handles).
 */
export function interiorFinishes(st: Storey3D, items: FurnitureItem[] = [], leaves: DetailBox[] = []): { faces: RoomFace[]; parts: FinishPart[] } {
  const faces = roomFaces(st), parts: FinishPart[] = [];
  const rooms = new Map<string, number[]>();
  faces.forEach((f, i) => rooms.set(f.roomId, [...(rooms.get(f.roomId) ?? []), i]));
  const mine = (roomId: string, kind: FurnitureItem['kind']) => items.filter(it => it.storey === st.index && it.kind === kind && inRoom(st, roomId, it.x, it.z));
  const size = (it: FurnitureItem) => (it.custom ? it.custom.size : FURNITURE[it.kind]);

  for (const [roomId, idx] of rooms) {
    const type = faces[idx[0]].type, wet = type === 'toilet';
    for (const i of idx) {
      const f = faces[i];
      // Skirting between doorways (toilets are tiled to 7 ft instead).
      if (!wet) for (const [a, b] of solidRuns(f, 0, 0.1)) parts.push({ kind: 'skirting', face: i, a, b });
      if (wet) for (const [a, b, bottom, top] of bandPieces(f, 0, TILE_TOP)) parts.push({ kind: 'tiles', face: i, a, b, bottom, top });
      for (const [hi, h] of f.holes.entries()) {
        if (h.kind === 'window' && !h.glass) {
          if (!wet) parts.push({ kind: 'sill', face: i, a: h.a, b: h.b, y: h.bottom });
          parts.push({ kind: 'trim', face: i, a: h.a, b: h.b, bottom: h.bottom, top: h.top, sill: !wet });
          if (BLINDS.has(type) || h.ventilator) {
            if (!h.ventilator) parts.push({ kind: 'blind', face: i, a: h.a, b: h.b, bottom: h.bottom, top: h.top, style: type === 'kitchen' ? 'venetian' : 'roller' });
            continue;
          }
        }
        if (h.kind === 'main') parts.push({ kind: 'trim', face: i, a: h.a, b: h.b, bottom: 0, top: h.top, sill: false });
        const drape = (h.kind === 'window' || h.glass) && !h.ventilator && CURTAINS.has(type);
        if (drape) {
          // Rod 25 cm past each side, but clear of the next opening and the room's corners.
          const prev = f.holes[hi - 1], next = f.holes[hi + 1];
          const a = Math.max(0.04, h.a - 0.28, prev ? prev.b + 0.08 : 0), b = Math.min(f.L - 0.04, h.b + 0.28, next ? next.a - 0.08 : f.L);
          parts.push({ kind: 'curtain', face: i, a, b, ha: h.a, hb: h.b, top: Math.min(h.top + 0.18, TALL_TOP) });
        }
        // Switchboard on the latch side of a doorway (the leaf opens against the other side), else the other side.
        if (h.bottom === 0) {
          const runs = solidRuns(f, 0, WALL_H);
          const ok = (at: number) => runs.some(([a, b]) => at - 0.1 >= a && at + 0.1 <= b);
          const at = [h.b + 0.22, h.a - 0.22].find(ok);
          if (at != null && !parts.some(p => p.kind === 'switch' && p.face === i && Math.abs(p.at - at) < 0.4)) parts.push({ kind: 'switch', face: i, at, y: SWITCH_Y });
        }
      }
    }

    if (type === 'kitchen') {
      // Backsplash behind the counter run (and the hob in it), else along the longest wall.
      const runs = [...mine(roomId, 'counter'), ...mine(roomId, 'stove')]
        .map(it => ({ hit: backFace(faces, idx, it, size(it).d), w: size(it).w }))
        .filter((r): r is { hit: { face: number; at: number }; w: number } => !!r.hit);
      const longest = runs.length ? null : longestRun(faces, idx, SPLASH.top);
      const spans = runs.length ? runs.map(r => ({ face: r.hit.face, a: r.hit.at - r.w / 2, b: r.hit.at + r.w / 2 })) : longest ? [longest] : [];
      const done: { face: number; a: number; b: number }[] = [];
      for (const s of spans) {
        const a = Math.max(0, s.a), b = Math.min(faces[s.face].L, s.b);
        // overlapping counter + hob: one stretch
        const prev = done.find(d => d.face === s.face && d.a < b && d.b > a);
        if (prev) { prev.a = Math.min(prev.a, a); prev.b = Math.max(prev.b, b); } else if (b - a > 0.2) done.push({ face: s.face, a, b });
      }
      for (const d of done) for (const [a, b, bottom, top] of bandPieces(faces[d.face], SPLASH.bottom, SPLASH.top, d.a, d.b)) parts.push({ kind: 'splash', face: d.face, a, b, bottom, top });
    }

    if (type === 'living' || type === 'lounge') {
      // TV wall: where the TV hangs, else the wall the sofa faces, else the longest blank wall (not the front one).
      const tv = mine(roomId, 'tv')[0], sofa = mine(roomId, 'sofa')[0];
      let spot: { face: number; at: number } | null = tv ? backFace(faces, idx, tv, size(tv).d) : null;
      if (!spot && sofa) {
        const a = (sofa.rot * Math.PI) / 180, fx = Math.sin(a), fz = -Math.cos(a);
        const facing = idx.filter(i => faces[i].nx * fx + faces[i].nz * fz < -0.9);
        const r = longestRun(faces, facing, TALL_TOP);
        if (r) {
          const f = faces[r.face], at = (sofa.x - f.ox) * f.ux + (sofa.z - f.oz) * f.uz;
          spot = { face: r.face, at: Math.min(r.b, Math.max(r.a, at)) };
        }
      }
      if (!spot) {
        const r = longestRun(faces, idx, TALL_TOP, f => f.holes.some(h => h.kind === 'main'));
        if (r) spot = { face: r.face, at: (r.a + r.b) / 2 };
      }
      let run = spot && runNear(faces[spot.face], spot.at, TALL_TOP, 1.5);
      if (!run) {
        // the TV / sofa wall has no blank stretch wide enough: the longest blank wall instead
        const r = longestRun(faces, idx, TALL_TOP, f => f.holes.some(h => h.kind === 'main'));
        spot = r && { face: r.face, at: (r.a + r.b) / 2 };
        run = r && ([r.a, r.b] as [number, number]);
      }
      const span = spot && run && fit(spot.at, 3.6, [run[0] + 0.15, run[1] - 0.15], 1.2);
      if (spot && span) {
        const stone = Math.min(1.8, (span[1] - span[0]) * 0.55), c = (span[0] + span[1]) / 2;
        parts.push({ kind: 'tvwall', face: spot.face, a: c - stone / 2, b: c + stone / 2, pa: span[0], pb: span[1], top: TALL_TOP });
      }
    }

    if (BEDROOMS.has(type)) {
      // The bed's head wall: a panel and headboard in the master bedroom, a wall light each side in every bedroom.
      const bed = mine(roomId, 'bed')[0];
      const hit = bed ? backFace(faces, idx, bed, size(bed).d) : null;
      const bw = bed ? size(bed).w : FURNITURE.bed.w;
      let spot = hit, run = hit && runNear(faces[hit.face], hit.at, 2.2, bw + 0.2);
      if (!run) {
        const r = longestRun(faces, idx, 2.2);
        spot = r && r.b - r.a > bw + 0.2 ? { face: r.face, at: (r.a + r.b) / 2 } : null;
        run = spot && r && ([r.a, r.b] as [number, number]);
      }
      if (spot && run) {
        if (type === 'master_bedroom') {
          const panel = fit(spot.at, bw + 1.4, [run[0] + 0.1, run[1] - 0.1], bw);
          const head = fit(spot.at, bw + 0.3, panel ?? run, bw * 0.8);
          if (panel && head) parts.push({ kind: 'headboard', face: spot.face, a: panel[0], b: panel[1], ha: head[0], hb: head[1], top: Math.min(2.4, TALL_TOP) });
        }
        for (const s of [-1, 1]) {
          const at = spot.at + s * (bw / 2 + 0.32);
          if (at > run[0] + 0.12 && at < run[1] - 0.12) parts.push({ kind: 'sconce', face: spot.face, at, y: SCONCE_Y });
        }
      }
    }
  }

  // Handles on every door leaf of this storey: at the leaf's free end (the end away from the walls), 1 m up.
  const dist = (x: number, z: number) => Math.min(...st.walls.map(w => {
    const dx = w.x2 - w.x1, dz = w.z2 - w.z1, L2 = dx * dx + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((x - w.x1) * dx + (z - w.z1) * dz) / L2));
    return Math.hypot(x - w.x1 - t * dx, z - w.z1 - t * dz);
  }));
  for (const b of leaves) {
    if (b.storey !== st.index || (b.kind !== 'innerdoor' && b.kind !== 'door')) continue;
    const cx = Math.cos(b.rotY), cz = -Math.sin(b.rotY), half = b.w / 2 - (b.kind === 'door' ? 0.1 : 0.07);
    const ends = [1, -1].map(s => ({ x: b.x + cx * half * s, z: b.z + cz * half * s }));
    const free = dist(ends[0].x, ends[0].z) >= dist(ends[1].x, ends[1].z) ? ends[0] : ends[1];
    parts.push({ kind: 'handle', x: free.x, z: free.z, y: b.y - b.h / 2 + (b.kind === 'door' ? 1.05 : 1.0), rotY: b.rotY, main: b.kind === 'door' });
  }
  return { faces, parts };
}

/** A point on a face: `at` along it, `y` up from the storey floor, `off` out into the room. */
export function facePoint(f: RoomFace, at: number, off = 0): { x: number; z: number } {
  return { x: f.ox + f.ux * at + f.nx * off, z: f.oz + f.uz * at + f.nz * off };
}
