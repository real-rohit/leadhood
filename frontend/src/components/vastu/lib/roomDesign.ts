// Room design (Leadhood only): every surface of a room the user designs — each wall (paint, stone cladding,
// wallpaper, wood or fluted panels, a feature wall, a dado), the skirting, a border strip round the floor, the
// ceiling's paint and light plan, the bathroom (tiles, vanity, WC, shower or tub, niche, mirror cabinet, fittings)
// and the modular kitchen (layout fitted to the walls clear of doors and windows, cabinets, counter, backsplash).
// Pure data in metres (scene axes as lib/house3d.ts) and quantities in feet for the Builder.

import { FT } from './geo';
import { WALL_H, type House3D, type Storey3D } from './house3d';
import { TILE_TOP, bandPieces, roomFaces, solidRuns, type RoomFace } from './interiors';
import type { RoomSide, StoneRef, VastuState } from './types';

const EPS = 1e-6;
const SQFT = FT * FT;

export type WallKind = 'paint' | 'stone' | 'wallpaper' | 'wood' | 'fluted';
export const WALL_KINDS: WallKind[] = ['paint', 'stone', 'wallpaper', 'wood', 'fluted'];
/** Wallpaper patterns and wood tones drawn in 3D (three/RoomDesign3D.tsx). */
export const WALLPAPERS = ['damask', 'stripe', 'linen', 'geometric', 'leaf', 'brick'] as const;
export type Wallpaper = (typeof WALLPAPERS)[number];
export const WOODS = ['walnut', 'oak', 'teak', 'ash'] as const;
export type Wood = (typeof WOODS)[number];

/** One wall of a room. Absent fields fall back to the room's wall finish (HouseDesign.wallFinish) / plain paint. */
export interface WallDesign {
  kind: WallKind;
  /** Paint colour (#rrggbb) for 'paint', and above a dado. */
  color?: string;
  stone?: StoneRef;
  paper?: Wallpaper;
  wood?: Wood;
  /** A feature wall: the finish gets an LED reveal round it. */
  feature?: boolean;
  /** Dado: stone up to this height (m) under the finish; 0 / absent = none. */
  dado?: number;
  dadoStone?: StoneRef;
}

export type CeilingColour = string;
export type StripColour = 'warm' | 'neutral' | 'cool' | 'blue' | 'pink';
export const STRIP_COLOURS: StripColour[] = ['warm', 'neutral', 'cool', 'blue', 'pink'];
export type CeilingFeature = 'none' | 'pendant' | 'chandelier' | 'fan';
export const CEILING_FEATURES: CeilingFeature[] = ['none', 'pendant', 'chandelier', 'fan'];

export type TileSize = '300x300' | '300x600' | '600x1200' | '800x1600';
export const TILE_SIZES_BATH: TileSize[] = ['300x300', '300x600', '600x1200', '800x1600'];
export type TilePattern = 'stack' | 'brick' | 'vertical';
export type Fittings = 'chrome' | 'black' | 'gold';
export interface BathDesign {
  /** Wall tile: a stone / catalog tile; absent = white ceramic. */
  tile?: StoneRef | null;
  size: TileSize;
  pattern: TilePattern;
  /** Tiles to 7 ft or up to the ceiling. */
  height: '7ft' | 'full';
  vanity: boolean;
  vanityTop?: StoneRef | null;
  wc: 'wall' | 'floor';
  wet: 'glass' | 'tub' | 'none';
  niche: boolean;
  mirror: boolean;
  fittings: Fittings;
}
export const BATH_DEFAULT: BathDesign = { size: '300x600', pattern: 'stack', height: '7ft', vanity: true, wc: 'wall', wet: 'glass', niche: true, mirror: true, fittings: 'chrome' };

export type KitchenLayout = 'straight' | 'L' | 'U' | 'parallel' | 'island';
export const KITCHEN_LAYOUTS: KitchenLayout[] = ['straight', 'L', 'U', 'parallel', 'island'];
export const SHUTTERS = ['white', 'grey', 'walnut', 'sage', 'navy', 'oak'] as const;
export type Shutter = (typeof SHUTTERS)[number];
export type Handle = 'profile' | 'bar' | 'knob' | 'push';
export const HANDLES: Handle[] = ['profile', 'bar', 'knob', 'push'];
export interface KitchenDesign {
  layout: KitchenLayout;
  shutter: Shutter;
  handle: Handle;
  /** Counter stone; absent = the house's counter finish (HouseDesign.counterFinish) or black granite. */
  counter?: StoneRef | null;
  /** Backsplash: the counter stone carried up, ceramic tiles, or a stone of its own. */
  splash: 'counter' | 'tile' | 'stone';
  splashStone?: StoneRef | null;
  wallUnits: boolean;
  tall: boolean;
}
export const KITCHEN_DEFAULT: KitchenDesign = { layout: 'L', shutter: 'white', handle: 'profile', splash: 'counter', wallUnits: true, tall: true };

/** Everything designed in one room (HouseDesign.rooms[roomId]). */
export interface RoomDesign {
  walls?: Partial<Record<RoomSide, WallDesign>>;
  /** Skirting stone; absent = the floor stone; null = no skirting. */
  skirting?: StoneRef | null;
  /** A border / inlay strip round the floor, `width` metres, `gap` metres in from the walls. */
  border?: { stone: StoneRef; width: number; gap: number } | null;
  bath?: BathDesign;
  kitchen?: KitchenDesign;
}

// ---------- kitchen fitting ----------

/** Base cabinets 600 deep, top at 900; wall units 350 deep between 1500 and 2200; tall unit 600 wide. */
export const KITCHEN = { depth: 0.6, top: 0.9, wallLo: 1.5, wallHi: 2.2, wallDepth: 0.35, tallW: 0.6, tallH: 2.2, minRun: 0.6, island: { w: 1.8, d: 0.9, clear: 1.0 } } as const;

export interface KitchenRun { face: number; a: number; b: number }
export interface KitchenFit {
  /** Base cabinet runs along faces (a, b along the face). */
  base: KitchenRun[];
  /** Wall cabinets (over the base runs, clear of windows). */
  wall: KitchenRun[];
  tall: KitchenRun | null;
  sink: { face: number; at: number } | null;
  hob: { face: number; at: number } | null;
  /** Free-standing island, scene metres, `along` = its long side runs along x (true) or z. */
  island: { x: number; z: number; w: number; d: number; alongX: boolean } | null;
}

/** Stretches of a face free of doors (anything reaching below the counter top) and long enough for cabinets. */
function baseRuns(f: RoomFace): [number, number][] {
  return solidRuns(f, 0, KITCHEN.top - 0.05, KITCHEN.minRun);
}

const longest = (runs: [number, number][]) => runs.reduce<[number, number] | null>((b, r) => (!b || r[1] - r[0] > b[1] - b[0] ? r : b), null);

/** Do faces i and j meet at a corner? Returns the end of j ('a' | 'b') that touches face i, else null. */
function cornerEnd(fi: RoomFace, fj: RoomFace): 'a' | 'b' | null {
  if (Math.abs(fi.ux * fj.ux + fi.uz * fj.uz) > 0.5) return null;
  for (const [end, at] of [['a', 0], ['b', fj.L]] as const) {
    const x = fj.ox + fj.ux * at, z = fj.oz + fj.uz * at;
    // distance from that end to face i's plane, and within face i's length
    const dn = (x - fi.ox) * fi.nx + (z - fi.oz) * fi.nz, along = (x - fi.ox) * fi.ux + (z - fi.oz) * fi.uz;
    if (Math.abs(dn) < 0.05 && along > -0.05 && along < fi.L + 0.05) return end;
  }
  return null;
}

/**
 * Fit a modular kitchen to a room's faces (all faces of one room): the main run on the wall with the longest
 * door-free stretch, the other legs on the walls meeting it (L, U) or facing it (parallel), an island when the room
 * is wide enough. Legs give up the corner the main run already fills. Wall units over the base, clear of windows;
 * the tall unit at the main run's end away from the door; the sink under a window when one is over the counter.
 */
export function fitKitchen(faces: RoomFace[], idx: number[], layout: KitchenLayout, wantTall = true): KitchenFit {
  const fit: KitchenFit = { base: [], wall: [], tall: null, sink: null, hob: null, island: null };
  const cand = idx.map(i => ({ i, run: longest(baseRuns(faces[i])) })).filter((c): c is { i: number; run: [number, number] } => !!c.run)
    .sort((p, q) => (q.run[1] - q.run[0]) - (p.run[1] - p.run[0]));
  if (!cand.length) return fit;
  const main = cand[0], fm = faces[main.i];
  fit.base.push({ face: main.i, a: main.run[0], b: main.run[1] });
  const touchesMain = (c: { i: number }) => cornerEnd(fm, faces[c.i]);
  const parallel = (c: { i: number }) => faces[c.i].nx * fm.nx + faces[c.i].nz * fm.nz < -0.9;
  /** A leg on face c: trimmed by the main run's depth at the corner it shares with the main run. */
  const leg = (c: { i: number; run: [number, number] }) => {
    const f = faces[c.i], end = cornerEnd(fm, f);
    let [a, b] = c.run;
    if (end === 'a' && a < KITCHEN.depth) a = KITCHEN.depth;
    if (end === 'b' && b > f.L - KITCHEN.depth) b = f.L - KITCHEN.depth;
    if (b - a >= KITCHEN.minRun) fit.base.push({ face: c.i, a, b });
  };
  const sides = cand.slice(1).filter(c => touchesMain(c));
  if (layout === 'L' || layout === 'U') sides.slice(0, layout === 'L' ? 1 : 2).forEach(leg);
  if (layout === 'parallel') {
    const opp = cand.slice(1).find(parallel);
    // the walkway between the two runs must stay at least 1 m
    if (opp) {
      const gap = Math.abs((faces[opp.i].ox - fm.ox) * fm.nx + (faces[opp.i].oz - fm.oz) * fm.nz);
      if (gap - 2 * KITCHEN.depth >= 1) fit.base.push({ face: opp.i, a: opp.run[0], b: opp.run[1] });
    }
  }
  if (layout === 'island') {
    // the island stands parallel to the main run, a 1 m walkway in front of it, if the room is deep enough
    const opp = idx.map(i => faces[i]).find(f => f.nx * fm.nx + f.nz * fm.nz < -0.9);
    const room = opp ? Math.abs((opp.ox - fm.ox) * fm.nx + (opp.oz - fm.oz) * fm.nz) : 0;
    const w = Math.min(KITCHEN.island.w, main.run[1] - main.run[0]);
    if (room >= KITCHEN.depth + 2 * KITCHEN.island.clear + KITCHEN.island.d && w >= 1.2) {
      const c = (main.run[0] + main.run[1]) / 2, off = KITCHEN.depth + KITCHEN.island.clear + KITCHEN.island.d / 2;
      fit.island = { x: fm.ox + fm.ux * c + fm.nx * off, z: fm.oz + fm.uz * c + fm.nz * off, w, d: KITCHEN.island.d, alongX: Math.abs(fm.ux) > 0.5 };
    }
  }
  // Tall unit: the main run's end farther from a door on that face.
  const mrun = fit.base[0];
  if (wantTall && mrun.b - mrun.a >= KITCHEN.tallW + 1.2) {
    const doors = fm.holes.filter(h => h.bottom < EPS).map(h => (h.a + h.b) / 2);
    const nearA = doors.length ? Math.min(...doors.map(d => Math.abs(d - mrun.a))) : Infinity, nearB = doors.length ? Math.min(...doors.map(d => Math.abs(d - mrun.b))) : 0;
    // a leg in the corner at that end of the main run blocks a tall unit there
    const atEnd = nearA >= nearB ? 'a' : 'b';
    const legThere = fit.base.slice(1).some(r => cornerEnd(faces[r.face], fm) === atEnd);
    if (!legThere) {
      fit.tall = atEnd === 'a' ? { face: main.i, a: mrun.a, b: mrun.a + KITCHEN.tallW } : { face: main.i, a: mrun.b - KITCHEN.tallW, b: mrun.b };
      if (atEnd === 'a') mrun.a += KITCHEN.tallW; else mrun.b -= KITCHEN.tallW;
    }
  }
  // Sink under a window over a run, else a third along the main run; hob at least 0.9 m away on the main run.
  for (const r of fit.base) {
    const w = faces[r.face].holes.find(h => h.kind === 'window' && h.bottom >= KITCHEN.top - 0.05 && (h.a + h.b) / 2 > r.a + 0.4 && (h.a + h.b) / 2 < r.b - 0.4);
    if (w) { fit.sink = { face: r.face, at: (w.a + w.b) / 2 }; break; }
  }
  const m = fit.base[0];
  if (!fit.sink) fit.sink = { face: m.face, at: m.a + Math.max(0.45, (m.b - m.a) / 3) };
  const hobRun = fit.base.find(r => r.face !== fit.sink!.face && r.b - r.a >= 0.9) ?? m;
  const hobAt = hobRun.face === fit.sink.face
    ? (fit.sink.at - hobRun.a > hobRun.b - fit.sink.at ? Math.max(hobRun.a + 0.45, fit.sink.at - 1.2) : Math.min(hobRun.b - 0.45, fit.sink.at + 1.2))
    : (hobRun.a + hobRun.b) / 2;
  if (Math.abs(hobAt - fit.sink.at) >= 0.9 || hobRun.face !== fit.sink.face) fit.hob = { face: hobRun.face, at: hobAt };
  // Wall units over every run, clear of windows and of the hob (the chimney hangs there).
  for (const r of fit.base) {
    for (const [a, b] of solidRuns(faces[r.face], KITCHEN.wallLo, KITCHEN.wallHi, 0.3)) {
      const lo = Math.max(a, r.a), hi = Math.min(b, r.b);
      const cuts: [number, number][] = fit.hob && fit.hob.face === r.face ? [[fit.hob.at - 0.45, fit.hob.at + 0.45]] : [];
      let from = lo;
      for (const [ca, cb] of cuts) { if (ca > from + 0.3 && ca < hi) fit.wall.push({ face: r.face, a: from, b: ca }); from = Math.max(from, cb); }
      if (hi - from >= 0.3) fit.wall.push({ face: r.face, a: from, b: hi });
    }
  }
  return fit;
}

// ---------- bathroom fitting ----------

export interface BathFit {
  /** Shower / tub corner on a face: [a, b] along it, `deep` metres out. */
  wet: { face: number; a: number; b: number; deep: number } | null;
  wc: { face: number; at: number } | null;
  vanity: { face: number; at: number; w: number } | null;
}

/** Wet zone in the corner farthest from the door, WC beside it, vanity on another solid stretch nearer the door. */
export function fitBath(faces: RoomFace[], idx: number[], wet: BathDesign['wet']): BathFit {
  const fit: BathFit = { wet: null, wc: null, vanity: null };
  const doorFace = idx.find(i => faces[i].holes.some(h => h.bottom < EPS));
  const df = doorFace != null ? faces[doorFace] : null;
  const door = df ? df.holes.find(h => h.bottom < EPS)! : null;
  const dp = df && door ? { x: df.ox + df.ux * (door.a + door.b) / 2, z: df.oz + df.uz * (door.a + door.b) / 2 } : null;
  const far = (f: RoomFace, at: number) => (dp ? Math.hypot(f.ox + f.ux * at - dp.x, f.oz + f.uz * at - dp.z) : at);
  const used: KitchenRun[] = [];
  const free = (i: number, a: number, b: number) => solidRuns(faces[i], 0, 1.2, 0.3).some(([p, q]) => a >= p - EPS && b <= q + EPS) && !used.some(u => u.face === i && a < u.b && b > u.a);
  // wet zone: the face corner end farthest from the door
  const want = wet === 'tub' ? 1.5 : 0.9, deep = wet === 'tub' ? 0.75 : 0.9;
  if (wet !== 'none') {
    let best: { face: number; a: number; b: number; d: number } | null = null;
    for (const i of idx) {
      const f = faces[i];
      if (f.L < want) continue;
      for (const [a, b] of [[0, want], [f.L - want, f.L]] as const) if (free(i, a, b) && (!best || far(f, (a + b) / 2) > best.d)) best = { face: i, a, b, d: far(f, (a + b) / 2) };
    }
    if (best) { fit.wet = { face: best.face, a: best.a, b: best.b, deep }; used.push({ face: best.face, a: best.a, b: best.b }); }
  }
  // WC: 0.8 m wide, far from the door, not in the wet zone (or in front of it)
  const spots: { face: number; at: number; d: number }[] = [];
  for (const i of idx) for (let at = 0.4; at <= faces[i].L - 0.4 + EPS; at += 0.1) if (free(i, at - 0.4, at + 0.4)) spots.push({ face: i, at, d: far(faces[i], at) });
  const blocked = (s: { face: number; at: number }) => !!fit.wet && fit.wet.face !== s.face && (() => {
    const f = faces[s.face], wf = faces[fit.wet!.face];
    // a WC on a face meeting the wet zone's face must clear the zone's depth
    const x = f.ox + f.ux * s.at, z = f.oz + f.uz * s.at, dn = (x - wf.ox) * wf.nx + (z - wf.oz) * wf.nz, al = (x - wf.ox) * wf.ux + (z - wf.oz) * wf.uz;
    return dn < fit.wet!.deep + 0.4 && al > fit.wet!.a - 0.4 && al < fit.wet!.b + 0.4;
  })();
  const wc = spots.filter(s => !blocked(s)).sort((p, q) => q.d - p.d)[0];
  if (wc) { fit.wc = { face: wc.face, at: wc.at }; used.push({ face: wc.face, a: wc.at - 0.4, b: wc.at + 0.4 }); }
  // vanity: 0.9 m (0.6 in a small toilet) nearest the door
  for (const w of [0.9, 0.6]) {
    const v = idx.flatMap(i => { const out: { face: number; at: number; d: number }[] = []; for (let at = w / 2; at <= faces[i].L - w / 2 + EPS; at += 0.1) if (free(i, at - w / 2, at + w / 2) && !blocked({ face: i, at })) out.push({ face: i, at, d: far(faces[i], at) }); return out; })
      .sort((p, q) => p.d - q.d)[0];
    if (v) { fit.vanity = { face: v.face, at: v.at, w }; break; }
  }
  return fit;
}

// ---------- quantities ----------

export interface RoomDesignQty {
  /** Wall finishes, sq ft (openings left out). */
  wallStone: number;
  wallpaper: number;
  wallWood: number;
  wallFluted: number;
  dado: number;
  featureLed: number;
  borderRft: number;
  bathTile: number;
  vanity: number;
  wcWall: number;
  glass: number;
  tub: number;
  niche: number;
  mirrorCab: number;
  kitBase: number;
  kitWall: number;
  kitTall: number;
  counterSqft: number;
  splashSqft: number;
  hob: number;
  chimney: number;
  island: number;
}
export const ROOM_QTY_ZERO: RoomDesignQty = {
  wallStone: 0, wallpaper: 0, wallWood: 0, wallFluted: 0, dado: 0, featureLed: 0, borderRft: 0,
  bathTile: 0, vanity: 0, wcWall: 0, glass: 0, tub: 0, niche: 0, mirrorCab: 0,
  kitBase: 0, kitWall: 0, kitTall: 0, counterSqft: 0, splashSqft: 0, hob: 0, chimney: 0, island: 0,
};

/** Top of the wall finishes: under a false ceiling's band (about 0.35 m), else the full wall. */
export const FINISH_TOP = WALL_H - 0.35;
const area = (f: RoomFace, lo: number, hi: number, s = 0, e = f.L) => bandPieces(f, lo, hi, s, e).reduce((t, p) => t + (p[1] - p[0]) * (p[3] - p[2]), 0);

/** Quantities of one storey's designed rooms (sq ft, rft, nos). */
export function storeyDesignQty(st: Storey3D, rooms: Record<string, RoomDesign> | undefined): RoomDesignQty {
  const q = { ...ROOM_QTY_ZERO };
  if (!rooms) return q;
  const faces = roomFaces(st), by = new Map<string, number[]>();
  faces.forEach((f, i) => by.set(f.roomId, [...(by.get(f.roomId) ?? []), i]));
  for (const [roomId, idx] of by) {
    const rd = rooms[roomId];
    if (!rd) continue;
    const type = faces[idx[0]].type;
    for (const i of idx) {
      const f = faces[i], w = rd.walls?.[f.side];
      if (!w) continue;
      const dado = type === 'toilet' || !w.dado ? 0 : Math.min(w.dado, FINISH_TOP);
      if (dado > 0) q.dado += area(f, 0, dado) / SQFT;
      const sq = area(f, dado, FINISH_TOP) / SQFT;
      if (w.kind === 'stone') q.wallStone += sq;
      if (w.kind === 'wallpaper') q.wallpaper += sq;
      if (w.kind === 'wood') q.wallWood += sq;
      if (w.kind === 'fluted') q.wallFluted += sq;
      if (w.feature && w.kind !== 'paint') q.featureLed += (2 * (FINISH_TOP - dado) + f.L) / FT;
    }
    if (rd.border) {
      const sl = st.slabs.find(s => s.roomId === roomId);
      if (sl) q.borderRft += (2 * (Math.max(0, sl.w - 2 * rd.border.gap) + Math.max(0, sl.d - 2 * rd.border.gap))) / FT;
    }
    if (type === 'toilet' && rd.bath) {
      const b = rd.bath, top = b.height === 'full' ? FINISH_TOP : TILE_TOP;
      q.bathTile += idx.reduce((t, i) => t + area(faces[i], 0, top), 0) / SQFT;
      const fit = fitBath(faces, idx, b.wet);
      if (b.vanity && fit.vanity) q.vanity += 1;
      if (b.wc === 'wall' && fit.wc) q.wcWall += 1;
      if (b.wet === 'glass' && fit.wet) q.glass += ((fit.wet.b - fit.wet.a) + fit.wet.deep) * 2 / SQFT;
      if (b.wet === 'tub' && fit.wet) q.tub += 1;
      if (b.niche) q.niche += 1;
      if (b.mirror) q.mirrorCab += 1;
    }
    if (type === 'kitchen' && rd.kitchen) {
      const k = rd.kitchen, fit = fitKitchen(faces, idx, k.layout, k.tall);
      const runs = fit.base.reduce((t, r) => t + r.b - r.a, 0);
      q.kitBase += runs / FT;
      if (k.wallUnits) q.kitWall += fit.wall.reduce((t, r) => t + r.b - r.a, 0) / FT;
      if (fit.tall) q.kitTall += 1;
      if (fit.island) q.island += 1;
      q.counterSqft += (runs * (KITCHEN.depth + 0.02) + (fit.island ? (fit.island.w + 0.05) * (fit.island.d + 0.05) : 0)) / SQFT;
      q.splashSqft += fit.base.reduce((t, r) => t + area(faces[r.face], KITCHEN.top, KITCHEN.wallLo, r.a, r.b), 0) / SQFT;
      if (fit.hob) { q.hob += 1; q.chimney += 1; }
    }
  }
  return q;
}

/** All storeys' quantities added up. */
export function houseDesignQty(m: House3D, design: VastuState['design']): RoomDesignQty {
  const q = { ...ROOM_QTY_ZERO };
  for (const st of m.storeys) {
    const s = storeyDesignQty(st, design?.rooms);
    for (const k of Object.keys(q) as (keyof RoomDesignQty)[]) q[k] += s[k];
  }
  return q;
}
