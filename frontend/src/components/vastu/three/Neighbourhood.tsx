'use client';
/* eslint-disable no-restricted-syntax -- texture pixels and 3D material colours of the generated neighbourhood, not Leadhood UI */

import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { VastuService } from '@/services/vastu.service';
import { base64Of } from '../editor/plan-file';
import {
  greenToScene, gridBearing, imagePointToLL, neighbourhood, openBuildings, overpass, roadProbeGrid, snappedToRoads, squareAround, tileBlock,
  type Hood, type HouseDesign, type LatLng, type RoadAccess, type RoadFront, type XY,
} from '../lib';

/** Plaster shades of Indian town houses (seeded per building). */
const TONES = [0xe8d3a9, 0xf1c9a5, 0xd8e2c8, 0xf4e4a6, 0xe9c4c0, 0xf5f1e8];
/** Usual car paints on Indian streets: white, silver, grey, red, black, blue. */
const CAR_COLOURS = [0xf2f2f0, 0xf2f2f0, 0xbfc3c7, 0x7d8186, 0xa3241f, 0x1c1d20, 0x2c4a7a];

/** A parked hatchback / sedan: body, glass cabin, wheels, head and tail lamps (lit at night). */
function ParkedCar({ x, z, ang, c, night }: { x: number; z: number; ang: number; c: number; night: boolean }) {
  return (
    <group position={[x, 0, z]} rotation={[0, ang, 0]}>
      <mesh position={[0, 0.62, 0]} castShadow receiveShadow><boxGeometry args={[4.1, 0.62, 1.72]} /><meshStandardMaterial color={c} roughness={0.25} metalness={0.55} /></mesh>
      <mesh position={[-0.2, 1.18, 0]} castShadow><boxGeometry args={[2.2, 0.55, 1.56]} /><meshStandardMaterial color={0x1d2730} roughness={0.08} metalness={0.4} /></mesh>
      <mesh position={[-0.2, 1.47, 0]}><boxGeometry args={[2.0, 0.05, 1.5]} /><meshStandardMaterial color={c} roughness={0.25} metalness={0.55} /></mesh>
      {[[-1.3, 0.78], [1.3, 0.78], [-1.3, -0.78], [1.3, -0.78]].map(([wx, wz], i) => (
        <mesh key={i} position={[wx, 0.33, wz]} rotation={[Math.PI / 2, 0, 0]} castShadow><cylinderGeometry args={[0.33, 0.33, 0.24, 16]} /><meshStandardMaterial color={0x141414} roughness={0.8} /></mesh>
      ))}
      <mesh position={[2.06, 0.7, 0.55]}><boxGeometry args={[0.04, 0.12, 0.3]} /><meshStandardMaterial color={0xffffff} emissive={0xfff2d0} emissiveIntensity={night ? 0.6 : 0} /></mesh>
      <mesh position={[2.06, 0.7, -0.55]}><boxGeometry args={[0.04, 0.12, 0.3]} /><meshStandardMaterial color={0xffffff} emissive={0xfff2d0} emissiveIntensity={night ? 0.6 : 0} /></mesh>
      <mesh position={[-2.06, 0.75, 0.6]}><boxGeometry args={[0.04, 0.12, 0.28]} /><meshStandardMaterial color={0xb01a1a} emissive={0xff2a1a} emissiveIntensity={night ? 0.8 : 0} /></mesh>
      <mesh position={[-2.06, 0.75, -0.6]}><boxGeometry args={[0.04, 0.12, 0.28]} /><meshStandardMaterial color={0xb01a1a} emissive={0xff2a1a} emissiveIntensity={night ? 0.8 : 0} /></mesh>
    </group>
  );
}

/** Ground square read by AI around the plot (metres each way). */
const AREA_HALF = 120;
type Surroundings = NonNullable<HouseDesign['surroundings']>;

// ---------- textures (canvas, made once) ----------
const texCache = new Map<string, THREE.Texture>();
function canvasTex(key: string, n: number, paint: (x: CanvasRenderingContext2D, n: number) => void): THREE.Texture {
  const hit = texCache.get(key);
  if (hit) return hit;
  const c = document.createElement('canvas');
  c.width = c.height = n;
  paint(c.getContext('2d')!, n);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  texCache.set(key, t);
  return t;
}
const rnd = (seed: number) => () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
const speckle = (base: string, dots: string[], count: number, size: number) => (x: CanvasRenderingContext2D, n: number) => {
  const r = rnd(7);
  x.fillStyle = base; x.fillRect(0, 0, n, n);
  for (let i = 0; i < count; i++) { x.fillStyle = dots[Math.floor(r() * dots.length)]; x.globalAlpha = 0.25 + r() * 0.5; x.fillRect(r() * n, r() * n, size * (0.5 + r()), size * (0.5 + r())); }
  x.globalAlpha = 1;
};
const groundTex = () => canvasTex('ground2', 512, speckle('#a3997a', ['#8f8a66', '#b5aa88', '#7f8456', '#9a8c6c', '#6f7d4a'], 11000, 3));
/** Large soft patches (shade only): worn paths, damp and dry ground, grass clumps, seen over a few hundred metres. */
const patchTex = () => canvasTex('patches', 512, (x, n) => {
  const r = rnd(13);
  x.fillStyle = '#ffffff'; x.fillRect(0, 0, n, n);
  for (let i = 0; i < 70; i++) {
    const cx = r() * n, cy = r() * n, rad = 20 + r() * 80, g = x.createRadialGradient(cx, cy, 0, cx, cy, rad);
    const v = Math.round(150 + r() * 80);
    g.addColorStop(0, `rgba(${v},${v},${v},0.8)`); g.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = g; x.fillRect(cx - rad, cy - rad, 2 * rad, 2 * rad);
  }
});
const lawnTex = () => canvasTex('lawn', 512, speckle('#5f8f3e', ['#4f7d33', '#6fa04a', '#557f37'], 12000, 2));
const soilTex = () => canvasTex('soil', 512, speckle('#b49a76', ['#a08663', '#c4ab86', '#94795a'], 8000, 3));
const asphaltTex = () => canvasTex('asphalt', 512, speckle('#3d3f42', ['#2f3134', '#4a4d51', '#55585c'], 16000, 2));
const pavingTex = () => canvasTex('paving', 256, (x, n) => {
  x.fillStyle = '#b9b4aa'; x.fillRect(0, 0, n, n);
  x.strokeStyle = '#8f8a80'; x.lineWidth = 3;
  for (let i = 0; i <= 4; i++) { x.beginPath(); x.moveTo(0, i * n / 4); x.lineTo(n, i * n / 4); x.stroke(); x.beginPath(); x.moveTo(i * n / 4, 0); x.lineTo(i * n / 4, n); x.stroke(); }
});
/**
 * One bay of an Indian town-house wall (u = metres along / 3.2, v = metres up / 3.2): sand-faced plaster, a window
 * with a dark aluminium frame, sky-tinted glass, an iron grill and a sill, the shadow of its sunshade above, and the
 * floor band at the slab.
 */
const facadeTex = () => canvasTex('facade2', 512, (x, n) => {
  const r = rnd(5);
  x.fillStyle = '#ffffff'; x.fillRect(0, 0, n, n);
  for (let i = 0; i < 9000; i++) { x.globalAlpha = 0.18; x.fillStyle = r() < 0.5 ? '#d8d8d8' : '#ffffff'; x.fillRect(r() * n, r() * n, 1.5, 1.5); }
  x.globalAlpha = 1;
  const wx = n * 0.3, wy = n * 0.3, ww = n * 0.4, wh = n * 0.38;
  // sunshade shadow, then the window
  const sh = x.createLinearGradient(0, wy - n * 0.1, 0, wy + n * 0.06);
  sh.addColorStop(0, 'rgba(0,0,0,0.30)'); sh.addColorStop(1, 'rgba(0,0,0,0)');
  x.fillStyle = sh; x.fillRect(wx - n * 0.05, wy - n * 0.1, ww + n * 0.1, n * 0.16);
  x.fillStyle = '#e9e6df'; x.fillRect(wx - n * 0.06, wy - n * 0.11, ww + n * 0.12, n * 0.035);
  x.fillStyle = '#2b2d30'; x.fillRect(wx - 6, wy - 6, ww + 12, wh + 12);
  const gl = x.createLinearGradient(0, wy, 0, wy + wh);
  gl.addColorStop(0, '#8fb3cf'); gl.addColorStop(0.55, '#3d5466'); gl.addColorStop(1, '#22303b');
  x.fillStyle = gl; x.fillRect(wx, wy, ww, wh);
  x.fillStyle = '#2b2d30'; x.fillRect(wx + ww / 2 - 3, wy, 6, wh);
  x.strokeStyle = 'rgba(30,30,30,0.85)'; x.lineWidth = 2;
  for (let i = 1; i < 7; i++) { x.beginPath(); x.moveTo(wx + (ww * i) / 7, wy); x.lineTo(wx + (ww * i) / 7, wy + wh); x.stroke(); }
  x.fillStyle = '#d9d5cc'; x.fillRect(wx - 10, wy + wh + 6, ww + 20, 9);
  // floor band at the slab
  x.fillStyle = 'rgba(0,0,0,0.10)'; x.fillRect(0, n * 0.93, n, n * 0.07);
  x.fillStyle = 'rgba(255,255,255,0.5)'; x.fillRect(0, n * 0.9, n, n * 0.03);
});
const glowTex = () => canvasTex('glow', 256, (x, n) => {
  x.fillStyle = '#000000'; x.fillRect(0, 0, n, n);
  x.fillStyle = '#ffcf8a'; x.fillRect(n * 0.3, n * 0.3, n * 0.4, n * 0.38);
  x.fillStyle = '#000000'; x.fillRect(n * 0.5 - 1, n * 0.3, 2, n * 0.38);
});

/** Satellite square (Esri World Imagery, CORS-enabled) around the plot: only sent to AI, never shown. */
async function satelliteSquare(center: LatLng, half: number): Promise<string | null> {
  const b = tileBlock(center, half + 40, 18), px = 256, W = b.size * px;
  const c = document.createElement('canvas');
  c.width = c.height = W;
  const x = c.getContext('2d');
  if (!x) return null;
  await Promise.all(Array.from({ length: b.size * b.size }, (_, k) => new Promise<void>(ok => {
    const i = k % b.size, j = Math.floor(k / b.size), img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => { x.drawImage(img, i * px, j * px, px, px); ok(); };
    img.onerror = () => ok();
    img.src = `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${b.z}/${b.y0 + j}/${b.x0 + i}`;
  })));
  // Crop the north-up square of `half` metres around the plot (lat / lng are close to linear at this size).
  const sq = squareAround(center, half);
  const fx = (lng: number) => (lng - b.nw.lng) / (b.se.lng - b.nw.lng) * W, fy = (lat: number) => (b.nw.lat - lat) / (b.nw.lat - b.se.lat) * W;
  const x0 = fx(sq.nw.lng), y0 = fy(sq.nw.lat), s = fx(sq.se.lng) - x0;
  const out = document.createElement('canvas');
  out.width = out.height = 1024;
  out.getContext('2d')!.drawImage(c, x0, y0, s, s, 0, 0, 1024, 1024);
  return out.toDataURL('image/jpeg', 0.86);
}

/** Flat shape (scene x / z) at height y, as a horizontal mesh geometry with world-space UVs (one repeat per 4 m). */
function flatShape(pts: XY[], y: number): THREE.BufferGeometry {
  const g = new THREE.ShapeGeometry(new THREE.Shape(pts.map(p => new THREE.Vector2(p.x, -p.y))));
  g.rotateX(-Math.PI / 2);
  g.translate(0, y, 0);
  const pos = g.attributes.position, uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, pos.getX(i) / 4, pos.getZ(i) / 4);
  return g;
}
/** A box from a to b (scene x / z), `w` wide, `h` high, standing at `y`. */
function segBox(a: XY, b: XY, w: number, h: number, y: number): THREE.BufferGeometry | null {
  const L = Math.hypot(b.x - a.x, b.y - a.y);
  if (L < 0.05) return null;
  const g = new THREE.BoxGeometry(L, h, w);
  g.rotateY(-Math.atan2(b.y - a.y, b.x - a.x));
  g.translate((a.x + b.x) / 2, y + h / 2, (a.y + b.y) / 2);
  return g;
}
/** Offset a polyline sideways by d metres. */
const offsetLine = (pts: XY[], d: number): XY[] => pts.map((p, i) => {
  const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)], L = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  return { x: p.x - (b.y - a.y) / L * d, y: p.y + (b.x - a.x) / L * d };
});

/**
 * The plot's real surroundings, generated in 3D (nothing pasted): neighbour houses from the building footprints
 * around it (Open Buildings / OSM) with parapets and windows; roads where they really run (OSM, else read by AI
 * from the satellite picture once and kept in the project) as asphalt with kerbs, footpaths and centre lines;
 * trees, lawns and bare plots read by AI; street lights that glow at night.
 */
export function Neighbourhood({ center, rot, plan, plot, access, night, saved, aiAvailable, onSaved, onFronts, onGrid }: {
  center: LatLng; rot: number; plan: { W: number; D: number }; plot: LatLng[] | null; night: boolean;
  /** The house's own road (lib/neighbourhood.ts RoadAccess). */
  access: RoadAccess | null;
  /** Plot sides that really have a road along them (to check the house faces one). */
  onFronts?: (fronts: RoadFront[]) => void;
  /** Street grid direction read from the neighbours' footprints and the roads (lib/plotfix.ts). */
  onGrid?: (grid: { bearing: number; strength: number } | null) => void;
  /** Surroundings AI read before for this place (design.surroundings). */
  saved: Surroundings | null;
  aiAvailable: boolean;
  onSaved: (s: Surroundings) => void;
}) {
  const at = `${center.lat.toFixed(5)},${center.lng.toFixed(5)}`;
  const [hood, setHood] = useState<Hood | null>(null);
  const asked = useRef('');
  const surr = saved && saved.at === at ? saved : null;

  // Neighbour footprints (+ OSM roads when that server answers, else the roads AI read).
  useEffect(() => {
    let off = false;
    void Promise.all([
      openBuildings(center).catch(() => []),
      // Overpass mirrors are often slow or down: give them 6 s, the other sources answer faster.
      overpass(center, 6000).catch(() => ({ buildings: [], roads: [] })),
      // Google Roads: the real road centre lines near the plot (a 10 × 10 probe grid, one call, cached on the server).
      VastuService.roads(roadProbeGrid(center, 90, 20)).then(r => snappedToRoads(r.snappedPoints)).catch(() => []),
    ]).then(([ob, osm, google]) => {
      if (off) return;
      const prints = ob.length ? ob.map(b => b.g) : osm.buildings;
      const aiRoads = (surr?.roads ?? []).map(r => ({ g: r.g, name: r.kind, type: r.kind === 'main' ? 'primary' : r.kind === 'lane' ? 'service' : 'residential', width: r.width }));
      // Real map data first; the AI read of the satellite picture only when no map source answered.
      const roads = osm.roads.length ? osm.roads : google.length ? google : aiRoads;
      const h = neighbourhood(center, rot, prints, roads, plan, plot, 120, access);
      setHood(h);
      onFronts?.(h.fronts);
      onGrid?.(gridBearing(center, prints, roads.map(r => r.g)));
    });
    return () => { off = true; };
    // the place, the turn and the AI read decide what to build
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [at, rot, surr, access?.x, access?.y, access?.gap, access?.width, access?.forced]);

  // Read roads / trees / green from the satellite picture once per place (kept in the project).
  useEffect(() => {
    if (surr || !aiAvailable || asked.current === at) return;
    asked.current = at;
    void (async () => {
      const img = await satelliteSquare(center, AREA_HALF);
      if (!img) return;
      const { surroundings: s } = await VastuService.readSurroundings(base64Of(img), AREA_HALF * 2);
      const sq = squareAround(center, AREA_HALF), ll = (p: [number, number]) => imagePointToLL(p, sq.nw, sq.se);
      onSaved({
        at,
        roads: s.roads.map(r => ({ g: r.pts.map(ll), width: r.width, kind: r.kind })),
        trees: s.trees.map(ll),
        parks: s.parks.map(p => p.map(ll)),
        empty: s.emptyPlots.map(p => p.map(ll)),
      });
    })().catch(() => { /* surroundings are optional: keep the plain ground */ });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [at, surr, aiAvailable]);

  const green = useMemo(() => (surr ? greenToScene(center, rot, surr, plan) : { trees: [], parks: [], empty: [] }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [surr, rot, at, plan.W, plan.D]);

  // Neighbour houses: extruded footprints (walls with windows, plain roof) + a parapet along each roof edge.
  const blocks = useMemo(() => {
    if (!hood) return [];
    const byTone = new Map<number, THREE.BufferGeometry[]>(), parapets: THREE.BufferGeometry[] = [], tanks: THREE.BufferGeometry[] = [], cabins: THREE.BufferGeometry[] = [];
    for (const b of hood.buildings) {
      const g = new THREE.ExtrudeGeometry(new THREE.Shape(b.pts.map(p => new THREE.Vector2(p.x, -p.y))), { depth: b.h - 0.9, bevelEnabled: false });
      g.rotateX(-Math.PI / 2);
      const pos = g.attributes.position, uv = g.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, (pos.getX(i) + pos.getZ(i)) / 3.2, pos.getY(i) / 3.2);
      byTone.set(b.tone, [...(byTone.get(b.tone) ?? []), g.index ? g.toNonIndexed() : g]);
      for (let i = 0; i < b.pts.length; i++) {
        const pg = segBox(b.pts[i], b.pts[(i + 1) % b.pts.length], 0.15, 0.9, b.h - 0.9);
        if (pg) parapets.push(pg.toNonIndexed());
      }
      // On the roof, as on most Indian houses: a black water tank on a stand, and a stair cabin (mumty) on taller ones.
      const cx = b.pts.reduce((a, p) => a + p.x, 0) / b.pts.length, cz = b.pts.reduce((a, p) => a + p.y, 0) / b.pts.length;
      const top = b.h - 0.9, r = rnd(Math.abs(Math.round(cx * 97 + cz * 31)) + 1), ox = (r() - 0.5) * 2, oz = (r() - 0.5) * 2;
      const tank = new THREE.CylinderGeometry(0.55, 0.55, 1.05, 16).toNonIndexed();
      tank.translate(cx + ox, top + 0.35 + 0.52, cz + oz);
      const stand = new THREE.BoxGeometry(1.3, 0.35, 1.3).toNonIndexed();
      stand.translate(cx + ox, top + 0.17, cz + oz);
      tanks.push(tank); parapets.push(stand);
      if (b.storeys >= 2) {
        const cab = new THREE.BoxGeometry(2.4, 2.4, 2.8).toNonIndexed();
        cab.translate(cx - ox * 0.8, top + 1.2, cz - oz * 0.8);
        cabins.push(cab);
      }
    }
    const roof = new THREE.MeshStandardMaterial({ color: 0xbdb8ae, roughness: 0.95 });
    const out = [...byTone.entries()].map(([tone, gs]) => {
      const merged = mergeGeometries(gs, false);
      merged.clearGroups();
      let start = 0;
      for (const g of gs) { for (const gr of g.groups) merged.addGroup(start + gr.start, gr.count, gr.materialIndex ?? 0); start += g.attributes.position.count; }
      return {
        geo: merged,
        mat: [roof, new THREE.MeshStandardMaterial({ color: TONES[tone], map: facadeTex(), roughness: 0.92, emissive: night ? 0xffffff : 0x000000, emissiveMap: night ? glowTex() : null, emissiveIntensity: night ? 0.9 : 0 })] as THREE.Material[],
      };
    });
    if (parapets.length) out.push({ geo: mergeGeometries(parapets, false), mat: [new THREE.MeshStandardMaterial({ color: 0xe2ddd2, roughness: 0.9 })] });
    if (cabins.length) out.push({ geo: mergeGeometries(cabins, false), mat: [new THREE.MeshStandardMaterial({ color: 0xe9e2d4, map: facadeTex(), roughness: 0.92 })] });
    if (tanks.length) out.push({ geo: mergeGeometries(tanks, false), mat: [new THREE.MeshStandardMaterial({ color: 0x1b1c1e, roughness: 0.55 })] });
    return out;
  }, [hood, night]);

  // Roads: asphalt ribbon, raised kerb + footpath on both sides (streets / main roads), dashed centre line (main).
  const roads = useMemo(() => {
    if (!hood) return null;
    const asphalt: THREE.BufferGeometry[] = [], kerb: THREE.BufferGeometry[] = [], walk: THREE.BufferGeometry[] = [], marks: THREE.BufferGeometry[] = [], lamps: { x: number; z: number }[] = [];
    const cars: { x: number; z: number; ang: number; c: number }[] = [], pick = rnd(41);
    for (const r of hood.roads) {
      const half = r.width / 2, path = r.width >= 5.5;
      for (let i = 0; i + 1 < r.pts.length; i++) {
        const a = r.pts[i], b = r.pts[i + 1], L = Math.hypot(b.x - a.x, b.y - a.y);
        const g = segBox(a, b, r.width, 0.04, 0);
        if (g) asphalt.push(g);
        if (path) for (const s of [-1, 1]) {
          const ka = offsetLine([a, b], s * (half + 0.1)), kb = offsetLine([a, b], s * (half + 0.95));
          const k = segBox(ka[0], ka[1], 0.2, 0.15, 0), w = segBox(kb[0], kb[1], 1.5, 0.12, 0);
          if (k) kerb.push(k);
          if (w) walk.push(w);
        }
        if (r.width >= 8) for (let t = 1; t < L; t += 6) {
          const p = { x: a.x + (b.x - a.x) * t / L, y: a.y + (b.y - a.y) * t / L };
          const q = { x: a.x + (b.x - a.x) * Math.min(L, t + 3) / L, y: a.y + (b.y - a.y) * Math.min(L, t + 3) / L };
          const m = segBox(p, q, 0.15, 0.005, 0.04);
          if (m) marks.push(m);
        }
        // Cars parked along the kerb here and there (streets wide enough for parking), clear of the plot.
        if (r.width >= 5.5) for (let t = 6; t < L - 3; t += 13) {
          if (pick() < 0.55) continue;
          const sd = pick() < 0.5 ? 1 : -1, ed = offsetLine([a, b], sd * (half - 1.05));
          const cx = ed[0].x + (ed[1].x - ed[0].x) * t / L, cz = ed[0].y + (ed[1].y - ed[0].y) * t / L;
          if (Math.hypot(cx, cz) > 90 || Math.hypot(cx, cz) < Math.max(plan.W, plan.D) / 2 + 2) continue;
          cars.push({ x: cx, z: cz, ang: -Math.atan2(b.y - a.y, b.x - a.x) + (pick() < 0.5 ? 0 : Math.PI), c: CAR_COLOURS[Math.floor(pick() * CAR_COLOURS.length)] });
        }
        // street lights every ~25 m on one side
        const side = offsetLine([a, b], half + 0.6);
        for (let t = 8; t < L; t += 25) {
          const p = { x: side[0].x + (side[1].x - side[0].x) * t / L, z: side[0].y + (side[1].y - side[0].y) * t / L };
          if (Math.hypot(p.x, p.z) < 110) lamps.push(p);
        }
      }
    }
    const m = (gs: THREE.BufferGeometry[]) => (gs.length ? mergeGeometries(gs, false) : null);
    return { asphalt: m(asphalt), kerb: m(kerb), walk: m(walk), marks: m(marks), lamps: lamps.slice(0, 40), cars: cars.slice(0, 18) };
    // the plan size only keeps cars off the house
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hood]);

  // Ground pieces: lawns / parks and bare plots read by AI.
  const patches = useMemo(() => ({
    parks: green.parks.length ? mergeGeometries(green.parks.map(p => flatShape(p, 0.01)), false) : null,
    empty: green.empty.length ? mergeGeometries(green.empty.map(p => flatShape(p, 0.008)), false) : null,
  }), [green]);

  // Trees: trunks and two-blob crowns, sized from a stable seed.
  const trees = useMemo(() => green.trees.slice(0, 80).map((p, i) => ({ p, s: 0.8 + ((i * 37) % 10) / 20 })), [green]);

  const ground = useMemo(() => { const t = groundTex().clone(); t.repeat.set(70, 70); t.needsUpdate = true; return t; }, []);
  const groundPatches = useMemo(() => { const t = patchTex().clone(); t.repeat.set(1.6, 1.6); t.colorSpace = THREE.NoColorSpace; t.needsUpdate = true; return t; }, []);
  return (
    <group>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.012, 0]} receiveShadow>
        <planeGeometry args={[280, 280]} />
        <meshStandardMaterial map={ground} aoMap={groundPatches} aoMapIntensity={1} roughness={1} color={night ? 0x5a5f6a : 0xffffff} />
      </mesh>
      {patches.parks && <mesh geometry={patches.parks} receiveShadow><meshStandardMaterial map={lawnTex()} roughness={1} /></mesh>}
      {patches.empty && <mesh geometry={patches.empty} receiveShadow><meshStandardMaterial map={soilTex()} roughness={1} /></mesh>}
      {roads?.asphalt && <mesh geometry={roads.asphalt} receiveShadow><meshStandardMaterial map={asphaltTex()} roughness={0.95} /></mesh>}
      {roads?.walk && <mesh geometry={roads.walk} receiveShadow castShadow><meshStandardMaterial map={pavingTex()} roughness={0.9} /></mesh>}
      {roads?.kerb && <mesh geometry={roads.kerb} receiveShadow><meshStandardMaterial color={0xd8d6cf} roughness={0.8} /></mesh>}
      {roads?.marks && <mesh geometry={roads.marks}><meshStandardMaterial color={0xf2f2ee} roughness={0.6} /></mesh>}
      {roads?.lamps.map((l, i) => (
        <group key={`lamp${i}`} position={[l.x, 0, l.z]}>
          <mesh position={[0, 3, 0]} castShadow><cylinderGeometry args={[0.06, 0.09, 6, 8]} /><meshStandardMaterial color={0x5d6166} metalness={0.6} roughness={0.4} /></mesh>
          <mesh position={[0, 6.05, 0]}><boxGeometry args={[0.5, 0.12, 0.25]} /><meshStandardMaterial color={0xfff3d6} emissive={0xffe2a8} emissiveIntensity={night ? 4 : 0.2} /></mesh>
        </group>
      ))}
      {roads?.cars.map((c, i) => <ParkedCar key={`car${i}`} {...c} night={night} />)}
      {trees.map(({ p, s }, i) => (
        <group key={`tree${i}`} position={[p.x, 0, p.y]} scale={s}>
          <mesh position={[0, 1.4, 0]} castShadow><cylinderGeometry args={[0.15, 0.22, 2.8, 7]} /><meshStandardMaterial color={0x6b4a2f} roughness={0.9} /></mesh>
          <mesh position={[0, 3.6, 0]} castShadow><icosahedronGeometry args={[1.8, 1]} /><meshStandardMaterial color={0x3f7a35} roughness={0.95} flatShading /></mesh>
          <mesh position={[0.7, 3.0, 0.4]} castShadow><icosahedronGeometry args={[1.2, 1]} /><meshStandardMaterial color={0x4c8a3c} roughness={0.95} flatShading /></mesh>
        </group>
      ))}
      {blocks.map((b, i) => <mesh key={i} geometry={b.geo} material={b.mat.length === 1 ? b.mat[0] : b.mat} castShadow receiveShadow />)}
    </group>
  );
}
