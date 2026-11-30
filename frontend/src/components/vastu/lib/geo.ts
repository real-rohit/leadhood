// Geometry helpers: angles, local metric projection, polygons, bounding / inscribed rectangles.

import type { LatLng, Side, Unit, XY } from './types';

/** Feet as feet-inches, e.g. 9.42 → 9'5". */
export function fmtFtIn(ft: number): string {
  const total = Math.round(Math.max(0, ft) * 12), f = Math.floor(total / 12), i = total % 12;
  return i ? `${f}'${i}"` : `${f}'`;
}

export const D2R = Math.PI / 180;
export const R2D = 180 / Math.PI;
/** Metres per foot. */
export const FT = 0.3048;

/** Angle into [0, 360). */
export const norm = (a: number): number => ((a % 360) + 360) % 360;
/** Smallest difference between two bearings, 0–180. */
export const adiff = (a: number, b: number): number => {
  const d = Math.abs(norm(a) - norm(b));
  return d > 180 ? 360 - d : d;
};
/** Round to 1 decimal. */
export const r1 = (x: number): number => Math.round(x * 10) / 10;

/** Bearing offset of each plan side from the plan's top side. */
export const SIDE_OFF: Record<Side, number> = { top: 0, right: 90, bottom: 180, left: 270 };

/** Plan length in metres (`+S.W || 0` in the original; empty / invalid = 0). */
export function toMetres(v: number | string | null | undefined, unit: Unit): number {
  return (Number(v) || 0) * (unit === 'ft' ? FT : 1);
}

export interface Proj {
  fwd: (p: LatLng) => XY;
  inv: (p: XY) => LatLng;
}

/** Local metric projection around `o` (equirectangular; fine for a plot-sized area). */
export function proj(o: LatLng): Proj {
  const k = Math.cos(o.lat * D2R);
  return {
    fwd: p => ({ x: (p.lng - o.lng) * 111320 * k, y: (p.lat - o.lat) * 110574 }),
    inv: p => ({ lat: o.lat + p.y / 110574, lng: o.lng + p.x / (111320 * k) }),
  };
}

/** Bearing of the vector (east x, north y). */
export const bearingXY = (x: number, y: number): number => norm(Math.atan2(x, y) * R2D);

/** Even–odd point-in-polygon test. */
export function inPoly(pts: XY[], x: number, y: number): boolean {
  let c = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i], b = pts[j];
    if ((a.y > y) !== (b.y > y) && x < (b.x - a.x) * (y - a.y) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}

export function polyArea(p: XY[]): number {
  let s = 0;
  for (let i = 0; i < p.length; i++) {
    const a = p[i], b = p[(i + 1) % p.length];
    s += a.x * b.y - b.x * a.y;
  }
  return Math.abs(s) / 2;
}

export interface MinRect {
  area: number;
  /** Direction of the polygon edge the rectangle is aligned with, mod 180° (not necessarily the long side). */
  axis: number;
  /** Extent along `axis`, metres. */
  len: number;
  /** Extent across `axis`, metres. */
  wid: number;
  c: XY;
  /** axis mod 90°. */
  ang: number;
}

/**
 * Minimum-area bounding rectangle; tests every edge direction of the polygon.
 * Ties (e.g. an exact rectangle) go to the first edge that gives the smallest area.
 */
export function minRect(pts: XY[]): MinRect | null {
  let best: Omit<MinRect, 'ang'> | null = null;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length], dx = b.x - a.x, dy = b.y - a.y, L = Math.hypot(dx, dy);
    if (L < 0.3) continue;
    const ux = dx / L, uy = dy / L;
    let s0 = Infinity, s1 = -Infinity, t0 = Infinity, t1 = -Infinity;
    for (const p of pts) {
      const s = p.x * ux + p.y * uy, t = -p.x * uy + p.y * ux;
      s0 = Math.min(s0, s); s1 = Math.max(s1, s); t0 = Math.min(t0, t); t1 = Math.max(t1, t);
    }
    const area = (s1 - s0) * (t1 - t0);
    if (!best || area < best.area) {
      const sc = (s0 + s1) / 2, tc = (t0 + t1) / 2;
      best = { area, axis: norm(bearingXY(ux, uy)) % 180, len: s1 - s0, wid: t1 - t0, c: { x: sc * ux - tc * uy, y: sc * uy + tc * ux } };
    }
  }
  return best ? { ...best, ang: best.axis % 90 } : null;
}

export interface PlotGeom {
  /** Projection centred on the area-weighted centroid. */
  P: Proj;
  /** Corners in local metres around the centroid. */
  loc: XY[];
  rect: MinRect | null;
  /** m² */
  area: number;
  centroid: LatLng;
}

/** Local metres around the area-weighted centroid (the plot's real Brahmasthan). */
export function plotGeom(pts: LatLng[]): PlotGeom {
  const c0 = { lat: pts.reduce((s, p) => s + p.lat, 0) / pts.length, lng: pts.reduce((s, p) => s + p.lng, 0) / pts.length };
  const P0 = proj(c0), l0 = pts.map(P0.fwd);
  let A = 0, cx = 0, cy = 0;
  for (let i = 0; i < l0.length; i++) {
    const a = l0[i], b = l0[(i + 1) % l0.length], k = a.x * b.y - b.x * a.y;
    A += k; cx += (a.x + b.x) * k; cy += (a.y + b.y) * k;
  }
  A /= 2;
  const centroid = Math.abs(A) > 1e-6 ? P0.inv({ x: cx / (6 * A), y: cy / (6 * A) }) : c0;
  const P = proj(centroid), loc = pts.map(P.fwd);
  return { P, loc, rect: minRect(loc), area: Math.abs(A), centroid };
}

export interface InscribedRect {
  axis: number;
  len: number;
  wid: number;
  area: number;
  c: XY;
}

/** Largest rectangle (aligned with the plot's main axis) that fits inside the polygon — grid + histogram search. */
export function inscribedRect(loc: XY[], axis: number): InscribedRect | null {
  const ux = Math.sin(axis * D2R), uy = Math.cos(axis * D2R);
  const st = loc.map(p => ({ x: p.x * ux + p.y * uy, y: -p.x * uy + p.y * ux }));
  const x0 = Math.min(...st.map(p => p.x)), x1 = Math.max(...st.map(p => p.x)), y0 = Math.min(...st.map(p => p.y)), y1 = Math.max(...st.map(p => p.y));
  const N = 64, dx = (x1 - x0) / N, dy = (y1 - y0) / N, hgt = new Array<number>(N).fill(0);
  let best = { area: 0, i0: 0, i1: 0, j0: 0, j1: 0 };
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) hgt[i] = inPoly(st, x0 + (i + .5) * dx, y0 + (j + .5) * dy) ? hgt[i] + 1 : 0;
    const stack: { i: number; h: number }[] = [];
    for (let i = 0; i <= N; i++) {
      const h = i < N ? hgt[i] : 0;
      let start = i;
      while (stack.length && stack[stack.length - 1].h >= h) {
        const top = stack.pop()!, area = top.h * dy * (i - top.i) * dx;
        if (area > best.area) best = { area, i0: top.i, i1: i, j0: j - top.h + 1, j1: j + 1 };
        start = top.i;
      }
      stack.push({ i: start, h });
    }
  }
  if (!best.area) return null;
  const sm = x0 + (best.i0 + best.i1) / 2 * dx, tm = y0 + (best.j0 + best.j1) / 2 * dy;
  return { axis, len: (best.i1 - best.i0) * dx, wid: (best.j1 - best.j0) * dy, area: best.area, c: { x: sm * ux - tm * uy, y: sm * uy + tm * ux } };
}

/**
 * Coordinates typed into the search box: DMS with hemisphere letters (26°34'56.47"N 74°50'37.03"E),
 * decimal pairs, or Google Maps URLs (@lat,lng / !3dlat!4dlng). null = treat it as an address.
 */
export function parseLL(q: string): LatLng | null {
  const dms = [...q.matchAll(/(\d+(?:\.\d+)?)\s*[°º]?\s*(?:(\d+(?:\.\d+)?)\s*['′’]\s*)?(?:(\d+(?:\.\d+)?)\s*(?:["″”]|'')\s*)?([NSEW])\b/gi)];
  if (dms.length >= 2) {
    const ll: Partial<LatLng> = {};
    for (const [, d, mi, se, h] of dms.slice(0, 2)) {
      const v = (+d + (+mi || 0) / 60 + (+se || 0) / 3600) * (/[SW]/i.test(h) ? -1 : 1);
      ll[/[NS]/i.test(h) ? 'lat' : 'lng'] = v;
    }
    if (ll.lat != null && ll.lng != null) return { lat: ll.lat, lng: ll.lng };
  }
  const m = q.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/) || q.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/) || q.match(/(-?\d{1,2}\.\d+)\s*[, ]\s*(-?\d{1,3}\.\d+)/);
  return m ? { lat: +m[1], lng: +m[2] } : null;
}

/** Fine-tune move: shift a point by (east, north) metres. */
export function moveLL(c: LatLng, eastM: number, northM: number): LatLng {
  return proj(c).inv({ x: eastM, y: northM });
}
