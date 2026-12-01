'use client';

import { useEffect, useMemo } from 'react';
import type { ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  CEILING_SUGGEST, FINISH_TOP, KITCHEN, SLAB_M, WALL_H, fitBath, fitKitchen,
  type BathDesign, type HouseDesign, type KitchenDesign, type RoomDesign, type RoomSide, type RoomType, type Shutter, type StoneRef, type Storey3D, type Wallpaper, type Wood,
} from '../lib';
import { TILE_TOP, bandPieces, facePoint, roomFaces, type RoomFace } from '../lib/interiors';
import { faceMatrix, metresUV, metric, sheet, tileTexture } from './Interiors3D';
import { DEFAULT_STONE, WALL_INSIDE, builtinTexture, stoneLook } from './stones';

// 3D material colours (not app UI): wallpapers (base, ink), wood tones, kitchen shutters, bath fittings, porcelain.
export const PAPER_COL: Record<Wallpaper, [number, number]> = {
  damask: [0xece3d2, 0xc9b48a], stripe: [0xf1ece2, 0xd8cdb8], linen: [0xe7e0d3, 0xd3cab9], geometric: [0xf2efe9, 0x9c8f7a], leaf: [0xe4eadf, 0x7f9a7a], brick: [0xf3f1ec, 0xd9d4ca],
};
export const WOOD_COL: Record<Wood, number> = { walnut: 0xa77b52, oak: 0xd2b48a, teak: 0xb88550, ash: 0xe2d6c2 };
export const SHUTTER_COL: Record<Shutter, number> = { white: 0xf4f2ee, grey: 0x8d9094, walnut: 0x8a6544, sage: 0x9fb19b, navy: 0x2f3e55, oak: 0xc9a77c };
export const FITTING_COL = { chrome: 0xd8dade, black: 0x1f1f21, gold: 0xc7a35c } as const;
const COL = { porcelain: 0xfbfbf9, plinth: 0x2a2826, glass: 0xdfeceb, steel: 0xc9cbcd, hob: 0x111214, led: 0xffe2b8, ledGlow: 0xffc98a, mirror: 0xe8ecef, niche: 0xd8d2c8 };
const PAPER_M = 0.6;

const texCache = new Map<string, THREE.Texture>();
const css = (v: number) => new THREE.Color(v).getStyle();

/** A wallpaper pattern drawn on a canvas covering PAPER_M metres. */
function paperCanvas(p: Wallpaper, n = 256): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = c.height = n;
  const g = c.getContext('2d')!, [base, ink] = PAPER_COL[p];
  g.fillStyle = css(base);
  g.fillRect(0, 0, n, n);
  g.fillStyle = css(ink);
  g.strokeStyle = css(ink);
  if (p === 'stripe') for (let x = 0; x < n; x += n / 6) g.fillRect(x, 0, n / 14, n);
  if (p === 'linen') { g.globalAlpha = 0.35; for (let k = 0; k < 400; k++) { const y = (k * 37) % n; g.fillRect(0, y, n, 1); g.fillRect((k * 53) % n, 0, 1, n); } }
  if (p === 'damask') for (const [x, y] of [[0.25, 0.25], [0.75, 0.75], [0.75, 0.25], [0.25, 0.75]]) {
    g.beginPath(); g.ellipse(x * n, y * n, n * 0.08, n * 0.16, 0, 0, Math.PI * 2); g.fill();
    g.beginPath(); g.ellipse(x * n, y * n, n * 0.16, n * 0.05, 0, 0, Math.PI * 2); g.fill();
  }
  if (p === 'geometric') { g.lineWidth = n / 80; for (let k = -n; k < 2 * n; k += n / 4) { g.beginPath(); g.moveTo(k, 0); g.lineTo(k + n, n); g.stroke(); g.beginPath(); g.moveTo(k + n, 0); g.lineTo(k, n); g.stroke(); } }
  if (p === 'leaf') for (let k = 0; k < 9; k++) { g.save(); g.translate(((k % 3) + 0.5) * n / 3, (Math.floor(k / 3) + 0.5) * n / 3); g.rotate(k * 0.9); g.beginPath(); g.ellipse(0, 0, n * 0.03, n * 0.09, 0, 0, Math.PI * 2); g.fill(); g.restore(); }
  if (p === 'brick') { g.lineWidth = 2; for (let r = 0; r < 8; r++) { g.beginPath(); g.moveTo(0, (r * n) / 8); g.lineTo(n, (r * n) / 8); g.stroke(); for (let k = 0; k < 4; k++) { const x = ((k + (r % 2 ? 0.5 : 0)) * n) / 4; g.beginPath(); g.moveTo(x, (r * n) / 8); g.lineTo(x, ((r + 1) * n) / 8); g.stroke(); } } }
  return c;
}
/** Small preview image of a wallpaper (for the panel's swatches). */
export function wallpaperPreview(p: Wallpaper): string {
  return paperCanvas(p, 96).toDataURL();
}
function paperTexture(p: Wallpaper): THREE.Texture {
  const k = `paper:${p}`, hit = texCache.get(k);
  if (hit) return hit;
  const t = new THREE.CanvasTexture(paperCanvas(p, 512));
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  texCache.set(k, t);
  return t;
}
/** Ceramic wall tiles of a size and laying pattern, with grout: a canvas 2.4 m square. */
function bathTileTexture(size: BathDesign['size'], pattern: BathDesign['pattern']): THREE.Texture {
  const k = `bt:${size}:${pattern}`, hit = texCache.get(k);
  if (hit) return hit;
  const n = 1024, M = 2.4, c = document.createElement('canvas');
  c.width = c.height = n;
  const g = c.getContext('2d')!, px = n / M;
  const [a, b] = size.split('x').map(v => Number(v) / 1000);
  const [tw, th] = pattern === 'vertical' ? [Math.min(a, b), Math.max(a, b)] : [Math.max(a, b), Math.min(a, b)];
  g.fillStyle = css(0xcdc6ba);
  g.fillRect(0, 0, n, n);
  const rows = Math.round(M / th), cols = Math.round(M / tw);
  for (let r = 0; r < rows; r++) for (let q = -1; q <= cols; q++) {
    const x = (q + (pattern === 'brick' && r % 2 ? 0.5 : 0)) * tw * px, y = r * th * px;
    g.fillStyle = css((r * 7 + q * 3) % 5 === 0 ? 0xe8e2d8 : 0xefeae2);
    g.fillRect(x + 1.5, y + 1.5, tw * px - 3, th * px - 3);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  texCache.set(k, t);
  return t;
}

type Make = () => THREE.Material;
class Bag {
  map = new Map<string, { make: Make; geos: THREE.BufferGeometry[] }>();
  add(k: string, make: Make, g: THREE.BufferGeometry) {
    const b = this.map.get(k) ?? { make, geos: [] };
    b.geos.push(g);
    this.map.set(k, b);
  }
  /** A box on a face: [a, b] along it, [lo, hi] up from y0, [o0, o1] out into the room. */
  box(k: string, make: Make, f: RoomFace, y0: number, a: number, b: number, lo: number, hi: number, o0: number, o1: number) {
    const w = b - a, h = hi - lo, d = o1 - o0;
    if (w < 0.003 || h < 0.003 || d < 0.001) return;
    const g = metresUV(new THREE.BoxGeometry(w, h, d), w, h, d, a, lo);
    g.applyMatrix4(faceMatrix(f, (a + b) / 2, y0 + (lo + hi) / 2, (o0 + o1) / 2));
    this.add(k, make, g);
  }
  quad(k: string, make: Make, f: RoomFace, y0: number, a: number, b: number, lo: number, hi: number, off: number) {
    this.add(k, make, sheet(f, y0, a, b, lo, hi, () => off));
  }
  put(k: string, make: Make, g: THREE.BufferGeometry, m: THREE.Matrix4) {
    this.add(k, make, g.applyMatrix4(m));
  }
}

type TexOf = (ref: StoneRef) => THREE.Texture;
const stoneKey = (r: StoneRef) => (r.kind === 'builtin' ? `b${r.id}` : `p${r.productId}`);

function build(st: Storey3D, design: HouseDesign, textureOf: TexOf, night: boolean): Bag {
  const B = new Bag(), y0 = st.y + SLAB_M, faces = roomFaces(st);
  const std = (color: number, roughness: number, metalness = 0, extra: THREE.MeshStandardMaterialParameters = {}): Make => () => new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra });
  const stone = (ref: StoneRef): [string, Make] => [`stone:${stoneKey(ref)}`, () => {
    const look = stoneLook(ref);
    return new THREE.MeshPhysicalMaterial({ map: metric(textureOf(ref), look.repeatM), roughness: look.rough, clearcoat: look.rough < 0.3 ? 0.7 : 0, clearcoatRoughness: 0.08 });
  }];
  const paint = (color: string): [string, Make] => [`paint:${color}`, () => new THREE.MeshStandardMaterial({ color, roughness: 0.9 })];
  const paper = (p: Wallpaper): [string, Make] => [`paper:${p}`, () => new THREE.MeshStandardMaterial({ map: metric(paperTexture(p), PAPER_M), roughness: 0.85 })];
  const wood = (w: Wood): [string, Make] => [`wood:${w}`, () => new THREE.MeshStandardMaterial({ color: WOOD_COL[w], map: metric(builtinTexture('wood'), 1.6), roughness: 0.5 })];
  const led: [string, Make] = ['led', std(COL.led, 0.6, 0, { emissive: COL.ledGlow, emissiveIntensity: night ? 3 : 1.1 })];
  const porcelain: [string, Make] = ['porcelain', () => new THREE.MeshPhysicalMaterial({ color: COL.porcelain, roughness: 0.15, clearcoat: 1, clearcoatRoughness: 0.05 })];
  const metal = (f: BathDesign['fittings']): [string, Make] => [`fit:${f}`, std(FITTING_COL[f], f === 'black' ? 0.4 : 0.15, f === 'black' ? 0.3 : 1)];
  const floorOf = (roomId: string): StoneRef => design.floorStone[roomId] || design.defaultStone || DEFAULT_STONE;
  const by = new Map<string, number[]>();
  faces.forEach((f, i) => by.set(f.roomId, [...(by.get(f.roomId) ?? []), i]));

  for (const [roomId, idx] of by) {
    const rd: RoomDesign | undefined = design.rooms?.[roomId];
    if (!rd) continue;
    const type = faces[idx[0]].type, wet = type === 'toilet' && !!rd.bath;
    const ceil = design.ceiling?.[roomId]?.kind ?? CEILING_SUGGEST[type as RoomType] ?? 'none';
    const top = ceil === 'none' ? WALL_H - 0.005 : FINISH_TOP;
    const tileTop = wet ? (rd.bath!.height === 'full' ? top : TILE_TOP) : 0;

    // ---- walls ----
    for (const i of idx) {
      const f = faces[i], w = rd.walls?.[f.side];
      if (wet) {
        const t: [string, Make] = rd.bath!.tile ? stone(rd.bath!.tile) : [`bt:${rd.bath!.size}:${rd.bath!.pattern}`, () => new THREE.MeshPhysicalMaterial({ map: metric(bathTileTexture(rd.bath!.size, rd.bath!.pattern), 2.4), roughness: 0.2, clearcoat: 0.6, clearcoatRoughness: 0.1 })];
        for (const [a, b, lo, hi] of bandPieces(f, 0, tileTop)) B.box(t[0], t[1], f, y0, a, b, lo, hi, 0, 0.012);
        if (rd.bath!.height === '7ft') for (const [a, b] of bandPieces(f, tileTop - 0.004, tileTop + 0.012).map(p => [p[0], p[1]])) B.box(...metal(rd.bath!.fittings), f, y0, a, b, tileTop - 0.004, tileTop + 0.012, 0, 0.02);
      }
      if (!w) continue;
      const dado = wet || !w.dado ? 0 : Math.min(w.dado, top - 0.3), lo = Math.max(tileTop, dado);
      if (dado > 0) {
        const ds = stone(w.dadoStone ?? floorOf(roomId));
        for (const [a, b, l, h] of bandPieces(f, 0, dado)) B.box(ds[0], ds[1], f, y0, a, b, l, h, 0, 0.02);
        for (const [a, b, l, h] of bandPieces(f, dado, dado + 0.02)) B.box(ds[0], ds[1], f, y0, a, b, l, h, 0, 0.03);
      }
      const pieces = bandPieces(f, lo, top);
      if (!pieces.length) continue;
      for (const [a, b, l, h] of pieces) {
        if (w.kind === 'paint') B.quad(...paint(w.color ?? WALL_INSIDE), f, y0, a, b, l, h, 0.003);
        else if (w.kind === 'stone') B.box(...stone(w.stone ?? floorOf(roomId)), f, y0, a, b, l, h, 0, 0.022);
        else if (w.kind === 'wallpaper') B.quad(...paper(w.paper ?? 'damask'), f, y0, a, b, l, h, 0.003);
        else if (w.kind === 'wood') B.box(...wood(w.wood ?? 'walnut'), f, y0, a, b, l, h, 0, 0.018);
        else {
          // fluted: a backing board and vertical battens
          const wd = wood(w.wood ?? 'walnut');
          B.box(wd[0], wd[1], f, y0, a, b, l, h, 0, 0.012);
          const n = Math.max(1, Math.floor((b - a) / 0.05));
          for (let k = 0; k < n; k++) { const s = a + ((b - a) * (k + 0.5)) / n; B.box(wd[0], wd[1], f, y0, s - 0.016, s + 0.016, l, h, 0.012, 0.03); }
        }
      }
      if (w.feature && w.kind !== 'paint') {
        // LED reveal at both ends and along the top of the finish
        const a = Math.min(...pieces.map(p => p[0])), b = Math.max(...pieces.map(p => p[1]));
        for (const s of [a + 0.006, b - 0.006]) B.box(...led, f, y0, s - 0.005, s + 0.005, lo + 0.02, top - 0.02, 0.022, 0.03);
        B.box(...led, f, y0, a, b, top - 0.012, top, 0.022, 0.034);
      }
    }

    // ---- floor border ----
    const sl = st.slabs.find(s => s.roomId === roomId);
    if (rd.border && sl) {
      const { gap, width } = rd.border, s = stone(rd.border.stone), x0 = sl.x - sl.w / 2 + gap, x1 = sl.x + sl.w / 2 - gap, z0 = sl.z - sl.d / 2 + gap, z1 = sl.z + sl.d / 2 - gap, yy = y0 + 0.006;
      const strip = (cx: number, cz: number, w: number, d: number) => {
        if (w <= 0.02 || d <= 0.02) return;
        const g = new THREE.BoxGeometry(w, 0.006, d);
        metresUV(g, w, 0.006, d, cx - w / 2, cz - d / 2);
        B.put(s[0], s[1], g, new THREE.Matrix4().makeTranslation(cx, yy, cz));
      };
      strip((x0 + x1) / 2, z0 + width / 2, x1 - x0, width);
      strip((x0 + x1) / 2, z1 - width / 2, x1 - x0, width);
      strip(x0 + width / 2, (z0 + z1) / 2, width, z1 - z0 - 2 * width);
      strip(x1 - width / 2, (z0 + z1) / 2, width, z1 - z0 - 2 * width);
    }

    if (wet) bath(B, faces, idx, rd.bath!, y0, { stone, metal, porcelain, led, std });
    if (type === 'kitchen' && rd.kitchen) kitchen(B, faces, idx, rd.kitchen, y0, rd.kitchen.counter ?? design.counterFinish ?? { kind: 'builtin', id: 'absolute-black', name: 'Absolute black granite' }, { stone, metal, porcelain, led, std });
  }
  return B;
}

type Kit = {
  stone: (r: StoneRef) => [string, Make];
  metal: (f: BathDesign['fittings']) => [string, Make];
  porcelain: [string, Make];
  led: [string, Make];
  std: (color: number, roughness: number, metalness?: number, extra?: THREE.MeshStandardMaterialParameters) => Make;
};

/** Vanity with a stone top and basin, a WC, a shower glass or a tub, a niche and a mirror cabinet. */
function bath(B: Bag, faces: RoomFace[], idx: number[], b: BathDesign, y0: number, K: Kit) {
  const fit = fitBath(faces, idx, b.wet), fm = K.metal(b.fittings);
  const glass: [string, Make] = ['glass', () => new THREE.MeshPhysicalMaterial({ color: COL.glass, roughness: 0.02, transmission: 0.9, transparent: true, opacity: 0.35, side: THREE.DoubleSide, depthWrite: false })];
  if (fit.wet) {
    const f = faces[fit.wet.face], { a, b: e, deep } = fit.wet;
    if (b.wet === 'glass') {
      // a fixed glass panel across the open side, a slim profile, a tray edge and a rain shower
      B.box(...glass, f, y0, a + 0.02, e - 0.02, 0.05, 2.0, deep - 0.005, deep + 0.005);
      B.box(...fm, f, y0, a, e, 2.0, 2.02, deep - 0.01, deep + 0.01);
      B.box(...K.stone({ kind: 'builtin', id: 'statuario', name: 'Statuario white marble' }), f, y0, a, e, 0, 0.04, deep - 0.03, deep + 0.03);
      const c = (a + e) / 2;
      B.box(...fm, f, y0, c - 0.012, c + 0.012, 1.1, 2.15, 0.014, 0.04);
      B.put(fm[0], fm[1], new THREE.CylinderGeometry(0.12, 0.12, 0.012, 24), faceMatrix(f, c, y0 + 2.15, 0.25));
      B.box(...fm, f, y0, c - 0.01, c + 0.01, 2.13, 2.15, 0.03, 0.25);
    } else {
      B.box(...K.porcelain, f, y0, a, e, 0, 0.55, 0.012, deep);
      B.box(...fm, f, y0, (a + e) / 2 - 0.08, (a + e) / 2 + 0.08, 0.62, 0.66, 0.012, 0.12);
    }
    if (b.niche) {
      const c = (a + e) / 2;
      B.box('niche', K.std(COL.niche, 0.5), f, y0, c - 0.3, c + 0.3, 1.15, 1.45, 0.012, 0.016);
      for (const [p, q, lo, hi] of [[c - 0.32, c - 0.3, 1.13, 1.47], [c + 0.3, c + 0.32, 1.13, 1.47], [c - 0.32, c + 0.32, 1.13, 1.15], [c - 0.32, c + 0.32, 1.45, 1.47]] as const)
        B.box(...fm, f, y0, p, q, lo, hi, 0.012, 0.03);
    }
  }
  if (fit.wc) {
    const f = faces[fit.wc.face], at = fit.wc.at;
    if (b.wc === 'wall') {
      B.box(...K.porcelain, f, y0, at - 0.18, at + 0.18, 0.28, 0.42, 0.012, 0.56);
      B.box(...fm, f, y0, at - 0.12, at + 0.12, 0.95, 1.1, 0.012, 0.022);
    } else {
      B.box(...K.porcelain, f, y0, at - 0.18, at + 0.18, 0, 0.42, 0.2, 0.66);
      B.box(...K.porcelain, f, y0, at - 0.2, at + 0.2, 0.42, 0.8, 0.012, 0.2);
      B.box(...fm, f, y0, at - 0.03, at + 0.03, 0.8, 0.81, 0.08, 0.12);
    }
  }
  if (fit.vanity) {
    const f = faces[fit.vanity.face], at = fit.vanity.at, h = fit.vanity.w / 2;
    if (b.vanity) {
      B.box('vanity', K.std(SHUTTER_COL.walnut, 0.5), f, y0, at - h, at + h, 0.3, 0.83, 0.012, 0.5);
      B.box(...K.stone(b.vanityTop ?? { kind: 'builtin', id: 'statuario', name: 'Statuario white marble' }), f, y0, at - h, at + h, 0.83, 0.85, 0.012, 0.52);
      B.put(K.porcelain[0], K.porcelain[1], new THREE.CylinderGeometry(0.2, 0.15, 0.13, 28), faceMatrix(f, at, y0 + 0.915, 0.29));
      B.box(...fm, f, y0, at - 0.015, at + 0.015, 0.85, 1.12, 0.06, 0.09);
      B.box(...fm, f, y0, at - 0.012, at + 0.012, 1.1, 1.12, 0.06, 0.2);
    }
    if (b.mirror) {
      B.box('mcab', K.std(COL.porcelain, 0.4), f, y0, at - h, at + h, 1.15, 1.85, 0.012, 0.13);
      B.box('mirror', K.std(COL.mirror, 0.02, 1), f, y0, at - h + 0.01, at + h - 0.01, 1.16, 1.84, 0.13, 0.135);
      B.box(...K.led, f, y0, at - h + 0.03, at + h - 0.03, 1.14, 1.15, 0.03, 0.11);
    }
  }
}

/** Modular kitchen: base and wall cabinets, tall unit, counter, backsplash, sink, hob with chimney, island. */
function kitchen(B: Bag, faces: RoomFace[], idx: number[], k: KitchenDesign, y0: number, counter: StoneRef, K: Kit) {
  const fit = fitKitchen(faces, idx, k.layout, k.tall);
  const shut: [string, Make] = [`shut:${k.shutter}`, K.std(SHUTTER_COL[k.shutter], k.shutter === 'walnut' || k.shutter === 'oak' ? 0.5 : 0.3)];
  const plinth: [string, Make] = ['plinth', K.std(COL.plinth, 0.6)];
  const groove: [string, Make] = ['groove', K.std(COL.plinth, 0.8)];
  const handle = K.metal(k.handle === 'knob' ? 'gold' : k.shutter === 'navy' || k.shutter === 'grey' ? 'gold' : 'black');
  const top = counter, ct = K.stone(top), D = KITCHEN.depth;
  /** Doors of `w` ≈ 0.45–0.6 m along [a, b] between lo and hi, depth `o`: grooves and handles. */
  const doors = (f: RoomFace, a: number, b: number, lo: number, hi: number, o: number, upper: boolean) => {
    const n = Math.max(1, Math.round((b - a) / 0.55)), w = (b - a) / n;
    for (let q = 1; q < n; q++) B.box(...groove, f, y0, a + q * w - 0.002, a + q * w + 0.002, lo, hi, o, o + 0.002);
    if (k.handle === 'profile') B.box(...handle, f, y0, a, b, upper ? lo : hi - 0.03, upper ? lo + 0.03 : hi, o, o + 0.012);
    else if (k.handle !== 'push') for (let q = 0; q < n; q++) {
      const c = a + q * w + (q % 2 ? 0.06 : w - 0.06), y = upper ? lo + 0.08 : hi - 0.08;
      if (k.handle === 'bar') B.box(...handle, f, y0, c - 0.006, c + 0.006, y - 0.08, y + 0.08, o, o + 0.025);
      else B.put(handle[0], handle[1], new THREE.SphereGeometry(0.016, 12, 8), faceMatrix(f, c, y0 + y, o + 0.015));
    }
  };
  for (const r of fit.base) {
    const f = faces[r.face];
    B.box(...plinth, f, y0, r.a, r.b, 0, 0.1, 0, D - 0.06);
    B.box(...shut, f, y0, r.a, r.b, 0.1, KITCHEN.top - 0.02, 0, D - 0.02);
    doors(f, r.a, r.b, 0.1, KITCHEN.top - 0.02, D - 0.02, false);
    B.box(...ct, f, y0, r.a, r.b, KITCHEN.top - 0.02, KITCHEN.top, 0, D + 0.02);
    const sp: [string, Make] = k.splash === 'counter' ? ct : k.splash === 'stone' && k.splashStone ? K.stone(k.splashStone) : ['subway', () => new THREE.MeshPhysicalMaterial({ map: metric(tileTexture('subway'), 1.2), roughness: 0.2, clearcoat: 0.6 })];
    for (const [a, b, lo, hi] of bandPieces(f, KITCHEN.top, KITCHEN.wallLo, r.a, r.b)) B.box(sp[0], sp[1], f, y0, a, b, lo, hi, 0, 0.015);
  }
  if (k.wallUnits) for (const r of fit.wall) {
    const f = faces[r.face];
    B.box(...shut, f, y0, r.a, r.b, KITCHEN.wallLo, KITCHEN.wallHi, 0, KITCHEN.wallDepth);
    doors(f, r.a, r.b, KITCHEN.wallLo, KITCHEN.wallHi, KITCHEN.wallDepth, true);
    B.box(...K.led, f, y0, r.a + 0.02, r.b - 0.02, KITCHEN.wallLo - 0.008, KITCHEN.wallLo, 0.02, 0.06);
  }
  if (fit.tall) {
    const f = faces[fit.tall.face];
    B.box(...plinth, f, y0, fit.tall.a, fit.tall.b, 0, 0.1, 0, D - 0.06);
    B.box(...shut, f, y0, fit.tall.a, fit.tall.b, 0.1, KITCHEN.tallH, 0, D);
    B.box(...groove, f, y0, fit.tall.a, fit.tall.b, 1.4, 1.404, D, D + 0.002);
    if (k.handle !== 'push') B.box(...handle, f, y0, fit.tall.b - 0.05, fit.tall.b - 0.035, 0.9, 1.5, D, D + 0.025);
  }
  if (fit.sink) {
    const f = faces[fit.sink.face], at = fit.sink.at;
    B.box('sink', K.std(COL.steel, 0.25, 1), f, y0, at - 0.38, at + 0.38, KITCHEN.top - 0.005, KITCHEN.top + 0.002, 0.08, 0.53);
    B.box(...handle, f, y0, at - 0.015, at + 0.015, KITCHEN.top, KITCHEN.top + 0.32, 0.03, 0.06);
    B.box(...handle, f, y0, at - 0.012, at + 0.012, KITCHEN.top + 0.3, KITCHEN.top + 0.32, 0.03, 0.22);
  }
  if (fit.hob) {
    const f = faces[fit.hob.face], at = fit.hob.at;
    B.box('hob', K.std(COL.hob, 0.05, 0.2), f, y0, at - 0.38, at + 0.38, KITCHEN.top, KITCHEN.top + 0.008, 0.06, 0.56);
    B.box('hood', K.std(COL.hob, 0.3, 0.4), f, y0, at - 0.45, at + 0.45, 1.65, 1.75, 0, 0.5);
    B.box('hood', K.std(COL.hob, 0.3, 0.4), f, y0, at - 0.16, at + 0.16, 1.75, FINISH_TOP, 0, 0.3);
  }
  if (fit.island) {
    const { x, z, w, d, alongX } = fit.island, sx = alongX ? w : d, sz = alongX ? d : w;
    const at = (h0: number, h1: number, ex: number) => new THREE.Matrix4().makeTranslation(x, y0 + (h0 + h1) / 2, z).multiply(new THREE.Matrix4().makeScale(sx + ex, h1 - h0, sz + ex));
    B.put(plinth[0], plinth[1], new THREE.BoxGeometry(1, 1, 1), at(0, 0.1, -0.1));
    B.put(shut[0], shut[1], new THREE.BoxGeometry(1, 1, 1), at(0.1, KITCHEN.top - 0.02, 0));
    const g = new THREE.BoxGeometry(sx + 0.05, 0.02, sz + 0.05);
    metresUV(g, sx + 0.05, 0.02, sz + 0.05);
    B.put(ct[0], ct[1], g, new THREE.Matrix4().makeTranslation(x, y0 + KITCHEN.top - 0.01, z));
  }
}

/** What a tap in 3D picked: a room's floor, ceiling or one of its walls. */
export type RoomPick = { roomId: string; part: 'floor' | 'ceiling' | RoomSide };

/**
 * Room Design in 3D for the storey you see: each wall's finish, dado and feature LEDs, floor borders, the
 * designed bathroom and modular kitchen. With `onPick` (the Room Design panel open), invisible targets over the
 * floors, walls and (walking) ceilings report what was tapped.
 */
export function RoomDesign3D({ st, design, textureOf, night, walk, onPick }: {
  st: Storey3D; design: HouseDesign; textureOf: TexOf; night: boolean; walk: boolean; onPick?: (p: RoomPick) => void;
}) {
  const bag = useMemo(() => (walk ? build(st, design, textureOf, night) : null), [st, design, textureOf, night, walk]);
  const meshes = useMemo(() => (bag ? [...bag.map.entries()].map(([k, b]) => ({ key: k, geo: mergeGeometries(b.geos, false), mat: b.make(), soft: k === 'glass' })) : []), [bag]);
  useEffect(() => () => {
    for (const m of meshes) {
      m.geo?.dispose();
      (m.mat as THREE.MeshStandardMaterial).map?.dispose();
      m.mat.dispose();
    }
  }, [meshes]);
  const targets = useMemo(() => {
    if (!onPick) return [];
    const y0 = st.y + SLAB_M, out: { key: string; pick: RoomPick; pos: [number, number, number]; rot: [number, number, number]; size: [number, number] }[] = [];
    for (const sl of st.slabs) {
      if (!sl.roomId || sl.outside || sl.type === 'open') continue;
      out.push({ key: `f${sl.roomId}`, pick: { roomId: sl.roomId, part: 'floor' }, pos: [sl.x, y0 + 0.012, sl.z], rot: [-Math.PI / 2, 0, 0], size: [sl.w - 0.1, sl.d - 0.1] });
      if (walk) out.push({ key: `c${sl.roomId}`, pick: { roomId: sl.roomId, part: 'ceiling' }, pos: [sl.x, y0 + WALL_H - 0.45, sl.z], rot: [Math.PI / 2, 0, 0], size: [sl.w - 0.1, sl.d - 0.1] });
    }
    const h = walk ? FINISH_TOP : 1.05;
    roomFaces(st).forEach((f, i) => {
      const p = facePoint(f, f.L / 2, 0.035);
      out.push({ key: `w${i}`, pick: { roomId: f.roomId, part: f.side }, pos: [p.x, y0 + h / 2, p.z], rot: [0, Math.atan2(f.nx, f.nz), 0], size: [f.L, h] });
    });
    return out;
  }, [st, walk, onPick]);
  return (
    <group>
      {meshes.map(m => m.geo && <mesh key={m.key} geometry={m.geo} material={m.mat} castShadow={!m.soft} receiveShadow={!m.soft} renderOrder={m.soft ? 1 : 0} />)}
      {targets.map(t => (
        <mesh key={t.key} position={t.pos} rotation={t.rot} onClick={(e: ThreeEvent<MouseEvent>) => { e.stopPropagation(); onPick?.(t.pick); }}>
          <planeGeometry args={t.size} />
          <meshBasicMaterial transparent opacity={0} depthWrite={false} side={THREE.DoubleSide} />
        </mesh>
      ))}
    </group>
  );
}
