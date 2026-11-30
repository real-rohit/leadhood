// House / road detection around a map tap, and `combine()` which turns the raw detections plus the plan
// into a placement (centre, rotation, facing side). Network helpers are browser-only; the rest is pure.

import { D2R, FT, R2D, SIDE_OFF, adiff, bearingXY, inPoly, norm, polyArea, proj, r1, toMetres, minRect } from './geo';
import type { MinRect, Proj } from './geo';
import { T } from './texts';
import type { AutoPlacement, EdgeResult, GridResult, LatLng, RawDetection, RawFootprint, RoadHit, Side, VastuState, XY } from './types';

const loadImg = (src: string): Promise<HTMLImageElement> => new Promise((ok, no) => {
  const i = new Image();
  i.crossOrigin = 'anonymous';
  i.onload = () => ok(i);
  i.onerror = () => no(Error('image load failed'));
  i.src = src;
});
const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e));

// ---------- satellite edges ----------

/**
 * Dominant wall direction (mod 90°) from Esri satellite tiles: Sobel gradients folded with the 4θ trick,
 * Gaussian-weighted around the tap. Esri has no z19 photo in many Indian towns (grey "Map data not yet
 * available" tiles) — then it steps down a zoom level (to z17). Browser only (canvas).
 */
export async function edgeAngle(ll: LatLng, radiusM = 14, z = 19): Promise<EdgeResult> {
  if (typeof document === 'undefined') throw Error('edgeAngle needs a browser');
  const Tz = 256, n = 2 ** z;
  const sl = Math.sin(ll.lat * D2R);
  const gx = (ll.lng + 180) / 360 * n * Tz, gy = (0.5 - Math.log((1 + sl) / (1 - sl)) / (4 * Math.PI)) * n * Tz;
  const mpp = 156543.03392 * Math.cos(ll.lat * D2R) / n;
  const R = Math.ceil(radiusM * 2.2 / mpp), size = 2 * R, x0 = Math.floor(gx - R), y0 = Math.floor(gy - R);
  const cv = document.createElement('canvas'); cv.width = cv.height = size;
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw Error('no canvas');
  const jobs: Promise<void>[] = [];
  for (let tx = Math.floor(x0 / Tz); tx <= Math.floor((x0 + size) / Tz); tx++)
    for (let ty = Math.floor(y0 / Tz); ty <= Math.floor((y0 + size) / Tz); ty++)
      jobs.push(loadImg(`https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${ty}/${tx}`)
        .then(img => ctx.drawImage(img, tx * Tz - x0, ty * Tz - y0)));
  await Promise.all(jobs);
  return edgeAngleFromPixels(ctx.getImageData(0, 0, size, size).data, size, gx - x0, gy - y0, radiusM / mpp, () => {
    if (z > 17) return edgeAngle(ll, radiusM, z - 1);
    throw Error('no satellite photo here');
  }, z);
}

/** Pixel part of `edgeAngle` (RGBA, square `size`), split out so it can run on any image data. */
export async function edgeAngleFromPixels(
  d: ArrayLike<number>, size: number, cx: number, cy: number, sig: number,
  onBlank: () => Promise<EdgeResult>, z: number,
): Promise<EdgeResult> {
  const gr = new Float32Array(size * size);
  let sum = 0, sum2 = 0;
  for (let i = 0; i < gr.length; i++) { const g = gr[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]; sum += g; sum2 += g * g; }
  const mean = sum / gr.length, sd = Math.sqrt(Math.max(0, sum2 / gr.length - mean * mean));
  if (sd < 14 && mean > 170) return onBlank();
  let C = 0, Sn = 0, W = 0;
  for (let y = 1; y < size - 1; y++) for (let x = 1; x < size - 1; x++) {
    const i = y * size + x;
    const sx = gr[i - size + 1] + 2 * gr[i + 1] + gr[i + size + 1] - gr[i - size - 1] - 2 * gr[i - 1] - gr[i + size - 1];
    const sy = gr[i + size - 1] + 2 * gr[i + size] + gr[i + size + 1] - gr[i - size - 1] - 2 * gr[i - size] - gr[i - size + 1];
    const m = sx * sx + sy * sy; if (m < 400) continue;
    const w = m * Math.exp(-((x - cx) ** 2 + (y - cy) ** 2) / (2 * sig * sig));
    const b = Math.atan2(sx, -sy) * 4;
    C += w * Math.cos(b); Sn += w * Math.sin(b); W += w;
  }
  if (!W) throw Error('no edges found');
  return { ang: norm(Math.atan2(Sn, C) * R2D / 4) % 90, conf: Math.hypot(C, Sn) / W, z };
}

// ---------- Google Roads ----------

/** Google Roads `nearestRoads` response (only the fields used). */
export interface NearestRoadsResponse {
  snappedPoints?: { originalIndex: number; placeId: string; location: { latitude: number; longitude: number } }[];
  error?: { message?: string };
}
/** Fetches `nearestRoads` for the given points through the backend `/vastu/roads` proxy (max 100 points). */
export type RoadsFetcher = (points: LatLng[]) => Promise<NearestRoadsResponse>;

export interface GoogleRoad extends Partial<RoadHit> {
  grid: GridResult | null;
  roadPts: LatLng[];
}

/** The pin plus a 9×9 grid (±40 m, 10 m apart) of points to snap to their nearest roads. Pin is index 0. */
export function roadGridPoints(ll: LatLng): LatLng[] {
  const P = proj(ll), pts = [ll];
  for (let i = -4; i <= 4; i++) for (let j = -4; j <= 4; j++) if (i || j) pts.push(P.inv({ x: i * 10, y: j * 10 }));
  return pts;
}

/**
 * Two snapped points on the same road give that road's direction, so the grid tells (a) the direction of the
 * road in front of the house and (b) the street-grid angle of the colony — plots are almost always parallel
 * to the streets.
 */
export function parseNearestRoads(ll: LatLng, j: NearestRoadsResponse): GoogleRoad {
  const P = proj(ll);
  const snaps = (j.snappedPoints || []).map(s => ({ i: s.originalIndex, id: s.placeId, q: P.fwd({ lat: s.location.latitude, lng: s.location.longitude }) }));
  // Direction (mod 180) of each road = 2θ-average of vectors between its snapped points.
  const dirOf = (list: typeof snaps) => {
    let C = 0, Sn = 0, W = 0;
    for (let a = 0; a < list.length; a++) for (let b = a + 1; b < list.length; b++) {
      const dx = list[b].q.x - list[a].q.x, dy = list[b].q.y - list[a].q.y, L = Math.hypot(dx, dy);
      if (L < 4 || L > 45) continue;
      const t = Math.atan2(dx, dy) * 2; C += L * Math.cos(t); Sn += L * Math.sin(t); W += L;
    }
    return W ? { dir: norm(Math.atan2(Sn, C) * R2D / 2) % 180, conf: Math.hypot(C, Sn) / W, w: W } : null;
  };
  const byRoad: Record<string, typeof snaps> = {};
  for (const s of snaps) (byRoad[s.id] ||= []).push(s);
  // Street-grid angle (mod 90) over all roads, 4θ-average weighted by road length.
  let C = 0, Sn = 0, W = 0;
  for (const id in byRoad) {
    const d = dirOf(byRoad[id]);
    if (d && d.conf > 0.8) { const t = d.dir * 4 * D2R; C += d.w * Math.cos(t); Sn += d.w * Math.sin(t); W += d.w; }
  }
  const grid = W ? { ang: norm(Math.atan2(Sn, C) * R2D / 4) % 90, conf: Math.hypot(C, Sn) / W } : null;
  const roadPts = snaps.map(s => P.inv(s.q));
  const me = snaps.find(s => s.i === 0);
  if (!me) return { grid, roadPts };
  const d = Math.hypot(me.q.x, me.q.y);
  if (d < 1.5) return { grid, roadPts }; // pin is on the road itself — direction to road meaningless
  const rd = dirOf(byRoad[me.id]);
  return {
    grid, roadPts, seg: [ll, P.inv(me.q)], pt: P.inv(me.q), name: 'Google', type: 'google', bearing: bearingXY(me.q.x, me.q.y), dist: d,
    dir: rd && rd.conf > 0.8 ? rd.dir : null,
  };
}

/**
 * `points` query value for `GET /vastu/roads` ("lat,lng|lat,lng…", 7 decimals — the rounding the standalone app
 * sent to Google, so results stay identical).
 */
export const roadsQuery = (points: LatLng[]): string => points.map(p => p.lat.toFixed(7) + ',' + p.lng.toFixed(7)).join('|');

/**
 * Google Roads nearestRoads (~1 s, one request) for the pin + 9×9 grid (81 points). The call goes through
 * `roads`, e.g. the backend proxy `GET /vastu/roads?points=${roadsQuery(points)}` returning Google's raw JSON;
 * the browser never calls a Google web service itself.
 */
export async function googleRoad(ll: LatLng, roads: RoadsFetcher): Promise<GoogleRoad> {
  return parseNearestRoads(ll, await roads(roadGridPoints(ll)));
}

// ---------- OpenStreetMap (Overpass) ----------

export interface OsmRoad {
  g: LatLng[];
  name: string;
  type: string;
}
export interface OsmResult {
  buildings: LatLng[][];
  roads: OsmRoad[];
}
interface OverpassElement {
  geometry?: { lat: number; lon: number }[];
  tags?: Record<string, string>;
}

/** All mirrors are asked at once; the first good answer wins and the rest are cancelled. */
export const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter'];
const osmCache = new Map<string, OsmResult>();

/** Buildings within 45 m and drivable roads within 100 m of `ll`. Cached per ~11 m. */
export async function overpass(ll: LatLng, timeoutMs = 15000): Promise<OsmResult> {
  const key = ll.lat.toFixed(4) + ',' + ll.lng.toFixed(4);
  const hit = osmCache.get(key);
  if (hit) return hit;
  const q = `[out:json][timeout:12];(way["building"](around:45,${ll.lat},${ll.lng});` +
    `way["highway"]["highway"!~"^(footway|path|cycleway|steps|corridor|proposed|construction|bridleway|platform|elevator)$"](around:100,${ll.lat},${ll.lng}););out geom;`;
  const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    // POST to every mirror, plus a GET to kumi (some mirrors refuse browser POSTs without a user agent).
    const asks = [...OVERPASS.map(url => ({ url, post: true })), { url: OVERPASS[1], post: false }];
    const j = await Promise.any(asks.map(async ({ url, post }) => {
      const r = post
        ? await fetch(url, { method: 'POST', body: 'data=' + encodeURIComponent(q), signal: ctrl.signal, headers: { 'Content-Type': 'application/x-www-form-urlencoded' } })
        : await fetch(url + '?data=' + encodeURIComponent(q), { signal: ctrl.signal });
      if (!r.ok) throw Error('HTTP ' + r.status);
      return r.json() as Promise<{ elements?: OverpassElement[] }>;
    }));
    const buildings: LatLng[][] = [], roads: OsmRoad[] = [];
    for (const e of j.elements || []) {
      if (!e.geometry || !e.tags) continue;
      const g = e.geometry.map(p => ({ lat: p.lat, lng: p.lon }));
      if (e.tags.building) buildings.push(g);
      else if (e.tags.highway) roads.push({ g, name: e.tags.name || e.tags.highway, type: e.tags.highway });
    }
    const out = { buildings, roads };
    osmCache.set(key, out);
    return out;
  } catch (e) {
    const first = e instanceof AggregateError ? e.errors[0] : e;
    throw Error(ctrl.signal.aborted ? 'timed out' : errMsg(first));
  } finally { clearTimeout(timer); ctrl.abort(); }
}

// ---------- Open Buildings: Google V3 + Microsoft + OSM footprints (VIDA, ODbL) ----------

/**
 * One global PMTiles file on Source Cooperative; the browser range-reads only the z15 tile under the pin
 * (a few hundred KB), so no server and no key are needed.
 */
export const OB_URL = 'https://data.source.coop/vida/google-microsoft-osm-open-buildings/pmtiles/goog_msft_osm.pmtiles';
/** Map attribution to add once Open Buildings data is shown. */
export const OB_ATTR = 'Buildings © Google Open Buildings, Microsoft, OSM — merged by VIDA (ODbL)';

export interface OpenBuilding {
  g: LatLng[];
  src?: string;
  conf?: number;
}
interface PMTilesLike {
  getZxy(z: number, x: number, y: number): Promise<{ data: ArrayBuffer } | undefined>;
}
let obArchive: PMTilesLike | null = null;

/** Building footprints in the z15 tile under `ll` (outer rings). `pmtiles` is loaded on first use. */
export async function openBuildings(ll: LatLng): Promise<OpenBuilding[]> {
  if (!obArchive) {
    const { PMTiles } = await import('pmtiles');
    obArchive = new PMTiles(OB_URL);
  }
  const z = 15, n = 2 ** z, sl = Math.sin(ll.lat * D2R);
  const wx = (ll.lng + 180) / 360 * n, wy = (0.5 - Math.log((1 + sl) / (1 - sl)) / (4 * Math.PI)) * n, x = Math.floor(wx), y = Math.floor(wy);
  const tile = await obArchive.getZxy(z, x, y);
  if (!tile) return [];
  const toLL = (px: number, py: number, E: number): LatLng => {
    const X = (x + px / E) / n, Y = (y + py / E) / n;
    return { lat: Math.atan(Math.sinh(Math.PI * (1 - 2 * Y))) * R2D, lng: X * 360 - 180 };
  };
  return decodeMVT(new Uint8Array(tile.data)).map(f => ({
    g: f.rings[0].map(([px, py]) => toLL(px, py, f.extent)),
    src: typeof f.props.bf_source === 'string' ? f.props.bf_source : undefined,
    conf: typeof f.props.confidence === 'number' ? f.props.confidence : undefined,
  }));
}

export type MVTValue = string | number | boolean | null;
export interface MVTPolygon {
  rings: [number, number][][];
  extent: number;
  props: Record<string, MVTValue>;
}

/**
 * Minimal Mapbox Vector Tile decoder: polygons (outer ring first) with their properties.
 * Fix vs. the original: it computed block ends as `pos + vi()`, reading `pos` before the length varint was
 * consumed, so layers / features / values ended 1–2 bytes early and properties were lost or misread.
 */
export function decodeMVT(buf: Uint8Array): MVTPolygon[] {
  let pos = 0;
  const vi = () => { let r = 0, m = 1, b; do { b = buf[pos++]; r += (b & 0x7f) * m; m *= 128; } while (b & 0x80); return r; };
  const skip = (wt: number) => { if (wt === 0) vi(); else if (wt === 1) pos += 8; else if (wt === 2) pos += vi(); else if (wt === 5) pos += 4; };
  const str = (l: number) => { const t = new TextDecoder().decode(buf.subarray(pos, pos + l)); pos += l; return t; };
  const packed = (end: number) => { const a: number[] = []; while (pos < end) a.push(vi()); return a; };
  const out: MVTPolygon[] = [];
  const value = (end: number): MVTValue => {
    let v: MVTValue = null;
    while (pos < end) {
      const t = vi(), f = t >> 3, wt = t & 7;
      if (f === 1 && wt === 2) v = str(vi());
      else if (f === 2 && wt === 5) { v = new DataView(buf.buffer, buf.byteOffset + pos, 4).getFloat32(0, true); pos += 4; }
      else if (f === 3 && wt === 1) { v = new DataView(buf.buffer, buf.byteOffset + pos, 8).getFloat64(0, true); pos += 8; }
      else if ((f === 4 || f === 5) && wt === 0) v = vi();
      else if (f === 6 && wt === 0) { const zz = vi(); v = zz % 2 ? -(zz + 1) / 2 : zz / 2; }
      else if (f === 7 && wt === 0) v = !!vi();
      else skip(wt);
    }
    return v;
  };
  const feature = (end: number) => {
    let type = 0, tags: number[] = [], geom: number[] = [];
    while (pos < end) {
      const t = vi(), f = t >> 3, wt = t & 7;
      if (f === 2 && wt === 2) { const l = vi(); tags = packed(pos + l); }
      else if (f === 3 && wt === 0) type = vi();
      else if (f === 4 && wt === 2) { const l = vi(); geom = packed(pos + l); }
      else skip(wt);
    }
    const rings: [number, number][][] = [];
    let cx = 0, cy = 0, ring: [number, number][] | null = null;
    for (let i = 0; i < geom.length;) {
      const cmd = geom[i] & 7, cnt = geom[i] >> 3; i++;
      if (cmd === 7) { if (ring && ring.length > 2) rings.push(ring); ring = null; continue; }
      for (let k = 0; k < cnt; k++) {
        const dx = geom[i++], dy = geom[i++];
        cx += (dx >>> 1) ^ -(dx & 1); cy += (dy >>> 1) ^ -(dy & 1);
        if (cmd === 1) { if (ring && ring.length > 2) rings.push(ring); ring = [[cx, cy]]; } else ring?.push([cx, cy]);
      }
    }
    if (ring && ring.length > 2) rings.push(ring);
    return { type, tags, rings };
  };
  while (pos < buf.length) {
    const t = vi(), f = t >> 3, wt = t & 7;
    if (f !== 3 || wt !== 2) { skip(wt); continue; }
    const llen = vi(), lend = pos + llen;
    let extent = 4096;
    const feats: ReturnType<typeof feature>[] = [], keys: string[] = [], vals: MVTValue[] = [];
    while (pos < lend) {
      const t2 = vi(), f2 = t2 >> 3, wt2 = t2 & 7;
      if (f2 === 2 && wt2 === 2) { const l = vi(), e = pos + l; feats.push(feature(e)); pos = e; }
      else if (f2 === 3 && wt2 === 2) keys.push(str(vi()));
      else if (f2 === 4 && wt2 === 2) { const l = vi(), e = pos + l; vals.push(value(e)); pos = e; }
      else if (f2 === 5 && wt2 === 0) extent = vi();
      else skip(wt2);
    }
    for (const ft of feats) {
      if (ft.type !== 3 || !ft.rings.length) continue;
      const props: Record<string, MVTValue> = {};
      for (let i = 0; i + 1 < ft.tags.length; i += 2) props[keys[ft.tags[i]]] = vals[ft.tags[i + 1]];
      out.push({ rings: ft.rings, extent, props });
    }
    pos = lend;
  }
  return out;
}

// ---------- picking ----------

export interface PickedBuilding extends MinRect {
  g: LatLng[];
  cLL: LatLng;
}

/** The building under the pin (smallest that contains it), else the nearest one within 15 m; with its minRect. */
export function pickBuilding(buildings: LatLng[][], P: Proj): PickedBuilding | null {
  type Cand = { g: LatLng[]; pts: XY[]; area: number };
  let inside: Cand | null = null, near: (Cand & { d: number }) | null = null;
  for (const g of buildings) {
    let pts = g.map(P.fwd);
    if (pts.length > 2 && Math.hypot(pts[0].x - pts[pts.length - 1].x, pts[0].y - pts[pts.length - 1].y) < 0.01) pts = pts.slice(0, -1);
    if (pts.length < 3) continue;
    const area = polyArea(pts);
    if (inPoly(pts, 0, 0)) { if (!inside || area < inside.area) inside = { g, pts, area }; continue; }
    const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length, cy = pts.reduce((s, p) => s + p.y, 0) / pts.length, d = Math.hypot(cx, cy);
    if (d < 15 && (!near || d < near.d)) near = { g, pts, area, d };
  }
  const b = inside || near;
  if (!b) return null;
  const r = minRect(b.pts);
  return r && { ...r, g: b.g, cLL: P.inv(r.c) };
}

export interface NearestRoad extends RoadHit {
  d: number;
  q: XY;
}

/** Closest point on any OSM road to `c` (local metres of `P`). */
export function nearestRoad(roads: OsmRoad[], P: Proj, c: XY): NearestRoad | null {
  let best: NearestRoad | null = null;
  for (const r of roads) {
    const pts = r.g.map(P.fwd);
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1], vx = b.x - a.x, vy = b.y - a.y, L2 = vx * vx + vy * vy;
      const t = L2 ? Math.max(0, Math.min(1, ((c.x - a.x) * vx + (c.y - a.y) * vy) / L2)) : 0;
      const q = { x: a.x + t * vx, y: a.y + t * vy }, d = Math.hypot(q.x - c.x, q.y - c.y);
      if (!best || d < best.d) best = { d, q, dist: d, seg: [P.inv(a), P.inv(b)], name: r.name, type: r.type, bearing: bearingXY(q.x - c.x, q.y - c.y) };
    }
  }
  return best;
}

// ---------- detection pipeline ----------

export interface DetectOptions {
  /** Google Roads fetcher (backend proxy); omit to skip Google. */
  roads?: RoadsFetcher;
  /** Called with a fresh copy of the raw detections after each stage. Return false to stop (stale tap). */
  onRaw: (raw: RawDetection, stage: 'edges' | 'outline' | 'done') => boolean;
  /** Satellite edge scan timeout (default 8 s). */
  edgeTimeoutMs?: number;
}

/**
 * Two stages run in parallel: satellite edges (~1 s) show a result right away, then the building outline from
 * Open Buildings (usually 2–4 s), then OpenStreetMap (footprint + road, slower) only for what is still missing.
 * The caller runs `combine()` on every `onRaw`.
 */
export async function detectAt(ll: LatLng, opt: DetectOptions): Promise<RawDetection | null> {
  const raw: RawDetection = { notes: [] }, t0 = Date.now();
  const apply = (stage: 'edges' | 'outline' | 'done') => opt.onRaw({ ...raw, notes: [...raw.notes] }, stage);
  const osmP = overpass(ll).catch(e => { raw.notes.push(T.osmFailed(errMsg(e))); return null; });
  const obP = openBuildings(ll).catch(e => { raw.notes.push(T.obFailed(errMsg(e))); return null; });
  const [edge, groad] = await Promise.all([
    Promise.race([edgeAngle(ll), new Promise<never>((_, no) => setTimeout(() => no(Error('timed out')), opt.edgeTimeoutMs ?? 8000))])
      .catch(e => { raw.notes.push(T.edgeFailed(errMsg(e))); return null; }),
    opt.roads ? googleRoad(ll, opt.roads).catch(() => null) : null,
  ]);
  if (edge) raw.edge = edge;
  if (groad?.grid) raw.grid = groad.grid;
  if (groad?.roadPts) raw.roadPts = groad.roadPts;
  if (groad?.bearing != null && groad.seg && groad.dist != null) raw.road = { ...groad, bearing: groad.bearing, dist: groad.dist, seg: groad.seg };
  if (!apply('edges')) return null;
  const ob = await obP;
  if (ob?.length) {
    const fp = pickBuilding(ob.map(b => b.g), proj(ll));
    if (fp) {
      const hit = ob.find(b => b.g === fp.g);
      raw.fp = { g: fp.g, ang: fp.ang, axis: fp.axis, len: fp.len, wid: fp.wid, c: fp.cLL, src: hit?.src || 'Open Buildings', conf: hit?.conf };
      if (!apply('outline')) return null;
    }
  }
  if (!(raw.fp && raw.road)) {
    const osm = await osmP;
    if (osm) {
      const fp = raw.fp ? null : pickBuilding(osm.buildings, proj(ll));
      if (fp) raw.fp = { g: fp.g, ang: fp.ang, axis: fp.axis, len: fp.len, wid: fp.wid, c: fp.cLL, src: 'OpenStreetMap' };
      const c = raw.fp ? raw.fp.c : ll, rd = nearestRoad(osm.roads, proj(c), { x: 0, y: 0 });
      if (!raw.road && rd && rd.d < 100) raw.road = { seg: rd.seg, name: rd.name, type: rd.type, bearing: rd.bearing, dist: rd.d };
    }
  }
  raw.ms = Date.now() - t0;
  return apply('done') ? { ...raw, notes: [...raw.notes] } : null;
}

// ---------- combine ----------

/** Which plan side faces the road: north arrow first, then the plan's aspect ratio, else bottom. */
export function chooseSide(F: number, arrowTheta: number | null, fp: RawFootprint | null | undefined, Wm: number, Dm: number): Side {
  const sides: Side[] = ['top', 'right', 'bottom', 'left'];
  if (arrowTheta != null) return sides.sort((a, b) => adiff(F - SIDE_OFF[a], arrowTheta) - adiff(F - SIDE_OFF[b], arrowTheta))[0];
  const w = Wm, d = Dm;
  if (fp && w && d && Math.max(w, d) / Math.min(w, d) > 1.15) {
    const along = adiff(fp.axis, F + 90) % 180, frontage = (along < 45 || along > 135) ? fp.len : fp.wid;
    return Math.abs(frontage - w) <= Math.abs(frontage - d) ? 'bottom' : 'right';
  }
  return 'bottom';
}

export interface Placement {
  center: LatLng | null;
  rot: number;
  auto: AutoPlacement;
}

type CombineInput = Pick<VastuState, 'pin' | 'arrow' | 'roadSide' | 'facePref' | 'manual' | 'center' | 'rot' | 'W' | 'D' | 'unit'>;

/**
 * Turn raw detections + plan info into a placement (centre, rotation, facing side). When `state.manual` is set
 * the user's centre / rotation are kept and only `auto` is refreshed. null without detections or a pin.
 */
export function combine(raw: RawDetection | null | undefined, s: CombineInput): Placement | null {
  if (!raw || !s.pin) return null;
  const Wm = toMetres(s.W, s.unit), Dm = toMetres(s.D, s.unit);
  const notes = [...raw.notes], sources: string[] = [];
  let choice: AutoPlacement['choice'];
  let base: number | null = null;
  // Angle source, best first: building outline > the road in front > the colony's street grid > roof edges.
  // Trust the outline unless it is tiny (a roof room / shed) or disagrees with both the road grid and
  // the roof edges while those two agree with each other.
  const m90 = (a: number, b: number) => { const d = Math.abs(a % 90 - b % 90); return Math.min(d, 90 - d); };
  const others = [raw.road?.dir != null ? raw.road.dir : raw.grid?.ang, raw.edge && raw.edge.conf > 0.25 ? raw.edge.ang : null]
    .filter((v): v is number => v != null);
  const fpOdd = !!raw.fp && ((raw.fp.len * raw.fp.wid) < 28 || (others.length === 2 && m90(others[0], others[1]) < 5 && others.every(o => m90(o, raw.fp!.ang) > 10)));
  if (raw.fp && fpOdd) notes.push(T.noteOutlineOdd(r1(raw.fp.len / FT), r1(raw.fp.wid / FT), r1(raw.fp.ang)));
  if (raw.fp && !fpOdd) { base = raw.fp.ang; sources.push(T.srcOutline(raw.fp.src || 'OSM', raw.fp.conf ? Math.round(raw.fp.conf * 100) : null)); }
  if (base == null) {
    if (raw.road?.dir != null) { base = raw.road.dir % 90; sources.push(T.srcRoadDir); }
    else if (raw.grid && raw.grid.conf > 0.6) { base = raw.grid.ang; sources.push(T.srcGrid); }
    else if (raw.edge && raw.edge.conf > 0.08) { base = raw.edge.ang; sources.push(T.srcEdges); }
  }
  const fp = fpOdd ? null : raw.fp; // the outline we actually trust
  if (fp && raw.edge && raw.edge.conf > 0.15) {
    const dd = Math.min(Math.abs(fp.ang - raw.edge.ang), 90 - Math.abs(fp.ang - raw.edge.ang));
    if (dd > 5) notes.push(T.noteFpEdge(r1(dd)));
  }
  const snap = (b: number, t: number) => [0, 90, 180, 270].map(k => norm(b + k)).sort((x, y) => adiff(x, t) - adiff(y, t))[0];
  const arrowTheta = s.arrow == null ? null : norm(-s.arrow);
  let side = s.roadSide, guessed = false, theta: number;
  // Front side: the road next to the tapped house wins (every house is judged by its own road).
  // When the plan's north arrow points another way, both readings are offered as buttons — the nearest
  // road can be a back lane, and the arrow only belongs to the plot the plan was drawn for.
  const roadNear = !!raw.road && raw.road.dist < 25;
  if (arrowTheta != null && base != null && roadNear && raw.road) {
    const sd = side === 'unknown' ? 'bottom' : side;
    const Froad = snap(base, raw.road.bearing), Farrow = norm(snap(base, arrowTheta) + SIDE_OFF[sd]);
    if (adiff(Froad, Farrow) > 45) choice = { road: Froad, arrow: Farrow, using: s.facePref === 'arrow' ? 'arrow' : 'road' };
  }
  if (arrowTheta != null && base != null && (!roadNear || choice?.using === 'arrow')) {
    sources.push(T.srcArrow);
    theta = snap(base, arrowTheta);
    if (side === 'unknown') { side = 'bottom'; guessed = true; }
  } else if (raw.road) {
    sources.push(T.srcNearestRoad(raw.road.name));
    const F = base != null ? snap(base, raw.road.bearing) : raw.road.bearing;
    if (side === 'unknown') { side = chooseSide(F, arrowTheta, fp, Wm, Dm); guessed = !arrowTheta; }
    theta = norm(F - SIDE_OFF[side]);
  } else if (arrowTheta != null) {
    sources.push(T.srcArrow);
    theta = base != null ? snap(base, arrowTheta) : arrowTheta;
    if (side === 'unknown') { side = 'bottom'; guessed = true; }
  } else {
    theta = base != null ? snap(base, 0) : 0;
    if (side === 'unknown') { side = 'bottom'; guessed = true; }
    notes.push(T.noteNoRoadNoArrow);
  }
  if (arrowTheta != null && (raw.road || base != null)) {
    const dd = adiff(theta, arrowTheta);
    if (dd > 5) notes.push(T.noteArrowDiff(r1(dd)));
  }
  if (guessed) notes.push(T.noteGuessedSide(side));
  if (fp && Wm && Dm) {
    const plan = [Wm, Dm].sort((a, b) => a - b), bld = [fp.len, fp.wid].sort((a, b) => a - b);
    notes.push(T.noteOutlineVsPlan(fp.src || 'OSM', r1(bld[1] / FT), r1(bld[0] / FT), r1(plan[1] / FT), r1(plan[0] / FT)));
  }
  // Two independent angle sources agreeing (road geometry + roof edges in the photo) is as good as a footprint.
  const agree = raw.road?.dir != null && !!raw.edge && raw.edge.conf > 0.25 && m90(raw.road.dir, raw.edge.ang) < 3;
  if (agree) sources.push(T.srcAgree);
  const conf = (fp || agree) && (raw.road || arrowTheta != null) && !guessed ? 'high'
    : base != null && (raw.road || arrowTheta != null) ? 'medium' : 'low';
  const auto: AutoPlacement = { sources, notes, conf, side: side as Side };
  if (choice) auto.choice = choice;
  // The plan goes where the user tapped (tap = middle of the plot). Google's road lines in small colonies are
  // too rough to shift it by; exact position comes from "Plot ke kone tap karo".
  if (s.manual) return { center: s.center, rot: s.rot, auto };
  return { center: fp ? fp.c : s.pin, rot: r1(theta), auto };
}
