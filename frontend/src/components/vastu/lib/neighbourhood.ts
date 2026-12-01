// The real neighbourhood around the house (Leadhood only): building footprints (Google / Microsoft / OSM Open
// Buildings) become blocks of plausible height, OSM roads become strips, and the satellite picture lies under them.
// Pure maths in scene metres: x = plan right, z = plan down (towards the road), origin = plan centre.

import { proj } from './geo';
import type { OsmRoad } from './detect';
import type { LatLng, XY } from './types';

export interface HoodBuilding {
  /** Footprint, scene metres (x, z). */
  pts: XY[];
  /** Height to the roof, metres. */
  h: number;
  /** Storeys (for windows). */
  storeys: number;
  /** Index into a small plaster palette (seeded, stable). */
  tone: number;
}
export interface HoodRoad {
  pts: XY[];
  width: number;
  name: string;
}
/** The house's own road as the user set it (or the default: at the front, no gap). */
export interface RoadAccess { x: number; y: number; gap: number; width: number; forced: boolean }

/** A side of the plot with a real road along it: compass bearing of the way out (as `frontB`) and the gap, metres. */
export interface RoadFront { bearing: number; dist: number }

export interface Hood {
  buildings: HoodBuilding[];
  roads: HoodRoad[];
  /** Plot sides with a real (mapped) road along them, nearest first. */
  fronts: RoadFront[];
}

/** Road widths by OSM highway type (metres, Indian streets). */
export const ROAD_WIDTH: Record<string, number> = {
  motorway: 14, trunk: 12, primary: 10, secondary: 8, tertiary: 7, residential: 5.5, unclassified: 5, living_street: 4.5, service: 3.5, track: 3,
};

/** World point → scene (x, z), for a plan whose top side has true bearing `rot`, centred at `center`. */
export function toScene(center: LatLng, rot: number) {
  const P = proj(center), a = rot * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  return (ll: LatLng): XY => {
    const { x: e, y: n } = P.fwd(ll);
    return { x: e * c - n * s, y: -(e * s + n * c) };
  };
}

const hash = (pts: XY[]) => {
  let h = 2166136261;
  for (const p of pts.slice(0, 6)) { h = Math.imul(h ^ Math.round(p.x * 10), 16777619); h = Math.imul(h ^ Math.round(p.y * 10), 16777619); }
  return h >>> 0;
};
const area = (pts: XY[]) => Math.abs(pts.reduce((a, p, i) => { const q = pts[(i + 1) % pts.length]; return a + p.x * q.y - q.x * p.y; }, 0)) / 2;
const inside = (pts: XY[], x: number, y: number) => {
  let c = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i], b = pts[j];
    if ((a.y > y) !== (b.y > y) && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
};

/**
 * Neighbour blocks and roads within `radius` metres. The house's own footprint (it contains the plan centre or a
 * point of the plan) and anything over the plot are left out, so the 3D house stands alone on its plot. Heights:
 * a stable 1–3 storeys per footprint (3.2 m each + parapet), bigger footprints a little taller.
 */
export function neighbourhood(
  center: LatLng, rot: number, footprints: LatLng[][], roads: OsmRoad[],
  plan: { W: number; D: number }, plot: LatLng[] | null, radius = 90,
  /**
   * The house's own road: direction from the plot to it (scene x, z unit vector), gap from the plot edge (metres),
   * width; `forced` = set by the user (else only drawn when no mapped road runs along any side of the plot).
   */
  access: RoadAccess | null = null,
): Hood {
  const to = toScene(center, rot);
  const plotPts = plot && plot.length >= 3 ? plot.map(to) : null;
  const halfW = plan.W / 2 + 0.5, halfD = plan.D / 2 + 0.5;
  const onPlot = (p: XY) => (Math.abs(p.x) < halfW && Math.abs(p.y) < halfD) || (plotPts ? inside(plotPts, p.x, p.y) : false);
  const buildings: HoodBuilding[] = [];
  for (const g of footprints) {
    if (g.length < 3) continue;
    const pts = g.map(to);
    const cx = pts.reduce((a, p) => a + p.x, 0) / pts.length, cz = pts.reduce((a, p) => a + p.y, 0) / pts.length;
    if (Math.hypot(cx, cz) > radius) continue;
    const A = area(pts);
    if (A < 12 || A > 4000) continue;
    if (inside(pts, 0, 0) || onPlot({ x: cx, y: cz }) || pts.some(onPlot)) continue;
    const h0 = hash(pts), storeys = 1 + (h0 % 3) + (A > 250 ? 1 : 0);
    buildings.push({ pts, storeys, h: storeys * 3.2 + 0.9, tone: (h0 >>> 3) % 6 });
  }
  const out: HoodRoad[] = [];
  for (const r of roads) {
    const pts = r.g.map(to);
    if (!pts.some(p => Math.hypot(p.x, p.y) < radius + 20)) continue;
    const width = (r as OsmRoad & { width?: number }).width ?? ROAD_WIDTH[r.type] ?? 5;
    // A road read roughly (AI, snapped points) may run over the plot: move it alongside first, cut only what is left.
    const moved = keepOffPlot(pts, width, halfW, halfD, plotPts);
    for (const run of clipRoad(moved, width, halfW, halfD, plotPts)) out.push({ pts: run, width, name: r.name });
  }
  // Sides of the plot that really have a road along them (map roads only, before any street is drawn).
  const corners0: XY[] = plotPts ?? [{ x: -halfW, y: -halfD }, { x: halfW, y: -halfD }, { x: halfW, y: halfD }, { x: -halfW, y: halfD }];
  const fronts = roadFronts(corners0, out, rot);
  // The house opens onto a road: when no mapped road runs along any side, draw a street at its front (an unmapped
  // local street). When a real road is on another side, nothing is invented: the editor offers to turn the front.
  if (access && (access.forced || !fronts.length)) {
    const dir = { x: access.x, y: access.y }, side = { x: -dir.y, y: dir.x };
    // the plot edge on that side, and how wide the plot is across it
    const reach = Math.max(...corners0.map(c => c.x * dir.x + c.y * dir.y));
    const w = access.width, foot = w >= 5.5 ? 1.7 : 0.3, d = reach + access.gap + foot + w / 2, pts: XY[] = [];
    for (let t = -110; t <= 110; t += 10) pts.push({ x: dir.x * d + side.x * t, y: dir.y * d + side.y * t });
    out.push({ pts, width: w, name: w >= 9 ? 'main' : w >= 5.5 ? 'street' : 'lane' });
    // set back from the road: a paved lane from the plot to it, through the middle of that side
    if (access.gap > 0.5) {
      const mid = corners0.reduce((a, c) => a + (c.x * side.x + c.y * side.y), 0) / corners0.length;
      out.push({ pts: [0, 1].map(k => { const t = reach + 0.2 + (access.gap + foot) * k; return { x: dir.x * t + side.x * mid, y: dir.y * t + side.y * mid }; }), width: 3.2, name: 'lane' });
    }
  }
  // A house is never standing on a road: drop neighbour footprints that a road ribbon (plus its kerb) runs over.
  return { buildings: buildings.filter(b => !out.some(r => onRoad(b.pts, r))), roads: out, fronts };
}

/** Does the footprint touch the road's ribbon (half its width plus a 0.5 m kerb)? */
export function onRoad(pts: XY[], r: HoodRoad): boolean {
  const half = r.width / 2 + 0.5;
  const segDist = (p: XY, a: XY, b: XY) => {
    const L2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2 || 1, t = Math.max(0, Math.min(1, ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / L2));
    return Math.hypot(p.x - (a.x + (b.x - a.x) * t), p.y - (a.y + (b.y - a.y) * t));
  };
  for (let i = 0; i + 1 < r.pts.length; i++) {
    const a = r.pts[i], b = r.pts[i + 1];
    // a corner of the building on the ribbon, or the road's centre line passing through the building
    if (pts.some(p => segDist(p, a, b) < half)) return true;
    for (let k = 0; k < 9; k++) { const t = k / 8; if (inside(pts, a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t)) return true; }
  }
  return false;
}

/**
 * Sides of the plot (corners in scene metres) with a road running alongside, just outside: the road's centre line
 * passes within 18 m of the side's middle, on the outer side, roughly parallel (within 35°). Bearings are compass
 * bearings of the way out, the same measure as `frontB` (plan up = `rot`). Nearest first.
 */
export function roadFronts(corners: XY[], roads: HoodRoad[], rot: number): RoadFront[] {
  const cx = corners.reduce((a, p) => a + p.x, 0) / corners.length, cy = corners.reduce((a, p) => a + p.y, 0) / corners.length;
  const out: RoadFront[] = [];
  for (let i = 0; i < corners.length; i++) {
    const a = corners[i], b = corners[(i + 1) % corners.length], L = Math.hypot(b.x - a.x, b.y - a.y);
    if (L < 2) continue;
    const ux = (b.x - a.x) / L, uy = (b.y - a.y) / L, mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    let nx = -uy, ny = ux;
    if ((mx - cx) * nx + (my - cy) * ny < 0) { nx = -nx; ny = -ny; }
    let best = Infinity;
    for (const r of roads) for (let k = 0; k + 1 < r.pts.length; k++) {
      const p = r.pts[k], q = r.pts[k + 1], sl = Math.hypot(q.x - p.x, q.y - p.y);
      if (sl < 0.5) continue;
      const parallel = Math.abs(((q.x - p.x) * ux + (q.y - p.y) * uy) / sl);
      if (parallel < Math.cos((35 * Math.PI) / 180)) continue;
      const t = Math.max(0, Math.min(1, ((mx - p.x) * (q.x - p.x) + (my - p.y) * (q.y - p.y)) / (sl * sl)));
      const hx = p.x + (q.x - p.x) * t - mx, hy = p.y + (q.y - p.y) * t - my, along = hx * nx + hy * ny;
      if (along > 0 && Math.hypot(hx, hy) < 18) best = Math.min(best, Math.hypot(hx, hy));
    }
    if (best < Infinity) {
      const deg = (Math.atan2(nx, -ny) * 180) / Math.PI;
      out.push({ bearing: (((deg + rot) % 360) + 360) % 360, dist: best });
    }
  }
  return out.sort((p, q) => p.dist - q.dist);
}

/**
 * A road whose ribbon runs over the house or the plot cannot be right (a house is never built on a road): the whole
 * road is moved sideways, square to its overall direction, to the nearer side where it clears the plot by a metre.
 * Roads already clear are returned as they are.
 */
export function keepOffPlot(pts: XY[], width: number, halfW: number, halfD: number, plot: XY[] | null): XY[] {
  if (pts.length < 2) return pts;
  // Clear of the plot including the kerb and footpath of a street (lib: Neighbourhood draws 1.7 m beyond the edge).
  const w = width / 2 + (width >= 5.5 ? 2.2 : 1);
  // What must stay clear: the plot corners (or the house box), as points to measure across the road.
  const keep: XY[] = plot && plot.length >= 3 ? plot : [{ x: -halfW, y: -halfD }, { x: halfW, y: -halfD }, { x: halfW, y: halfD }, { x: -halfW, y: halfD }];
  const a = pts[0], b = pts[pts.length - 1], L = Math.hypot(b.x - a.x, b.y - a.y);
  if (L < 1) return pts;
  const ux = (b.x - a.x) / L, uy = (b.y - a.y) / L, nx = -uy, ny = ux;
  // Signed distance of each kept point from the road line, across it.
  const across = (p: XY) => {
    let best = Infinity, side = 0;
    for (let i = 0; i + 1 < pts.length; i++) {
      const s = pts[i], e = pts[i + 1], sl = Math.hypot(e.x - s.x, e.y - s.y) || 1, t = Math.max(0, Math.min(1, ((p.x - s.x) * (e.x - s.x) + (p.y - s.y) * (e.y - s.y)) / (sl * sl)));
      const qx = s.x + (e.x - s.x) * t, qy = s.y + (e.y - s.y) * t, d = Math.hypot(p.x - qx, p.y - qy);
      if (d < best) { best = d; side = (p.x - qx) * nx + (p.y - qy) * ny; }
    }
    return side;
  };
  const d = keep.map(across), lo = Math.min(...d), hi = Math.max(...d);
  // Clear when every corner is more than w to one side.
  if (lo > w || hi < -w) return pts;
  // Shift so the plot lies wholly on one side: road moves by (lo - w) (plot ends up on +n) or (hi + w) (on −n).
  const toPlus = lo - w, toMinus = hi + w;
  const k = Math.abs(toPlus) < Math.abs(toMinus) ? toPlus : toMinus;
  return pts.map(p => ({ x: p.x + nx * k, y: p.y + ny * k }));
}

/** Points on a square grid (step metres) covering `half` metres around `center`, to ask Google which roads are near. */
export function roadProbeGrid(center: LatLng, half: number, step: number): LatLng[] {
  const mLat = 111320, mLng = 111320 * Math.cos((center.lat * Math.PI) / 180), out: LatLng[] = [];
  for (let y = -half; y <= half + 1e-6; y += step) for (let x = -half; x <= half + 1e-6; x += step) out.push({ lat: center.lat + y / mLat, lng: center.lng + x / mLng });
  return out;
}

/**
 * Google Roads snapped points → road centre lines: grouped per road segment (placeId), near-duplicates dropped,
 * ordered along the segment's main direction, split where a gap is over 45 m. Segments of one point are left out.
 */
export function snappedToRoads(snapped: { placeId: string; location: { latitude: number; longitude: number } }[]): OsmRoad[] {
  const by = new Map<string, LatLng[]>();
  for (const p of snapped) {
    const ll = { lat: p.location.latitude, lng: p.location.longitude };
    by.set(p.placeId, [...(by.get(p.placeId) ?? []), ll]);
  }
  const out: OsmRoad[] = [];
  for (const g of by.values()) {
    const c = g.reduce((a, p) => ({ lat: a.lat + p.lat / g.length, lng: a.lng + p.lng / g.length }), { lat: 0, lng: 0 });
    const mLng = Math.cos((c.lat * Math.PI) / 180);
    const xy = g.map(p => ({ x: (p.lng - c.lng) * 111320 * mLng, y: (p.lat - c.lat) * 111320, p }));
    // Main direction (principal axis) of the points.
    let sxx = 0, syy = 0, sxy = 0;
    for (const q of xy) { sxx += q.x * q.x; syy += q.y * q.y; sxy += q.x * q.y; }
    const ang = 0.5 * Math.atan2(2 * sxy, sxx - syy), dx = Math.cos(ang), dy = Math.sin(ang);
    const sorted = xy.map(q => ({ ...q, t: q.x * dx + q.y * dy })).sort((u, v) => u.t - v.t)
      .filter((q, i, arr) => i === 0 || Math.hypot(q.x - arr[i - 1].x, q.y - arr[i - 1].y) > 2);
    let run: typeof sorted = [];
    const flush = () => { if (run.length >= 2) out.push({ g: run.map(q => q.p), name: 'street', type: 'residential' }); run = []; };
    for (const q of sorted) {
      const last = run[run.length - 1];
      if (last && Math.hypot(q.x - last.x, q.y - last.y) > 45) flush();
      run.push(q);
    }
    flush();
  }
  return joinRoads(dedupeRoads(out));
}

const llDist = (a: LatLng, b: LatLng) => Math.hypot((a.lat - b.lat) * 111320, (a.lng - b.lng) * 111320 * Math.cos((a.lat * Math.PI) / 180));

/** Google lists a two-way road once per direction: a line whose points all lie within 4 m of a kept line is dropped. */
function dedupeRoads(roads: OsmRoad[]): OsmRoad[] {
  const kept: OsmRoad[] = [];
  for (const r of roads) if (!kept.some(k => r.g.every(p => k.g.some(q => llDist(p, q) < 4)))) kept.push(r);
  return kept;
}

/** Pieces of one road (ends within 20 m, heading the same way within 30°) joined into one line, until none join. */
function joinRoads(roads: OsmRoad[]): OsmRoad[] {
  const rs = roads.map(r => ({ ...r, g: [...r.g] }));
  const head = (g: LatLng[], fromEnd: boolean) => {
    const a = fromEnd ? g[g.length - 2] : g[1], b = fromEnd ? g[g.length - 1] : g[0];
    return Math.atan2(b.lat - a.lat, (b.lng - a.lng) * Math.cos((a.lat * Math.PI) / 180));
  };
  const close = (x: number, y: number) => { const d = Math.abs(((x - y + 3 * Math.PI) % (2 * Math.PI)) - Math.PI); return d < Math.PI / 6; };
  let joined = true;
  while (joined) {
    joined = false;
    outer: for (let i = 0; i < rs.length; i++) for (let j = 0; j < rs.length; j++) {
      if (i === j) continue;
      const a = rs[i].g, b0 = rs[j].g;
      for (const b of [b0, [...b0].reverse()]) {
        // a's end meets b's start, going on the same way.
        if (llDist(a[a.length - 1], b[0]) < 20 && close(head(a, true), Math.atan2(b[1].lat - b[0].lat, (b[1].lng - b[0].lng) * Math.cos((b[0].lat * Math.PI) / 180)))) {
          rs[i] = { ...rs[i], g: [...a, ...b] };
          rs.splice(j, 1);
          joined = true;
          break outer;
        }
      }
    }
  }
  return rs;
}

/**
 * A road cut where its ribbon would run over the house or its centre line over the plot (AI-read roads are only
 * roughly placed): walked in 1 m steps, the parts that stay clear are kept as separate runs.
 */
export function clipRoad(pts: XY[], width: number, halfW: number, halfD: number, plot: XY[] | null): XY[][] {
  const w = width / 2;
  const bad = (p: XY) => (Math.abs(p.x) < halfW + w && Math.abs(p.y) < halfD + w) || (plot ? inside(plot, p.x, p.y) : false);
  if (!pts.some(bad) && !pts.slice(1).some((b, i) => segNearBox(pts[i], b, halfW + w, halfD + w))) return [pts];
  const runs: XY[][] = [];
  let cur: XY[] = [];
  const push = (p: XY) => { if (bad(p)) { if (cur.length > 1) runs.push(cur); cur = []; } else cur.push(p); };
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1], n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y)));
    for (let k = 0; k < n; k++) push({ x: a.x + (b.x - a.x) * k / n, y: a.y + (b.y - a.y) * k / n });
  }
  push(pts[pts.length - 1]);
  if (cur.length > 1) runs.push(cur);
  return runs;
}
/** Does segment a–b pass through the box |x| < hw, |y| < hd (sampled every metre)? */
function segNearBox(a: XY, b: XY, hw: number, hd: number) {
  const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y)));
  for (let k = 1; k < n; k++) {
    const x = a.x + (b.x - a.x) * k / n, y = a.y + (b.y - a.y) * k / n;
    if (Math.abs(x) < hw && Math.abs(y) < hd) return true;
  }
  return false;
}

/**
 * Satellite tiles (web-mercator z/x/y) that cover a square of `half` metres around `center`, and the lat/lng of
 * that block's corners (north-west, south-east) so its picture can be laid on the ground.
 */
export function tileBlock(center: LatLng, half: number, z = 18) {
  const n = 2 ** z, lat = center.lat * Math.PI / 180;
  const fx = (center.lng + 180) / 360 * n, fy = (1 - Math.log(Math.tan(lat) + 1 / Math.cos(lat)) / Math.PI) / 2 * n;
  const mPerTile = 40075016.686 * Math.cos(lat) / n, k = Math.ceil(half / mPerTile);
  const x0 = Math.floor(fx) - k, y0 = Math.floor(fy) - k, size = 2 * k + 1;
  const ll = (x: number, y: number): LatLng => ({ lat: Math.atan(Math.sinh(Math.PI * (1 - 2 * y / n))) * 180 / Math.PI, lng: x / n * 360 - 180 });
  return { z, x0, y0, size, nw: ll(x0, y0), se: ll(x0 + size, y0 + size) };
}

/** AI's 0–1000 image points ([y, x]) → lat / lng, for a north-up square whose corners are `nw` and `se`. */
export function imagePointToLL(p: [number, number], nw: LatLng, se: LatLng): LatLng {
  return { lat: nw.lat + (se.lat - nw.lat) * (p[0] / 1000), lng: nw.lng + (se.lng - nw.lng) * (p[1] / 1000) };
}

/** A north-up square of `half` metres each way around `center`: its corners as lat / lng. */
export function squareAround(center: LatLng, half: number): { nw: LatLng; se: LatLng } {
  const P = proj(center);
  return { nw: P.inv({ x: -half, y: half }), se: P.inv({ x: half, y: -half }) };
}

export interface HoodGreen {
  trees: XY[];
  parks: XY[][];
  empty: XY[][];
}

/**
 * Trees, green areas and empty plots (lat / lng, read by AI from the satellite picture) in scene metres, within
 * `radius`; trees over the plot are dropped.
 */
export function greenToScene(
  center: LatLng, rot: number, g: { trees: LatLng[]; parks: LatLng[][]; empty: LatLng[][] }, plan: { W: number; D: number }, radius = 140,
): HoodGreen {
  const to = toScene(center, rot), halfW = plan.W / 2 + 1, halfD = plan.D / 2 + 1;
  const keep = (p: XY) => Math.hypot(p.x, p.y) < radius && !(Math.abs(p.x) < halfW && Math.abs(p.y) < halfD);
  return {
    trees: g.trees.map(to).filter(keep),
    parks: g.parks.map(poly => poly.map(to)).filter(poly => poly.some(keep)),
    empty: g.empty.map(poly => poly.map(to)).filter(poly => poly.some(keep)),
  };
}

