'use client';
/* eslint-disable no-restricted-syntax -- pixel colours painted into stone textures, not Leadhood UI */

import * as THREE from 'three';
import type { StoneRef } from '../lib';
import { fetchMediaBlob } from '@/hooks/useResolvedMediaUrl';

/**
 * Built-in floor stones, painted on a canvas (no image files): marble with veins, granite with grains, Kota stone
 * and wood. Colours are RGB numbers because these are texture pixels, not app UI. Every painter draws what runs over
 * an edge again on the far side, so the texture tiles without seams (tiles take random parts of it).
 */
type Painter = (x: CanvasRenderingContext2D, n: number, rnd: () => number) => void;

const rgb = (c: number, a = 1) => `rgba(${(c >> 16) & 255},${(c >> 8) & 255},${c & 255},${a})`;

function seeded(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t ^= t + Math.imul(t ^ (t >>> 7), 61 | t); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/**
 * Draw `f` at the wrap offsets where a shape (bounds x0..x1, y0..y1, padding `pad`) reaches the canvas, so what
 * runs over an edge comes back on the far side.
 */
function wrapped(n: number, f: (ox: number, oy: number) => void, b?: [number, number, number, number], pad = 0) {
  for (const ox of [-n, 0, n]) for (const oy of [-n, 0, n]) {
    if (b && (b[0] + ox - pad > n || b[2] + ox + pad < 0 || b[1] + oy - pad > n || b[3] + oy + pad < 0)) continue;
    f(ox, oy);
  }
}
const bounds = (pts: [number, number][]): [number, number, number, number] => {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  return [x0, y0, x1, y1];
};

/** Soft round patches a shade lighter / darker (the cloudy body of the stone). */
function clouds(x: CanvasRenderingContext2D, n: number, rnd: () => number, cols: number[], count: number, alpha: number, size: number) {
  for (let i = 0; i < count; i++) {
    const cx = rnd() * n, cy = rnd() * n, r = n * size * (0.4 + rnd()), c = cols[Math.floor(rnd() * cols.length)], a = alpha * (0.5 + rnd());
    wrapped(n, (ox, oy) => {
      const g = x.createRadialGradient(cx + ox, cy + oy, 0, cx + ox, cy + oy, r);
      g.addColorStop(0, rgb(c, a)); g.addColorStop(1, rgb(c, 0));
      x.fillStyle = g; x.fillRect(cx + ox - r, cy + oy - r, 2 * r, 2 * r);
    }, [cx, cy, cx, cy], r);
  }
}

/** Fine mineral speckle: tiny dots (too small to need wrapping). */
function speckle(x: CanvasRenderingContext2D, n: number, rnd: () => number, cols: number[], count: number, alpha: number, size: number) {
  for (let i = 0; i < count; i++) {
    x.fillStyle = rgb(cols[Math.floor(rnd() * cols.length)], alpha * (0.4 + rnd() * 0.6));
    const s = size * (0.5 + rnd()) * n / 1024;
    x.fillRect(rnd() * n, rnd() * n, s, s);
  }
}

/** Fine grain all over (each pixel a touch lighter or darker); per pixel, so it tiles and shows no dot grid. */
function grain(x: CanvasRenderingContext2D, n: number, rnd: () => number, amp: number) {
  const img = x.getImageData(0, 0, n, n), d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const v = (rnd() - 0.5) * amp;
    d[i] += v; d[i + 1] += v; d[i + 2] += v;
  }
  x.putImageData(img, 0, 0);
}

/** Margin of the soft vein layer: room for the blur, so it wraps without a seam. */
const SOFT_PAD = 48;

/**
 * A marble vein: a wandering line that keeps a main direction, its width swelling and thinning, with short side
 * branches. The wide feathered body goes on `soft` (blurred later); a thin sharp core goes on the stone itself.
 */
function vein(x: CanvasRenderingContext2D, soft: CanvasRenderingContext2D, n: number, rnd: () => number, col: number, dir: number, len: number, width: number, strength: number, branches: boolean) {
  const step = n / 110, k = n / 1024;
  let px = rnd() * n, py = rnd() * n, ang = dir + (rnd() - 0.5) * 0.6;
  const pts: [number, number][] = [[px, py]];
  for (let s = 0; s < len; s++) {
    ang += (rnd() - 0.5) * 0.42 + (dir - ang) * 0.04;
    px += Math.cos(ang) * step; py += Math.sin(ang) * step;
    pts.push([px, py]);
  }
  const line = (c: CanvasRenderingContext2D, seg: [number, number][], lw: number, a: number, pad: number) => {
    c.strokeStyle = rgb(col, a * strength); c.lineWidth = Math.max(0.6, lw * k); c.lineCap = 'round'; c.lineJoin = 'round';
    wrapped(n, (ox, oy) => {
      c.beginPath();
      seg.forEach(([a1, b1], j) => (j ? c.lineTo(a1 + ox, b1 + oy) : c.moveTo(a1 + ox, b1 + oy)));
      c.stroke();
    }, bounds(seg), lw * k + pad);
  };
  // Width changes along the vein: draw it in short runs, each with its own width.
  const run = 6;
  for (let i = 0; i < pts.length - 1; i += run) {
    const seg = pts.slice(i, i + run + 1), w = width * (0.3 + rnd() * 1.2);
    line(soft, seg, w * 9, 0.07, SOFT_PAD);
    line(soft, seg, w * 3, 0.16, SOFT_PAD);
    line(x, seg, w * 0.7, 0.42 * (0.5 + rnd() * 0.5), 0);
  }
  if (!branches) return;
  for (let b = 0; b < 3 + Math.floor(rnd() * 4); b++) {
    const [bx, by] = pts[Math.floor(rnd() * pts.length)], a0 = dir + (rnd() < 0.5 ? 1 : -1) * (0.5 + rnd() * 0.9);
    let qx = bx, qy = by, qa = a0;
    const sub: [number, number][] = [[qx, qy]];
    for (let s = 0; s < 12 + rnd() * 30; s++) { qa += (rnd() - 0.5) * 0.5; qx += Math.cos(qa) * step; qy += Math.sin(qa) * step; sub.push([qx, qy]); }
    line(soft, sub, width * 2.4, 0.1, SOFT_PAD);
    line(x, sub, width * 0.4, 0.3, 0);
  }
}

const marble = (base: number, tones: number[], veinCol: number, o: { main: number; fine: number; width: number; strength: number; blur: number }): Painter => (x, n, rnd) => {
  x.fillStyle = rgb(base); x.fillRect(0, 0, n, n);
  clouds(x, n, rnd, tones, 70, 0.1, 0.18);
  clouds(x, n, rnd, [veinCol], 25, 0.035, 0.3);
  // Soft layer with a margin; strokes are wrapped into the margin too, so the blur matches across the edges.
  const sc = document.createElement('canvas');
  sc.width = sc.height = n + 2 * SOFT_PAD;
  const soft = sc.getContext('2d')!;
  soft.translate(SOFT_PAD, SOFT_PAD);
  const dir = rnd() * Math.PI;
  for (let v = 0; v < o.fine; v++) vein(x, soft, n, rnd, veinCol, dir + (rnd() - 0.5) * 1.4, 40 + rnd() * 80, o.width * 0.35, o.strength * 0.6, false);
  for (let v = 0; v < o.main; v++) vein(x, soft, n, rnd, veinCol, dir, 120 + rnd() * 100, o.width, o.strength, true);
  x.save();
  // Older Safari has no canvas filter: the soft layer then shows unblurred, still fine.
  x.filter = `blur(${o.blur * n / 1024}px)`;
  x.drawImage(sc, -SOFT_PAD, -SOFT_PAD);
  x.restore();
  grain(x, n, rnd, 7);
};

/**
 * Granite: packed crystals as a Voronoi pattern on the pixels (cells wrap round, so it tiles), mostly small grains
 * with some big feldspar crystals, each a slightly different shade; then cloudy patches and a few mica sparkles.
 */
const granite = (base: number, grains: number[], o: { cell: number; big: number; sparkle: number }): Painter => (x, n, rnd) => {
  const cols = [base, ...grains].map(c => [(c >> 16) & 255, (c >> 8) & 255, c & 255]);
  const layer = (cell: number) => {
    const g = Math.max(4, Math.round(n / cell)), sz = n / g, fx = new Float32Array(g * g), fy = new Float32Array(g * g);
    for (let i = 0; i < g * g; i++) { fx[i] = rnd(); fy[i] = rnd(); }
    return { g, sz, fx, fy };
  };
  const small = layer(o.cell * n / 1024), big = layer(o.cell * 3.2 * n / 1024);
  /** Index of the nearest cell point (wrapping), for pixel (px, py). */
  const nearest = (L: ReturnType<typeof layer>, px: number, py: number) => {
    const cx = Math.floor(px / L.sz), cy = Math.floor(py / L.sz);
    let best = 1e9, id = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const gx = cx + dx, gy = cy + dy, wx = ((gx % L.g) + L.g) % L.g, wy = ((gy % L.g) + L.g) % L.g, i = wy * L.g + wx;
      const ex = (gx + L.fx[i]) * L.sz - px, ey = (gy + L.fy[i]) * L.sz - py, d = ex * ex + ey * ey;
      if (d < best) { best = d; id = i; }
    }
    return id;
  };
  const hash = (i: number, k: number) => { let h = Math.imul(i ^ k, 0x9e3779b1); h ^= h >>> 15; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; return (h >>> 0) / 4294967296; };
  const img = x.createImageData(n, n), d = img.data;
  for (let py = 0; py < n; py++) for (let px = 0; px < n; px++) {
    const b = nearest(big, px, py), useBig = hash(b, 7) < o.big, id = useBig ? b + 1e6 : nearest(small, px, py);
    const r = hash(id, 1), c = r < 0.45 ? cols[0] : cols[1 + Math.floor(hash(id, 2) * (cols.length - 1))], v = 0.86 + hash(id, 3) * 0.28, j = (py * n + px) * 4;
    d[j] = Math.min(255, c[0] * v); d[j + 1] = Math.min(255, c[1] * v); d[j + 2] = Math.min(255, c[2] * v); d[j + 3] = 255;
  }
  x.putImageData(img, 0, 0);
  clouds(x, n, rnd, grains, 40, 0.06, 0.12);
  // Mica: rare bright flecks that catch the light.
  speckle(x, n, rnd, [0xffffff], o.sparkle, 0.5, 1.4);
};

const kota: Painter = (x, n, rnd) => {
  x.fillStyle = rgb(0x627269); x.fillRect(0, 0, n, n);
  // Mottled blue-green limestone: soft patches at two sizes, a few darker fossil spots, fine grain.
  clouds(x, n, rnd, [0x7d8b81, 0x4f5c56, 0x738279, 0x5a6a6e], 110, 0.2, 0.1);
  clouds(x, n, rnd, [0x8a8f7a, 0x4a5650], 20, 0.12, 0.3);
  clouds(x, n, rnd, [0x46524c], 60, 0.25, 0.012);
  grain(x, n, rnd, 14);
};

const wood: Painter = (x, n, rnd) => {
  x.fillStyle = rgb(0x9b6b43); x.fillRect(0, 0, n, n);
  for (let y = 0; y < n; y += 2) { x.fillStyle = rgb(rnd() > 0.5 ? 0x8a5d39 : 0xa8774d, 0.25); x.fillRect(0, y, n, 1); }
  for (let p = 0; p < 4; p++) { x.fillStyle = rgb(0x5e3d22, 0.5); x.fillRect(0, (p * n) / 4, n, 2); }
};

export const BUILTIN_STONES: { id: string; name: string; group: 'marble' | 'granite' | 'other'; paint: Painter; repeatM: number; rough: number }[] = [
  { id: 'statuario', name: 'Statuario white marble', group: 'marble', paint: marble(0xf3f1ec, [0xe6e4e0, 0xfbfaf7, 0xeae6df], 0x6f727a, { main: 4, fine: 9, width: 2.6, strength: 1, blur: 5 }), repeatM: 1.2, rough: 0.18 },
  { id: 'botticino', name: 'Botticino beige marble', group: 'marble', paint: marble(0xe6d7bc, [0xdccba9, 0xefe3cc, 0xd8c6a4], 0xa98d66, { main: 2, fine: 16, width: 1.6, strength: 0.75, blur: 6 }), repeatM: 1.2, rough: 0.22 },
  { id: 'emperador', name: 'Dark Emperador marble', group: 'marble', paint: marble(0x553e2f, [0x4a3528, 0x634a38, 0x3f2d22], 0xd8c3a5, { main: 6, fine: 22, width: 1.3, strength: 0.9, blur: 3 }), repeatM: 1.2, rough: 0.2 },
  { id: 'absolute-black', name: 'Absolute black granite', group: 'granite', paint: granite(0x141518, [0x1d1e22, 0x24252a, 0x0c0c0e], { cell: 3, big: 0.05, sparkle: 500 }), repeatM: 1.0, rough: 0.12 },
  { id: 'grey-granite', name: 'Grey granite', group: 'granite', paint: granite(0x8c8f93, [0x2b2d30, 0xd8d8d8, 0x5e6064, 0xb9babd, 0x9c9a96], { cell: 4, big: 0.12, sparkle: 1500 }), repeatM: 1.0, rough: 0.25 },
  { id: 'red-granite', name: 'Lakha red granite', group: 'granite', paint: granite(0x8a3b2c, [0x2a1712, 0xc66a52, 0x5a2a20, 0xe0a089, 0x9e4a37], { cell: 4.5, big: 0.25, sparkle: 1000 }), repeatM: 1.0, rough: 0.25 },
  { id: 'kota', name: 'Kota stone', group: 'other', paint: kota, repeatM: 0.6, rough: 0.6 },
  { id: 'wood', name: 'Wooden floor', group: 'other', paint: wood, repeatM: 2.4, rough: 0.55 },
];

export const DEFAULT_STONE: StoneRef = { kind: 'builtin', id: 'statuario', name: 'Statuario white marble' };

const cache = new Map<string, THREE.Texture>();

function configure(t: THREE.Texture) {
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** Canvas texture of a built-in stone (made once). */
export function builtinTexture(id: string): THREE.Texture {
  const k = `b:${id}`;
  const hit = cache.get(k);
  if (hit) return hit;
  const def = BUILTIN_STONES.find(s => s.id === id) ?? BUILTIN_STONES[0];
  const n = 1024, c = document.createElement('canvas');
  c.width = c.height = n;
  def.paint(c.getContext('2d')!, n, seeded(id.length * 7919 + id.charCodeAt(0)));
  const t = configure(new THREE.CanvasTexture(c));
  cache.set(k, t);
  return t;
}

/** Texture from a catalog product photo (data URL from /vastu/texture), made once per product. */
export function photoTexture(productId: string, dataUrl: string): THREE.Texture {
  const k = `p:${productId}`;
  const hit = cache.get(k);
  if (hit) return hit;
  const t = configure(new THREE.TextureLoader().load(dataUrl));
  cache.set(k, t);
  return t;
}

/**
 * Catalog stones sold with a matt surface (by name): Kota, sandstone, slate and the like, or a finish word.
 * "Polished" in the name wins (polished Kota is common).
 */
const MATT_NAME = /\b(kota|sand ?stone|slate|dholpur|tandur|mandana|gwalior|quartzite|cobble|flamed|leather(ed)?|honed|matt?e?|rough|sand ?blast(ed)?|rustic|brushed|lapatro)\b/i;
const POLISHED_NAME = /\b(polish(ed)?|mirror|glossy|high gloss)\b/i;

/**
 * Size of one texture tile on the floor, metres, how rough the surface is, and whether it is polished (a clear,
 * mirror-like coat) or matt (honed / natural: no clear coat, a little surface relief).
 */
export function stoneLook(ref: StoneRef): { repeatM: number; rough: number; polished: boolean } {
  if (ref.kind === 'builtin') {
    const d = BUILTIN_STONES.find(s => s.id === ref.id), rough = d?.rough ?? 0.2;
    return { repeatM: d?.repeatM ?? 1.2, rough, polished: rough < 0.3 };
  }
  // A catalog photo is usually a whole slab (about 1.8 m wide), polished unless its name says matt.
  const matt = MATT_NAME.test(ref.name) && !POLISHED_NAME.test(ref.name);
  return { repeatM: 1.8, rough: matt ? 0.6 : 0.15, polished: !matt };
}

let polishCache: THREE.Texture | null = null;
/**
 * How even the polish is (grey = data, not colour): soft smudges and faint swirl marks of the polishing machine, so a
 * polished floor's reflection is not a perfect mirror. Meant for the clear coat's roughness, at about 2 m a repeat.
 */
export function polishTexture(): THREE.Texture {
  if (polishCache) return polishCache;
  const n = 256, cv = document.createElement('canvas');
  cv.width = cv.height = n;
  const x = cv.getContext('2d')!, rnd = seeded(41);
  x.fillStyle = rgb(0xa0a0a0); x.fillRect(0, 0, n, n);
  clouds(x, n, rnd, [0xffffff, 0x707070], 50, 0.35, 0.22);
  x.lineWidth = 1.2;
  for (let i = 0; i < 40; i++) {
    const cx = rnd() * n, cy = rnd() * n, r = 8 + rnd() * 30, a0 = rnd() * 6.3, a1 = a0 + 1 + rnd() * 3;
    x.strokeStyle = rgb(rnd() < 0.5 ? 0xffffff : 0x606060, 0.12);
    wrapped(n, (ox, oy) => { x.beginPath(); x.arc(cx + ox, cy + oy, r, a0, a1); x.stroke(); }, [cx, cy, cx, cy], r);
  }
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.NoColorSpace;
  polishCache = t;
  return t;
}

/** A small preview (data URL) of a built-in stone for the picker. */
export function builtinPreview(id: string): string {
  const t = builtinTexture(id);
  return (t.image as HTMLCanvasElement).toDataURL('image/jpeg', 0.7);
}

const stored = new Map<string, Promise<THREE.Texture>>();

/** A texture kept in our storage (e.g. a material swatch made by the AI), loaded once with the user's login. */
export function storageTexture(key: string): Promise<THREE.Texture> {
  const hit = stored.get(key);
  if (hit) return hit;
  const p = fetchMediaBlob(key, key)
    .then(blob => new THREE.TextureLoader().loadAsync(URL.createObjectURL(blob)))
    .then(configure);
  p.catch(() => stored.delete(key));
  stored.set(key, p);
  return p;
}

/** Wall paint shades for the finish picker (texture colours, not app UI). */
export const PAINTS: { color: string; name: string }[] = [
  { color: '#f6f3ec', name: 'Off white' }, { color: '#fffaf0', name: 'Ivory' }, { color: '#efe4cf', name: 'Cream' },
  { color: '#e3d3b8', name: 'Beige' }, { color: '#c9b79c', name: 'Sand' }, { color: '#d9d9d6', name: 'Light grey' },
  { color: '#9a9b98', name: 'Stone grey' }, { color: '#4a4c4f', name: 'Charcoal' }, { color: '#cfe0d6', name: 'Mint' },
  { color: '#8fae95', name: 'Sage green' }, { color: '#cddbea', name: 'Sky blue' }, { color: '#4f6d8a', name: 'Teal blue' },
  { color: '#f1d5c9', name: 'Peach' }, { color: '#d9886a', name: 'Terracotta' }, { color: '#e8c76a', name: 'Mustard' },
  { color: '#7a3e3a', name: 'Maroon' },
];

/** Default wall paints: inside walls and the outside of the house. */
export const WALL_INSIDE = '#f1ece4';
export const WALL_OUTSIDE = '#e6dccb';


/** Metres of wall one plaster texture covers. */
export const PLASTER_M = 2;
let plasterCache: THREE.Texture | null = null;
/**
 * Sand-faced plaster, light grey (multiplies the paint colour): fine grain, soft trowel patches and faint rain
 * streaks, so painted walls read as real plaster rather than flat colour. Also used as the bump map.
 */
export function plasterTexture(): THREE.Texture {
  if (plasterCache) return plasterCache;
  const n = 512, cv = document.createElement('canvas');
  cv.width = cv.height = n;
  const x = cv.getContext('2d')!;
  const grey = (v: number, a = 1) => { x.globalAlpha = a; x.fillStyle = new THREE.Color(v / 255, v / 255, v / 255).getStyle(); };
  grey(238); x.fillRect(0, 0, n, n);
  let seed = 11;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  // Trowel patches: large soft blotches a shade lighter or darker.
  for (let i = 0; i < 60; i++) {
    const cx = rnd() * n, cy = rnd() * n, r = 30 + rnd() * 90, g = x.createRadialGradient(cx, cy, 0, cx, cy, r);
    const v = rnd() < 0.5 ? 'rgba(0,0,0,0.028)' : 'rgba(255,255,255,0.05)';
    g.addColorStop(0, v); g.addColorStop(1, 'rgba(0,0,0,0)');
    x.globalAlpha = 1; x.fillStyle = g; x.fillRect(cx - r, cy - r, 2 * r, 2 * r);
  }
  // Sand grain.
  for (let i = 0; i < 26000; i++) { grey(rnd() < 0.5 ? 205 : 255, 0.35); x.fillRect(rnd() * n, rnd() * n, 1.2, 1.2); }
  // Faint rain streaks running down from the top.
  for (let i = 0; i < 14; i++) {
    const sx = rnd() * n, len = n * (0.2 + rnd() * 0.5), g = x.createLinearGradient(0, 0, 0, len);
    g.addColorStop(0, 'rgba(70,64,56,0.04)'); g.addColorStop(1, 'rgba(70,64,56,0)');
    x.globalAlpha = 1; x.fillStyle = g; x.fillRect(sx, 0, 2 + rnd() * 5, len);
  }
  x.globalAlpha = 1;
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  plasterCache = t;
  return t;
}

let grassCache: THREE.Texture | null = null;
/** Lawn seen from eye height: mixed greens with darker clumps and a few dry patches (one texture = 4 m). */
export function grassTexture(): THREE.Texture {
  if (grassCache) return grassCache;
  const n = 512, cv = document.createElement('canvas');
  cv.width = cv.height = n;
  const x = cv.getContext('2d')!;
  let seed = 23;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const greens = [0x5b8a3a, 0x4c7a30, 0x6f9c45, 0x3f6a2a, 0x7fa653, 0x8f9a55];
  x.fillStyle = new THREE.Color(0x5a8838).getStyle(); x.fillRect(0, 0, n, n);
  for (let i = 0; i < 40; i++) {
    const cx = rnd() * n, cy = rnd() * n, r = 20 + rnd() * 70, g = x.createRadialGradient(cx, cy, 0, cx, cy, r);
    const c = new THREE.Color(greens[Math.floor(rnd() * greens.length)]);
    g.addColorStop(0, `rgba(${(c.r * 255) | 0},${(c.g * 255) | 0},${(c.b * 255) | 0},0.5)`); g.addColorStop(1, 'rgba(0,0,0,0)');
    x.fillStyle = g; x.fillRect(cx - r, cy - r, 2 * r, 2 * r);
  }
  for (let i = 0; i < 30000; i++) {
    x.globalAlpha = 0.35 + rnd() * 0.4;
    x.fillStyle = new THREE.Color(greens[Math.floor(rnd() * greens.length)]).getStyle();
    x.fillRect(rnd() * n, rnd() * n, 1, 2 + rnd() * 3);
  }
  x.globalAlpha = 1;
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  grassCache = t;
  return t;
}

/** Metres one cladding texture covers (4 × 4 panels of 1.2 × 0.6 m). */
export const PANEL_W = 4.8, PANEL_H = 2.4;
let panelCache: THREE.Texture | null = null;
/** Facade cladding panels (ACP / large tiles): slight tone change per panel and dark joints; multiplies the colour. */
export function panelTexture(): THREE.Texture {
  if (panelCache) return panelCache;
  const n = 512, cv = document.createElement('canvas');
  cv.width = n; cv.height = n / 2;
  const x = cv.getContext('2d')!;
  let k = 17;
  const rnd = () => { k = (k * 16807) % 2147483647; return k / 2147483647; };
  const pw = n / 4, ph = n / 8;
  for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) {
    const v = 0.86 + rnd() * 0.14;
    x.fillStyle = new THREE.Color(v, v, v).getStyle();
    x.fillRect(c * pw, r * ph, pw, ph);
    // a soft sheen across each panel
    const g = x.createLinearGradient(c * pw, r * ph, c * pw + pw, r * ph + ph);
    g.addColorStop(0, new THREE.Color(1, 1, 1).getStyle()); g.addColorStop(1, 'transparent');
    x.globalAlpha = 0.12; x.fillStyle = g; x.fillRect(c * pw, r * ph, pw, ph); x.globalAlpha = 1;
  }
  x.fillStyle = new THREE.Color(0.25, 0.25, 0.25).getStyle();
  for (let c = 0; c <= 4; c++) x.fillRect(c * pw - 1.5, 0, 3, n / 2);
  for (let r = 0; r <= 4; r++) x.fillRect(0, r * ph - 1.5, n, 3);
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  panelCache = t;
  return t;
}
