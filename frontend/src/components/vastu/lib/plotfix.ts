// Straightening a hand-drawn plot (Leadhood only): plots drawn on the map come out a little skewed and turned off the
// real street grid, while the neighbours and roads follow the grid. Find the grid's direction from the buildings and
// roads around, and turn the plot into a rectangle of the same area, lined up with it.

import type { LatLng } from './types';

const M = 111320;
const local = (c: LatLng) => {
  const k = Math.cos((c.lat * Math.PI) / 180);
  return {
    to: (p: LatLng) => ({ x: (p.lng - c.lng) * M * k, y: (p.lat - c.lat) * M }),
    from: (x: number, y: number): LatLng => ({ lat: c.lat + y / M, lng: c.lng + x / (M * k) }),
  };
};
/** Bearing of a segment (degrees clockwise from north), folded into 0–90 (a grid looks the same every 90°). */
const fold = (dx: number, dy: number) => ((((Math.atan2(dx, dy) * 180) / Math.PI) % 90) + 90) % 90;
/** Smallest turn between two folded bearings, −45…45. */
export const gridDiff = (a: number, b: number) => ((((a - b) % 90) + 135) % 90) - 45;

/**
 * Direction of the street grid near `center`: the length-weighted most common edge direction of the building
 * footprints and road pieces within `radius` metres (folded to 0–90°), and how strongly they agree (share of edge
 * length within 6° of it). null when there is too little to go by.
 */
export function gridBearing(center: LatLng, footprints: LatLng[][], roads: LatLng[][], radius = 70): { bearing: number; strength: number } | null {
  // The plot must run parallel to its road: a road close by decides, the neighbours' grid only when there is none.
  const road = roadBearing(center, roads);
  if (road) return road;
  const L = local(center), bins = new Float64Array(90);
  let total = 0;
  const add = (a: LatLng, b: LatLng, w = 1) => {
    const p = L.to(a), q = L.to(b), len = Math.hypot(q.x - p.x, q.y - p.y);
    if (len < 1.5 || Math.hypot((p.x + q.x) / 2, (p.y + q.y) / 2) > radius) return;
    bins[Math.floor(fold(q.x - p.x, q.y - p.y)) % 90] += len * w;
    total += len * w;
  };
  for (const f of footprints) for (let i = 0; i < f.length; i++) add(f[i], f[(i + 1) % f.length]);
  for (const r of roads) for (let i = 0; i + 1 < r.length; i++) add(r[i], r[i + 1], 2);
  if (total < 40) return null;
  // smooth ±3° round the circle, take the peak
  let best = 0, bestV = -1;
  for (let i = 0; i < 90; i++) {
    let v = 0;
    for (let k = -3; k <= 3; k++) v += bins[(i + k + 90) % 90] * (1 - Math.abs(k) / 4);
    if (v > bestV) { bestV = v; best = i; }
  }
  let near = 0;
  for (let k = -6; k <= 6; k++) near += bins[(best + k + 90) % 90];
  return { bearing: best + 0.5, strength: near / total };
}

/**
 * Direction of the road(s) running close to `center` (within `near` metres of it): the length-weighted most common
 * direction of their pieces, folded to 0–90°. null when less than 12 m of road is that close.
 */
export function roadBearing(center: LatLng, roads: LatLng[][], near = 40): { bearing: number; strength: number } | null {
  const L = local(center), bins = new Float64Array(90);
  let total = 0;
  for (const r of roads) for (let i = 0; i + 1 < r.length; i++) {
    const p = L.to(r[i]), q = L.to(r[i + 1]), len = Math.hypot(q.x - p.x, q.y - p.y);
    if (len < 1) continue;
    // distance from the centre to the piece
    const t = Math.max(0, Math.min(1, -(p.x * (q.x - p.x) + p.y * (q.y - p.y)) / (len * len)));
    if (Math.hypot(p.x + (q.x - p.x) * t, p.y + (q.y - p.y) * t) > near) continue;
    bins[Math.floor(fold(q.x - p.x, q.y - p.y)) % 90] += len;
    total += len;
  }
  if (total < 12) return null;
  let best = 0, bestV = -1;
  for (let i = 0; i < 90; i++) {
    let v = 0;
    for (let k = -3; k <= 3; k++) v += bins[(i + k + 90) % 90] * (1 - Math.abs(k) / 4);
    if (v > bestV) { bestV = v; best = i; }
  }
  return { bearing: best + 0.5, strength: 1 };
}

/** Shoelace area of a polygon in local metres. */
function area(pts: { x: number; y: number }[]) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; a += p.x * q.y - q.x * p.y; }
  return Math.abs(a) / 2;
}

/** How far a plot is from a rectangle: the largest corner angle off 90°, degrees (0 for a rectangle). */
export function plotSkew(plot: LatLng[]): number {
  if (plot.length !== 4) return 0;
  const c = { lat: plot.reduce((a, p) => a + p.lat, 0) / 4, lng: plot.reduce((a, p) => a + p.lng, 0) / 4 }, L = local(c);
  const p = plot.map(L.to);
  let worst = 0;
  for (let i = 0; i < 4; i++) {
    const a = p[(i + 3) % 4], b = p[i], d = p[(i + 1) % 4];
    const u = { x: a.x - b.x, y: a.y - b.y }, v = { x: d.x - b.x, y: d.y - b.y };
    const ang = (Math.acos((u.x * v.x + u.y * v.y) / (Math.hypot(u.x, u.y) * Math.hypot(v.x, v.y))) * 180) / Math.PI;
    worst = Math.max(worst, Math.abs(ang - 90));
  }
  return worst;
}

/** Main direction of the plot itself (its longest side), folded to 0–90°. */
export function plotBearing(plot: LatLng[]): number {
  const c = { lat: plot.reduce((a, p) => a + p.lat, 0) / plot.length, lng: plot.reduce((a, p) => a + p.lng, 0) / plot.length }, L = local(c);
  const p = plot.map(L.to);
  let best = 0, len = -1;
  for (let i = 0; i < p.length; i++) {
    const a = p[i], b = p[(i + 1) % p.length], l = Math.hypot(b.x - a.x, b.y - a.y);
    if (l > len) { len = l; best = fold(b.x - a.x, b.y - a.y); }
  }
  return best;
}

/**
 * The plot as a rectangle lined up with `bearing` (degrees, any of the four grid directions): same centre, same
 * area, its sides in the proportion of the plot's extent along and across the grid. Corners in drawing order.
 */
export function squarePlot(plot: LatLng[], bearing: number): LatLng[] {
  const c = { lat: plot.reduce((a, p) => a + p.lat, 0) / plot.length, lng: plot.reduce((a, p) => a + p.lng, 0) / plot.length }, L = local(c);
  const p = plot.map(L.to), A = area(p), r = (bearing * Math.PI) / 180;
  const u = { x: Math.sin(r), y: Math.cos(r) }, v = { x: Math.cos(r), y: -Math.sin(r) };
  const us = p.map(q => q.x * u.x + q.y * u.y), vs = p.map(q => q.x * v.x + q.y * v.y);
  const eu = Math.max(...us) - Math.min(...us), ev = Math.max(...vs) - Math.min(...vs);
  const k = Math.sqrt(A / (eu * ev)), hu = (eu * k) / 2, hv = (ev * k) / 2;
  const mu = (Math.max(...us) + Math.min(...us)) / 2, mv = (Math.max(...vs) + Math.min(...vs)) / 2;
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => {
    const U = mu + a * hu, V = mv + b * hv;
    return L.from(u.x * U + v.x * V, u.y * U + v.y * V);
  });
}
