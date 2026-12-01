// Outside of the 3D house (Leadhood only): roof, boundary wall with a gate, garden trees, a pool and balcony
// railings. Pure layout maths in metres on the scene frame of lib/house3d.ts (plot W × D centred on the origin,
// x = plan right, z = plan down); the 3D view draws it.

import { SLAB_M, WALL_H, type House3D } from './house3d';
import type { HouseDesign, HouseExterior } from './types';
import type { FacadeSpec } from './facade';

export const EXTERIOR_DEFAULT: HouseExterior = {
  roof: 'flat', parapet: true, boundary: true, gate: true, garden: true, pool: false, balconyRail: 'glass',
};
export const BOUNDARY_H = 1.5;
export const BOUNDARY_T = 0.2;
export const ROOF_PARAPET_H = 0.9;
export const BALCONY_RAIL_H = 1.0;
const EPS = 1e-3, POOL_COPING = 0.3, POOL_CLEAR = 0.6, WALKWAY = 1.6;

/** Saved exterior choices with the defaults filled in. */
export function exteriorOf(d: HouseDesign | null | undefined): HouseExterior {
  return { ...EXTERIOR_DEFAULT, ...(d?.exterior ?? {}) };
}

/** A rectangle on the ground: centre and size along x (w) and z (d), metres. */
export interface GroundBox { x: number; z: number; w: number; d: number }
export type PlotSide = 'top' | 'right' | 'bottom' | 'left';

const lo = (b: GroundBox) => ({ x0: b.x - b.w / 2, x1: b.x + b.w / 2, z0: b.z - b.d / 2, z1: b.z + b.d / 2 });
const fromEdges = (x0: number, x1: number, z0: number, z1: number): GroundBox => ({ x: (x0 + x1) / 2, z: (z0 + z1) / 2, w: x1 - x0, d: z1 - z0 });
const grow = (b: GroundBox, m: number): GroundBox => ({ x: b.x, z: b.z, w: b.w + 2 * m, d: b.d + 2 * m });
const overlaps = (a: GroundBox, b: GroundBox) => Math.abs(a.x - b.x) < (a.w + b.w) / 2 - EPS && Math.abs(a.z - b.z) < (a.d + b.d) / 2 - EPS;
const inside = (b: GroundBox, x: number, z: number) => Math.abs(x - b.x) <= b.w / 2 && Math.abs(z - b.z) <= b.d / 2;

/** Plot side the main door faces (the road / front); +z (plan bottom) without a door. */
export function plotFrontSide(m: House3D): PlotSide {
  const d = m.door;
  if (!d) return 'bottom';
  return Math.abs(d.nx) > Math.abs(d.nz) ? (d.nx > 0 ? 'right' : 'left') : (d.nz < 0 ? 'top' : 'bottom');
}

/** Built area of the house: every storey's outline together. */
export function builtBox(m: House3D): GroundBox {
  const e = m.storeys.map(st => lo(st.box));
  if (!e.length) return { x: 0, z: 0, w: 0, d: 0 };
  return fromEdges(Math.min(...e.map(b => b.x0)), Math.max(...e.map(b => b.x1)), Math.min(...e.map(b => b.z0)), Math.max(...e.map(b => b.z1)));
}

/** Ground slabs outside the walls that must stay clear (parking). */
const parkings = (m: House3D): GroundBox[] => (m.storeys[0]?.slabs ?? []).filter(sl => sl.outside && sl.type === 'parking').map(sl => ({ x: sl.x, z: sl.z, w: sl.w, d: sl.d }));

export interface GateSpot {
  side: PlotSide;
  /** Centre of the opening on the plot edge, metres. */
  x: number;
  z: number;
  width: number;
  /** The opening runs along x (top / bottom side) or z. */
  alongX: boolean;
}

/**
 * Gate in the front boundary wall: wide enough for the car when there is parking (centred on it) and covering the
 * walk to the main door when that is close by; at most 60% of the front edge.
 */
export function gateSpot(m: House3D): GateSpot {
  const side = plotFrontSide(m), alongX = side === 'top' || side === 'bottom';
  const edgeLen = alongX ? m.W : m.D, half = edgeLen / 2;
  const along = (p: { x: number; z: number }) => (alongX ? p.x : p.z);
  const pk = parkings(m)[0];
  let a: number, b: number;
  if (pk) {
    const c = along(pk), s = alongX ? pk.w : pk.d;
    a = c - Math.min(s, 3.2) / 2; b = c + Math.min(s, 3.2) / 2;
    if (m.door) { const dc = along(m.door); if (dc > a - 2 && dc < b + 2) { a = Math.min(a, dc - 0.6); b = Math.max(b, dc + 0.6); } }
  } else {
    const dc = m.door ? along(m.door) : 0;
    a = dc - 1.5; b = dc + 1.5;
  }
  let width = Math.min(b - a, edgeLen * 0.6), c = (a + b) / 2;
  width = Math.max(Math.min(width, edgeLen - 1), 0.9);
  c = Math.max(-half + 0.3 + width / 2, Math.min(half - 0.3 - width / 2, c));
  const edge = side === 'bottom' ? m.D / 2 : side === 'top' ? -m.D / 2 : side === 'right' ? m.W / 2 : -m.W / 2;
  return alongX ? { side, x: c, z: edge, width, alongX } : { side, x: edge, z: c, width, alongX };
}

/** Boundary wall pieces along the plot edge (just inside it), the front one split round the gate. */
export function boundaryPieces(m: House3D, gate: GateSpot | null): GroundBox[] {
  const { W, D } = m, t = BOUNDARY_T, out: GroundBox[] = [];
  const sides: { side: PlotSide; box: GroundBox }[] = [
    { side: 'top', box: { x: 0, z: -D / 2 + t / 2, w: W, d: t } },
    { side: 'bottom', box: { x: 0, z: D / 2 - t / 2, w: W, d: t } },
    { side: 'left', box: { x: -W / 2 + t / 2, z: 0, w: t, d: D - 2 * t } },
    { side: 'right', box: { x: W / 2 - t / 2, z: 0, w: t, d: D - 2 * t } },
  ];
  for (const { side, box } of sides) {
    if (!gate || gate.side !== side) { out.push(box); continue; }
    const alongX = gate.alongX, c = alongX ? gate.x : gate.z, half = (alongX ? box.w : box.d) / 2, mid = alongX ? box.x : box.z;
    const ends: [number, number][] = [[mid - half, c - gate.width / 2], [c + gate.width / 2, mid + half]];
    for (const [a, b] of ends) {
      if (b - a < 0.05) continue;
      out.push(alongX ? { x: (a + b) / 2, z: box.z, w: b - a, d: t } : { x: box.x, z: (a + b) / 2, w: t, d: b - a });
    }
  }
  return out;
}

/** Paths kept clear of trees: main door → front edge, and the gate → the house (driveway). */
function paths(m: House3D, gate: GateSpot): GroundBox[] {
  const B = lo(builtBox(m)), side = gate.side, out: GroundBox[] = [];
  const strip = (c: number, width: number): GroundBox =>
    side === 'bottom' ? fromEdges(c - width / 2, c + width / 2, B.z1, m.D / 2)
      : side === 'top' ? fromEdges(c - width / 2, c + width / 2, -m.D / 2, B.z0)
        : side === 'right' ? fromEdges(B.x1, m.W / 2, c - width / 2, c + width / 2)
          : fromEdges(-m.W / 2, B.x0, c - width / 2, c + width / 2);
  out.push(strip(gate.alongX ? gate.x : gate.z, gate.width));
  if (m.door) out.push(strip(gate.alongX ? m.door.x : m.door.z, WALKWAY));
  return out.filter(b => b.w > 0 && b.d > 0);
}

const opposite: Record<PlotSide, PlotSide> = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' };

/**
 * Pool water (without its stone coping) in the open ground behind the house, else beside it; never in front.
 * Kept 0.6 m clear of the house, the boundary wall and parking; null when no side has room (≥ 2 × 3 m of water).
 */
export function poolSpot(m: House3D): GroundBox | null {
  const B = lo(builtBox(m)), t = BOUNDARY_T, k = POOL_COPING + POOL_CLEAR, front = plotFrontSide(m), rear = opposite[front];
  const px0 = -m.W / 2 + t, px1 = m.W / 2 - t, pz0 = -m.D / 2 + t, pz1 = m.D / 2 - t;
  const strips: Record<PlotSide, GroundBox> = {
    top: fromEdges(px0, px1, pz0, B.z0),
    bottom: fromEdges(px0, px1, B.z1, pz1),
    left: fromEdges(px0, B.x0, pz0, pz1),
    right: fromEdges(B.x1, px1, pz0, pz1),
  };
  const sides = (['top', 'bottom', 'left', 'right'] as PlotSide[]).filter(s => s !== front && s !== rear)
    .sort((a, b) => strips[b].w * strips[b].d - strips[a].w * strips[a].d);
  const keepOut = [...parkings(m), ...(m.storeys[0]?.slabs ?? []).filter(sl => sl.outside).map(sl => ({ x: sl.x, z: sl.z, w: sl.w, d: sl.d }))];
  for (const s of [rear, ...sides]) {
    const st = strips[s], horiz = s === 'top' || s === 'bottom';
    const across = (horiz ? st.d : st.w) - 2 * k, along = (horiz ? st.w : st.d) - 2 * k;
    if (across < 2 || along < 3) continue;
    const pa = Math.min(across, 4), pl = Math.min(along, 8);
    // Beside the house: push it to the rear end of the strip, away from the road.
    let c = horiz ? st.x : st.z;
    if (!horiz) c = rear === 'top' ? pz0 + k + pl / 2 : rear === 'bottom' ? pz1 - k - pl / 2 : c;
    if (horiz && (rear === 'left' || rear === 'right')) c = rear === 'left' ? px0 + k + pl / 2 : px1 - k - pl / 2;
    const water: GroundBox = horiz ? { x: c, z: st.z, w: pl, d: pa } : { x: st.x, z: c, w: pa, d: pl };
    if (keepOut.some(o => overlaps(grow(water, POOL_COPING + 0.3), o))) continue;
    return water;
  }
  return null;
}

export interface TreeSpot { x: number; z: number; kind: 'tree' | 'shrub'; /** 0..1, varies the size */ size: number }

function seeded(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t ^= t + Math.imul(t ^ (t >>> 7), 61 | t); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/**
 * Trees and shrubs in the open ground between the house and the boundary, clear of the house, parking, the gate
 * driveway, the walk to the main door and the pool. Same plot = same garden (seeded by the plot size).
 */
export function treeSpots(m: House3D, pool: GroundBox | null = null): TreeSpot[] {
  const gate = gateSpot(m), rnd = seeded(Math.round(m.W * 100) * 7919 + Math.round(m.D * 100));
  const blocks = [builtBox(m), ...parkings(m), ...paths(m, gate), ...(pool ? [grow(pool, POOL_COPING)] : [])];
  const free = (x: number, z: number, r: number) => !blocks.some(b => inside(grow(b, r), x, z));
  const margin = BOUNDARY_T + 0.7, step = 1.8, cands: (TreeSpot & { score: number })[] = [];
  for (let x = -m.W / 2 + margin; x <= m.W / 2 - margin + EPS; x += step) {
    for (let z = -m.D / 2 + margin; z <= m.D / 2 - margin + EPS; z += step) {
      if (!free(x, z, 0.6)) continue;
      const edge = Math.min(x + m.W / 2, m.W / 2 - x, z + m.D / 2, m.D / 2 - z);
      cands.push({ x, z, kind: free(x, z, 1.4) ? 'tree' : 'shrub', size: rnd(), score: edge + rnd() * 1.2 });
    }
  }
  // Along the boundary first, then inwards; never two closer than 2.4 m.
  cands.sort((a, b) => a.score - b.score);
  const max = Math.max(0, Math.min(14, Math.round(cands.length / 3))), out: TreeSpot[] = [];
  for (const c of cands) {
    if (out.length >= max) break;
    if (out.some(o => Math.hypot(o.x - c.x, o.z - c.z) < 2.4)) continue;
    out.push({ x: c.x, z: c.z, kind: c.kind, size: c.size });
  }
  return out;
}

export interface RailRun {
  storey: number;
  /** Height of the floor it stands on, metres. */
  y: number;
  x1: number;
  z1: number;
  x2: number;
  z2: number;
}

/**
 * Railing runs along the open edges of balconies: a balcony inside the house on its storey's outline edges, a
 * balcony outside the walls (ground floor) on the edges away from the house. Lawns are not balconies.
 */
export function balconyRails(m: House3D): RailRun[] {
  const out: RailRun[] = [], built = lo(builtBox(m));
  for (const st of m.storeys) {
    const O = lo(st.box);
    for (const sl of st.slabs) {
      if (sl.type !== 'balcony' || /lawn|garden/i.test(sl.name)) continue;
      if (sl.outside && st.index > 0) continue;
      const b = lo(sl);
      const edges: [number, number, number, number][] = [[b.x0, b.z0, b.x1, b.z0], [b.x1, b.z0, b.x1, b.z1], [b.x0, b.z1, b.x1, b.z1], [b.x0, b.z0, b.x0, b.z1]];
      for (const [x1, z1, x2, z2] of edges) {
        const h = Math.abs(z1 - z2) < EPS;
        const onOutline = h ? Math.abs(z1 - O.z0) < EPS || Math.abs(z1 - O.z1) < EPS : Math.abs(x1 - O.x0) < EPS || Math.abs(x1 - O.x1) < EPS;
        const onHouse = h
          ? (Math.abs(z1 - built.z0) < EPS || Math.abs(z1 - built.z1) < EPS) && x2 > built.x0 + EPS && x1 < built.x1 - EPS
          : (Math.abs(x1 - built.x0) < EPS || Math.abs(x1 - built.x1) < EPS) && z2 > built.z0 + EPS && z1 < built.z1 - EPS;
        if (sl.outside ? !onHouse : onOutline) out.push({ storey: st.index, y: st.y + SLAB_M, x1, z1, x2, z2 });
      }
    }
  }
  return out;
}

/** Roof over the top storey: its outline and the height of the roof slab's underside, metres. */
export function roofBox(m: House3D): (GroundBox & { y: number }) | null {
  const top = m.storeys[m.storeys.length - 1];
  return top ? { ...top.box, y: top.y + SLAB_M + WALL_H } : null;
}

/**
 * Hip roof over a w × d rectangle, h high, standing on y = 0 and centred on the origin: ridge along the longer side
 * (a pyramid on a square). Triangles wind counter-clockwise seen from outside; the last two close the underside.
 */
export function hipRoof(w: number, d: number, h: number): { positions: number[]; indices: number[] } {
  const swap = d > w, a = swap ? d : w, b = swap ? w : d, r = (a - b) / 2;
  const v: [number, number, number][] = [[-a / 2, 0, -b / 2], [a / 2, 0, -b / 2], [a / 2, 0, b / 2], [-a / 2, 0, b / 2], [-r, h, 0], [r, h, 0]];
  let tri = [1, 0, 4, 1, 4, 5, 3, 2, 5, 3, 5, 4, 2, 1, 5, 0, 3, 4, 0, 1, 2, 0, 2, 3];
  let pts = v;
  if (swap) {
    // Mirror x ↔ z (ridge along z); a mirror flips the winding, so each triangle is turned back.
    pts = v.map(([x, y, z]): [number, number, number] => [z, y, x]);
    const t2: number[] = [];
    for (let i = 0; i < tri.length; i += 3) t2.push(tri[i], tri[i + 2], tri[i + 1]);
    tri = t2;
  }
  return { positions: pts.flat(), indices: tri };
}

/** The design with a front read from a photo: the facade, its plaster as the outside paint, roof / parapet / gate to match. */
export function designWithFacade(d: HouseDesign, facade: FacadeSpec): HouseDesign {
  const ex = exteriorOf(d);
  return {
    ...d, facade,
    outerFinish: { kind: 'paint', color: facade.plaster, name: 'Plaster' },
    exterior: {
      ...ex, roof: facade.roof, parapet: facade.parapet, boundary: facade.boundary !== 'none', gate: facade.gate !== 'none',
      garden: facade.paving !== 'stone' || ex.garden,
      balconyRail: facade.balconies[0]?.railing ?? ex.balconyRail,
    },
  };
}
