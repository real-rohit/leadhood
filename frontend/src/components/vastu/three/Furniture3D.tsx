'use client';

import { Suspense, useEffect, useMemo, useState, type ReactNode } from 'react';
import * as THREE from 'three';
import { useThree, type ThreeEvent } from '@react-three/fiber';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { builtinTexture, storageTexture } from './stones';
import { FURNITURE, footprint, type CustomModel, type FurnitureItem, type FurnitureKind } from '../lib';
import { RealSetModel, hasRealSet, realKeep, realModelsAllowed } from './RealFurniture';

// ---------------------------------------------------------------------------------------------------------------
// Textures (made once, in code): wood grain and fabric weave are near-white so the material colour sets the hue.
// ---------------------------------------------------------------------------------------------------------------

/** Small repeatable random numbers, so every model looks the same on every visit. */
const seeded = (seed: number) => { let k = seed; return () => (k = (k * 16807) % 2147483647) / 2147483647; };

function canvas(n: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const cv = document.createElement('canvas');
  cv.width = cv.height = n;
  return [cv, cv.getContext('2d')!];
}

function repeating(cv: HTMLCanvasElement): THREE.Texture {
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

let grain: THREE.Texture | null = null;
/** Wood: long wavy growth lines and pores running along u (the long side of each board). */
function grainTexture(): THREE.Texture {
  if (grain) return grain;
  const n = 512, [cv, x] = canvas(n), rnd = seeded(11);
  x.fillStyle = new THREE.Color(1, 1, 1).getStyle(); x.fillRect(0, 0, n, n);
  for (let i = 0; i < 110; i++) {
    const y0 = rnd() * n, amp = 2 + rnd() * 7, cycles = 1 + Math.floor(rnd() * 3), ph = rnd() * 6, v = 0.5 + rnd() * 0.3;
    x.globalAlpha = 0.12 + rnd() * 0.28;
    x.strokeStyle = new THREE.Color(v, v * 0.94, v * 0.86).getStyle();
    x.lineWidth = 0.6 + rnd() * 2.4;
    for (const off of [-n, 0, n]) {
      x.beginPath();
      for (let u = 0; u <= n; u += 8) {
        const yy = y0 + off + Math.sin((u / n) * cycles * Math.PI * 2 + ph) * amp;
        if (u === 0) x.moveTo(u, yy); else x.lineTo(u, yy);
      }
      x.stroke();
    }
  }
  x.fillStyle = new THREE.Color(0.35, 0.3, 0.25).getStyle();
  for (let i = 0; i < 5000; i++) { x.globalAlpha = 0.06 + rnd() * 0.08; x.fillRect(rnd() * n, rnd() * n, 2 + rnd() * 9, 1); }
  x.globalAlpha = 1;
  grain = repeating(cv);
  return grain;
}

let weave: THREE.Texture | null = null;
/** Fabric: a fine basket weave with slub noise. */
function weaveTexture(): THREE.Texture {
  if (weave) return weave;
  const n = 128, [cv, x] = canvas(n), rnd = seeded(3);
  x.fillStyle = new THREE.Color(1, 1, 1).getStyle(); x.fillRect(0, 0, n, n);
  x.fillStyle = new THREE.Color(0, 0, 0).getStyle();
  for (let i = 0; i < n; i += 2) { x.globalAlpha = 0.08; x.fillRect(0, i, n, 1); x.fillRect(i, 0, 1, n); }
  for (let i = 0; i < 2500; i++) { x.globalAlpha = 0.05; x.fillRect(Math.floor(rnd() * n), Math.floor(rnd() * n), 1 + Math.floor(rnd() * 3), 1); }
  x.globalAlpha = 1;
  weave = repeating(cv);
  return weave;
}

let tiles: THREE.Texture | null = null;
/** Kitchen backsplash / WC wall: small glossy subway tiles with grout (4 x 8 tiles of 15 x 7.5 cm). */
function tileTexture(): THREE.Texture {
  if (tiles) return tiles;
  const n = 256, [cv, x] = canvas(n);
  x.fillStyle = new THREE.Color(0xd9d6cf).getStyle(); x.fillRect(0, 0, n, n);
  const tw = n / 4, th = n / 8;
  for (let r = 0; r < 8; r++) for (let c = -1; c < 5; c++) {
    const v = 0.93 + ((r * 7 + c * 3) % 5) * 0.012;
    x.fillStyle = new THREE.Color(v, v, v * 0.99).getStyle();
    x.fillRect(c * tw + (r % 2 ? tw / 2 : 0) + 2, r * th + 2, tw - 4, th - 4);
  }
  tiles = repeating(cv);
  return tiles;
}

// ---------------------------------------------------------------------------------------------------------------
// Materials (3D model colours, not app UI). `rep` = metres covered by one copy of the texture.
// ---------------------------------------------------------------------------------------------------------------

type MapName = 'grain' | 'weave' | 'tile' | 'statuario' | 'absolute-black';
interface Spec {
  c: number; r: number; m?: number; map?: MapName; rep?: number;
  /** Clear lacquer / glaze coat. */ cc?: number;
  /** Soft fabric sheen. */ sheen?: number;
  /** See-through (glass). */ op?: number;
  /** Glows (LED strip, lamp shade, diya flame). */ em?: number;
  double?: boolean; noShadow?: boolean; env?: number;
}

const MAT = {
  teak: { c: 0xa86a3c, r: 0.45, map: 'grain', rep: 0.8, cc: 0.4 },
  walnut: { c: 0x6a4630, r: 0.42, map: 'grain', rep: 0.8, cc: 0.45 },
  oak: { c: 0xd2ae80, r: 0.48, map: 'grain', rep: 0.8, cc: 0.3 },
  /** Painted / PU-lacquered shutters (kitchen, modular units). */
  lacquer: { c: 0xeeeae2, r: 0.3, cc: 0.7 },
  fabric: { c: 0x7c8494, r: 0.95, map: 'weave', rep: 0.09, sheen: 0.8 },
  fabricDark: { c: 0x36383d, r: 0.9, map: 'weave', rep: 0.07, sheen: 0.6 },
  linen: { c: 0xe9e3d6, r: 0.95, map: 'weave', rep: 0.08, sheen: 0.5 },
  cotton: { c: 0xfbfaf6, r: 0.9, map: 'weave', rep: 0.06, sheen: 0.35 },
  throw: { c: 0xb26f45, r: 0.92, map: 'weave', rep: 0.07, sheen: 0.7 },
  cloth: { c: 0xa3272a, r: 0.85, map: 'weave', rep: 0.06, sheen: 0.8 },
  rug: { c: 0xcdbfa6, r: 1, map: 'weave', rep: 0.04, sheen: 0.4 },
  rugEdge: { c: 0x5e4a3b, r: 1, map: 'weave', rep: 0.04, sheen: 0.4 },
  steel: { c: 0xc4c7cb, r: 0.3, m: 1 },
  chrome: { c: 0xf0f0f0, r: 0.06, m: 1 },
  brass: { c: 0xc8994a, r: 0.25, m: 1 },
  blackMetal: { c: 0x232427, r: 0.5, m: 0.7 },
  gunmetal: { c: 0x6a7077, r: 0.35, m: 0.75, cc: 0.4 },
  glass: { c: 0xdfeaec, r: 0.02, op: 0.16, cc: 1, noShadow: true, env: 2 },
  glassDark: { c: 0x272c31, r: 0.04, op: 0.6, cc: 1, noShadow: true, env: 2 },
  /** Silvered glass: part diffuse so it reads as a light mirror even where the sky map behind the camera is dark. */
  mirror: { c: 0xd3dadd, r: 0.05, m: 0.55, cc: 1, env: 1.6 },
  ceramic: { c: 0xfaf9f6, r: 0.1, cc: 1 },
  appliance: { c: 0xf1f1ef, r: 0.3, cc: 0.6 },
  screen: { c: 0x0a0c10, r: 0.08, cc: 1 },
  plastic: { c: 0x1c1d20, r: 0.6 },
  /** Kitchen / stove counter top: the kitchen's chosen stone replaces this black granite. */
  top: { c: 0xffffff, r: 0.12, map: 'absolute-black', rep: 1, cc: 0.8 },
  marble: { c: 0xffffff, r: 0.12, map: 'statuario', rep: 1.2, cc: 0.8 },
  planter: { c: 0xb4704e, r: 0.85 },
  soil: { c: 0x3a2a1d, r: 1 },
  leaf: { c: 0x3c7436, r: 0.5, cc: 0.3, double: true },
  stem: { c: 0x5d5131, r: 0.8 },
  shade: { c: 0xf2e8d5, r: 0.9, em: 0.25, double: true },
  flame: { c: 0xffa53d, r: 1, em: 2.5, noShadow: true },
  tile: { c: 0xffffff, r: 0.15, map: 'tile', rep: 0.6, cc: 0.6 },
  led: { c: 0xfff1d6, r: 1, em: 1.4, noShadow: true },
} satisfies Record<string, Spec>;
type MatKey = keyof typeof MAT;

function textureOf(name: MapName, rep: number): THREE.Texture {
  const base = name === 'grain' ? grainTexture() : name === 'weave' ? weaveTexture() : name === 'tile' ? tileTexture() : builtinTexture(name);
  const t = base.clone();
  t.repeat.set(1 / rep, 1 / rep);
  t.needsUpdate = true;
  return t;
}

function makeMaterial(s: Spec, color = s.c, map?: THREE.Texture | null): THREE.MeshPhysicalMaterial {
  const tex = map ?? (s.map ? textureOf(s.map, s.rep ?? 1) : null);
  return new THREE.MeshPhysicalMaterial({
    color: map ? 0xffffff : color, map: tex, roughness: s.r, metalness: s.m ?? 0,
    clearcoat: s.cc ?? 0, clearcoatRoughness: 0.12,
    sheen: s.sheen ?? 0, sheenRoughness: 0.6, sheenColor: new THREE.Color(color).lerp(new THREE.Color(1, 1, 1), 0.4),
    bumpMap: s.map === 'weave' ? tex : null, bumpScale: 0.6,
    transparent: s.op != null, opacity: s.op ?? 1, depthWrite: s.op == null,
    emissive: s.em ? color : 0x000000, emissiveIntensity: s.em ?? 0,
    envMapIntensity: s.env ?? 1, side: s.double ? THREE.DoubleSide : THREE.FrontSide,
  });
}

const materials = new Map<string, THREE.MeshPhysicalMaterial>();
/** Shared material of a kind of surface; `tint` = the object's own colour (e.g. read from a photo). */
function materialOf(key: MatKey, tint?: number): THREE.MeshPhysicalMaterial {
  const k = tint == null ? key : `${key}:${tint}`;
  let m = materials.get(k);
  if (!m) { m = makeMaterial(MAT[key], tint ?? MAT[key].c); materials.set(k, m); }
  return m;
}

// ---------------------------------------------------------------------------------------------------------------
// Geometry kit: parts are placed in the model frame, then merged into one mesh per material (few draw calls).
// ---------------------------------------------------------------------------------------------------------------

type V3 = [number, number, number];
const O: V3 = [0, 0, 0], ONE: V3 = [1, 1, 1];

const matrix = (p: V3, r: V3, s: V3) => new THREE.Matrix4().compose(
  new THREE.Vector3(...p), new THREE.Quaternion().setFromEuler(new THREE.Euler(r[0], r[1], r[2], 'YXZ')), new THREE.Vector3(...s));

/** Box-projected UVs in metres; on each face the part's longer side runs along u, so wood grain follows the board
 * (`follow` off: u stays horizontal, e.g. tile courses). */
function projectUV(g: THREE.BufferGeometry, follow = true) {
  g.computeBoundingBox();
  const size = g.boundingBox!.getSize(new THREE.Vector3()).toArray();
  const p = g.attributes.position.array, nr = g.attributes.normal.array, count = g.attributes.position.count;
  const uv = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) {
    const ax = Math.abs(nr[i * 3]), ay = Math.abs(nr[i * 3 + 1]), az = Math.abs(nr[i * 3 + 2]);
    const [a, b] = ax >= ay && ax >= az ? [2, 1] : ay >= az ? [0, 2] : [0, 1];
    const [u, v] = !follow || size[a] >= size[b] ? [a, b] : [b, a];
    uv[i * 2] = p[i * 3 + u]; uv[i * 2 + 1] = p[i * 3 + v];
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

interface Part { mat: MatKey; upper: boolean; geo: THREE.BufferGeometry }

class Kit {
  constructor(private out: Map<string, THREE.BufferGeometry[]> = new Map(), private base = new THREE.Matrix4(), private upper = false) {}

  /** A frame placed at `p`, turned by `yaw` (radians) about the vertical; `upper` = parts above the cut height. */
  at(p: V3, yaw = 0, upper = this.upper): Kit {
    return new Kit(this.out, this.base.clone().multiply(matrix(p, [0, yaw, 0], ONE)), upper);
  }

  add(mat: MatKey, g0: THREE.BufferGeometry, p: V3 = O, r: V3 = O, s: V3 = ONE) {
    const g = g0.index ? g0.toNonIndexed() : g0;
    for (const name of Object.keys(g.attributes)) if (name !== 'position' && name !== 'normal') g.deleteAttribute(name);
    if (!g.attributes.normal) g.computeVertexNormals();
    g.applyMatrix4(this.base.clone().multiply(matrix(p, r, s)));
    projectUV(g, mat !== 'tile');
    const key = `${mat}|${this.upper ? 1 : 0}`;
    const list = this.out.get(key) ?? [];
    list.push(g);
    this.out.set(key, list);
  }

  /** Box of size `s` centred at `p` with rounded edges of radius `rad` (light catches them, as on real furniture). */
  box(mat: MatKey, s: V3, p: V3, rad = 0.006, r: V3 = O) {
    const rr = Math.min(rad, Math.min(...s) / 2 - 0.0005);
    this.add(mat, rr > 0.0015 ? new RoundedBoxGeometry(s[0], s[1], s[2], rr > 0.025 ? 4 : 2, rr) : new THREE.BoxGeometry(...s), p, r);
  }

  cyl(mat: MatKey, rTop: number, rBot: number, h: number, p: V3, r: V3 = O, seg = 24, open = false) {
    this.add(mat, new THREE.CylinderGeometry(rTop, rBot, h, seg, 1, open), p, r);
  }

  /** Turned part from a profile of [radius, height] points, listed bottom to top along the outside. */
  lathe(mat: MatKey, pts: [number, number][], p: V3, seg = 32, r: V3 = O, s: V3 = ONE) {
    this.add(mat, new THREE.LatheGeometry(pts.map(([a, b]) => new THREE.Vector2(a, b)), seg), p, r, s);
  }

  /** Flat shape (x, y) extruded `depth` along z, centred on its depth. */
  ext(mat: MatKey, shape: THREE.Shape, depth: number, p: V3, r: V3 = O) {
    const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 20 });
    g.translate(0, 0, -depth / 2);
    this.add(mat, g, p, r);
  }

  parts(): Part[] {
    return [...this.out].map(([key, list]) => {
      const [mat, up] = key.split('|');
      const geo = mergeGeometries(list, false);
      geo.computeBoundingSphere();
      list.forEach(g => g.dispose());
      return { mat: mat as MatKey, upper: up === '1', geo };
    });
  }
}

const rect = (x0: number, y0: number, x1: number, y1: number, path: THREE.Path = new THREE.Shape()) => {
  path.moveTo(x0, y0); path.lineTo(x1, y0); path.lineTo(x1, y1); path.lineTo(x0, y1); path.lineTo(x0, y0);
  return path;
};

const corners = [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const;
const HALF = Math.PI / 2;

// Turned profiles used in several pieces.
const BOWL: [number, number][] = [[0, 0], [0.06, 0], [0.12, 0.05], [0.13, 0.06], [0.12, 0.06], [0.055, 0.012], [0, 0.012]];
const VASE: [number, number][] = [[0, 0], [0.05, 0], [0.07, 0.06], [0.065, 0.16], [0.035, 0.24], [0.03, 0.28], [0.036, 0.3], [0.026, 0.3], [0, 0.29]];
const BOTTLE: [number, number][] = [[0, 0], [0.03, 0], [0.03, 0.09], [0.012, 0.11], [0.012, 0.12], [0, 0.12]];

/** Dining chair, front at +z: wooden frame, upholstered seat and back. */
function diningChair(c: Kit, wood: MatKey, seat: MatKey) {
  for (const a of [-1, 1]) {
    c.box(wood, [0.035, 0.45, 0.035], [a * 0.19, 0.225, 0.18]);
    c.box(wood, [0.035, 0.92, 0.035], [a * 0.19, 0.46, -0.19]);
  }
  c.box(wood, [0.42, 0.05, 0.42], [0, 0.43, 0], 0.008);
  c.box(seat, [0.43, 0.065, 0.43], [0, 0.485, 0.01], 0.028);
  c.box(seat, [0.38, 0.3, 0.05], [0, 0.72, -0.18], 0.022, [-0.08, 0, 0]);
  c.box(wood, [0.38, 0.035, 0.03], [0, 0.9, -0.19]);
}

/** Office chair, front at +z: five-star base on castors, gas lift, padded seat and back, arms. */
function officeChair(c: Kit) {
  for (let i = 0; i < 5; i++) {
    const a = (i * 2 * Math.PI) / 5, sx = Math.sin(a), sz = Math.cos(a);
    c.box('blackMetal', [0.035, 0.03, 0.3], [sx * 0.15, 0.075, sz * 0.15], 0.01, [0, a, 0]);
    c.cyl('plastic', 0.025, 0.025, 0.022, [sx * 0.29, 0.028, sz * 0.29], [0, a, HALF], 16);
  }
  c.cyl('plastic', 0.035, 0.045, 0.07, [0, 0.1, 0]);
  c.cyl('chrome', 0.022, 0.022, 0.25, [0, 0.25, 0]);
  c.box('plastic', [0.28, 0.035, 0.28], [0, 0.38, 0], 0.01);
  c.box('fabricDark', [0.5, 0.08, 0.48], [0, 0.435, 0.01], 0.035);
  c.box('plastic', [0.06, 0.32, 0.03], [0, 0.56, -0.25], 0.012, [-0.25, 0, 0]);
  c.box('fabricDark', [0.46, 0.55, 0.06], [0, 0.86, -0.27], 0.04, [-0.1, 0, 0]);
  for (const s of [-1, 1]) {
    c.box('plastic', [0.035, 0.2, 0.035], [s * 0.27, 0.53, -0.03], 0.01);
    c.box('plastic', [0.07, 0.025, 0.26], [s * 0.27, 0.64, 0], 0.012);
  }
}

/** A potted plant: terracotta pot, soil, stems with curved leaves (seeded, the same every time). */
function pottedPlant(k: Kit) {
  k.lathe('planter', [[0, 0.001], [0.15, 0], [0.17, 0.015], [0.2, 0.38], [0.205, 0.4], [0.19, 0.4], [0.185, 0.37], [0, 0.37]], O, 40);
  k.cyl('soil', 0.186, 0.186, 0.006, [0, 0.372, 0], O, 32);
  const rnd = seeded(29), up = new THREE.Vector3(0, 1, 0);
  const leaf = (L: number, W: number) => {
    const s = new THREE.Shape();
    s.moveTo(0, 0); s.quadraticCurveTo(W, L * 0.35, 0, L); s.quadraticCurveTo(-W, L * 0.35, 0, 0);
    const g = new THREE.ShapeGeometry(s, 6), pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i) / L;
      pos.setZ(i, Math.abs(x) * 0.35 - y * y * L * 0.25); // folded at the midrib, tip curling down and out
    }
    g.computeVertexNormals();
    return g;
  };
  for (let s = 0; s < 7; s++) {
    const yaw = s * 0.9 + rnd(), tilt = 0.1 + rnd() * 0.35, len = 0.4 + rnd() * 0.3;
    const dir = up.clone().applyEuler(new THREE.Euler(tilt, yaw, 0, 'YXZ'));
    const base = new THREE.Vector3(Math.sin(yaw) * 0.04, 0.37, Math.cos(yaw) * 0.04);
    const mid = base.clone().addScaledVector(dir, len / 2);
    k.cyl('stem', 0.004, 0.007, len, mid.toArray() as V3, [tilt, yaw, 0], 6);
    const leaves = 9 + Math.floor(rnd() * 4);
    for (let i = 0; i < leaves; i++) {
      const t = 0.15 + (0.85 * i) / (leaves - 1), at = base.clone().addScaledVector(dir, len * t);
      const ly = yaw + i * 2.4 + rnd() * 0.5, L = 0.2 + rnd() * 0.1 - t * 0.05;
      // lower leaves droop outwards, top leaves rise
      k.add('leaf', leaf(L, 0.07 + rnd() * 0.03), at.toArray() as V3, [-(0.35 + t * 0.75 + rnd() * 0.25), ly, 0]);
    }
  }
}

/**
 * Detailed model of each object, in its own frame: width along x, depth along z with the FRONT at +z, standing on
 * y = 0 (wall items: y = 0 is their lift above the floor). Built once per kind and shared by every copy.
 */
function build(kind: FurnitureKind): Part[] {
  const d = FURNITURE[kind], w = d.w, dp = d.d, h = d.h, Z = dp / 2;
  const k = new Kit(), u = k.at(O, 0, true);
  switch (kind) {
    case 'bed': {
      k.box('plastic', [w - 0.14, 0.09, dp - 0.22], [0, 0.045, 0.02], 0.004); // recessed plinth: the bed floats
      k.box('walnut', [w, 0.24, dp - 0.06], [0, 0.21, 0.03], 0.02);
      k.box('cotton', [w - 0.06, 0.22, dp - 0.16], [0, 0.42, 0.06], 0.07);
      k.box('linen', [w + 0.03, 0.27, 1.45], [0, 0.42, Z - 0.72], 0.05); // duvet over the lower part, down the sides
      k.box('throw', [w + 0.05, 0.25, 0.42], [0, 0.44, Z - 0.3], 0.04); // bed runner at the foot
      k.box('walnut', [w + 0.12, 1.15, 0.07], [0, 0.575, -Z + 0.035], 0.012);
      const ch = 5, cw = (w + 0.02) / ch;
      for (let i = 0; i < ch; i++) k.box('fabric', [cw - 0.012, 0.66, 0.07], [-(w + 0.02) / 2 + cw * (i + 0.5), 0.77, -Z + 0.1], 0.03);
      for (const s of [-1, 1]) {
        k.box('cotton', [0.66, 0.15, 0.42], [s * 0.37, 0.63, -Z + 0.4], 0.07, [-0.35, 0, 0]);
        k.box('throw', [0.42, 0.36, 0.13], [s * 0.24, 0.72, -Z + 0.64], 0.06, [-0.3, 0, s * 0.06]);
        // bedside table with two drawers and a lamp
        const b = k.at([s * (w / 2 + 0.31), 0, -Z + 0.28]);
        b.box('walnut', [0.46, 0.4, 0.4], [0, 0.32, 0], 0.01);
        b.box('walnut', [0.48, 0.03, 0.42], [0, 0.535, 0]);
        for (const y of [0.42, 0.22]) {
          b.box('oak', [0.42, 0.17, 0.018], [0, y, 0.205], 0.004);
          b.box('brass', [0.14, 0.012, 0.016], [0, y + 0.05, 0.222], 0.004);
        }
        for (const [a, c] of corners) b.cyl('brass', 0.012, 0.009, 0.12, [a * 0.19, 0.06, c * 0.16], O, 12);
        b.lathe('ceramic', [[0, 0], [0.06, 0], [0.075, 0.04], [0.07, 0.13], [0.035, 0.2], [0.014, 0.22], [0, 0.22]], [0, 0.55, -0.04]);
        b.cyl('brass', 0.006, 0.006, 0.1, [0, 0.82, -0.04], O, 8);
        b.cyl('shade', 0.1, 0.14, 0.2, [0, 0.9, -0.04], O, 32, true);
      }
      break;
    }
    case 'wardrobe': {
      const n = Math.max(2, Math.round(w / 0.6)), dw = w / n, split = 1.62, mid = 0.08 + (h - 0.08) / 2;
      k.box('plastic', [w - 0.04, 0.08, dp - 0.08], [0, 0.04, -0.02], 0.004);
      k.box('oak', [w, h - 0.08, dp - 0.03], [0, mid, -0.015]);
      k.box('plastic', [w - 0.03, h - 0.1, 0.004], [0, mid, Z - 0.028]); // dark shadow in the shutter gaps
      for (let i = 0; i < n; i++) {
        const x = -w / 2 + dw * (i + 0.5), hx = x + (i % 2 === 0 ? dw / 2 - 0.05 : -dw / 2 + 0.05);
        k.box('oak', [dw - 0.006, split - 0.09, 0.02], [x, 0.09 + (split - 0.09) / 2, Z - 0.018], 0.004);
        k.box('steel', [0.014, 0.42, 0.022], [hx, 1.05, Z + 0.006], 0.005);
        k.box('oak', [dw - 0.006, h - split - 0.012, 0.02], [x, split + (h - split) / 2 - 0.002, Z - 0.018], 0.004); // loft
        k.box('steel', [0.16, 0.012, 0.02], [x, split + 0.05, Z + 0.004], 0.004);
      }
      if (n >= 3) k.box('mirror', [dw - 0.14, 1.25, 0.004], [-w / 2 + dw * (Math.floor(n / 2) + 0.5), 0.9, Z - 0.006]);
      break;
    }
    case 'safe': {
      const mid = 0.04 + (h - 0.04) / 2;
      k.box('plastic', [w - 0.06, 0.04, dp - 0.06], [0, 0.02, 0], 0.004);
      k.box('gunmetal', [w, h - 0.04, dp - 0.02], [0, mid, -0.01], 0.02);
      k.box('plastic', [w - 0.05, h - 0.09, 0.004], [0, mid, Z - 0.018]);
      k.box('gunmetal', [w - 0.06, h - 0.1, 0.035], [0, mid, Z - 0.0005], 0.008);
      k.cyl('chrome', 0.055, 0.055, 0.025, [0.1, 0.85, Z + 0.03], [HALF, 0, 0], 40);
      k.cyl('plastic', 0.035, 0.035, 0.03, [0.1, 0.85, Z + 0.033], [HALF, 0, 0], 32);
      k.cyl('chrome', 0.03, 0.03, 0.04, [0.1, 0.55, Z + 0.037], [HALF, 0, 0], 24);
      for (let i = 0; i < 3; i++) {
        const a = (i * 2 * Math.PI) / 3;
        k.box('chrome', [0.016, 0.16, 0.016], [0.1 - Math.sin(a) * 0.08, 0.55 + Math.cos(a) * 0.08, Z + 0.05], 0.006, [0, 0, a]);
        k.cyl('chrome', 0.014, 0.014, 0.04, [0.1 - Math.sin(a) * 0.16, 0.55 + Math.cos(a) * 0.16, Z + 0.06], [HALF, 0, 0], 12);
      }
      for (const y of [0.3, 0.95]) k.cyl('chrome', 0.012, 0.012, 0.09, [-w / 2 + 0.035, y, Z + 0.02], O, 12);
      k.box('brass', [0.14, 0.035, 0.004], [-0.1, 1.0, Z + 0.019], 0.0015);
      break;
    }
    case 'mirror': {
      // Dressing unit: framed mirror on the wall, floating drawer unit with a marble top below it, a pouf.
      k.box('oak', [w + 0.08, h + 0.08, 0.03], [0, h / 2, -0.005], 0.01);
      k.box('mirror', [w - 0.02, h - 0.02, 0.006], [0, h / 2, 0.013], 0.002);
      const f = k.at([0, -(d.lift ?? 0), 0]), tw = w + 0.3;
      f.box('oak', [tw, 0.3, 0.42], [0, 0.6, 0.19], 0.008);
      f.box('marble', [tw + 0.02, 0.025, 0.44], [0, 0.7625, 0.19], 0.004);
      for (const s of [-1, 1]) {
        f.box('walnut', [tw / 2 - 0.012, 0.26, 0.018], [(s * tw) / 4, 0.6, 0.409], 0.004);
        f.box('brass', [0.16, 0.012, 0.016], [(s * tw) / 4, 0.69, 0.425], 0.004);
      }
      f.lathe('fabric', [[0, 0], [0.17, 0], [0.2, 0.03], [0.205, 0.2], [0.2, 0.37], [0.17, 0.4], [0, 0.4]], [0, 0, 0.68], 36);
      f.box('brass', [0.3, 0.01, 0.18], [-0.22, 0.78, 0.17], 0.004);
      f.lathe('glass', BOTTLE, [-0.3, 0.785, 0.17], 24);
      f.cyl('brass', 0.014, 0.014, 0.03, [-0.3, 0.92, 0.17], O, 16);
      f.lathe('glassDark', BOTTLE, [-0.18, 0.785, 0.15], 24, O, [0.8, 0.8, 0.8]);
      break;
    }
    case 'sofa': {
      const arm = 0.18, sw = (w - 2 * arm) / 3;
      for (const [a, c] of corners) k.cyl('walnut', 0.022, 0.015, 0.1, [a * (w / 2 - 0.08), 0.05, c * (Z - 0.08)], O, 12);
      k.box('fabric', [w, 0.2, dp - 0.02], [0, 0.2, 0], 0.03);
      for (const s of [-1, 1]) k.box('fabric', [arm, 0.52, dp], [s * (w / 2 - arm / 2), 0.36, 0], 0.07);
      k.box('fabric', [w - 0.02, 0.56, 0.2], [0, 0.57, -Z + 0.1], 0.07);
      for (let i = 0; i < 3; i++) {
        const x = -w / 2 + arm + sw * (i + 0.5);
        k.box('fabric', [sw - 0.01, 0.16, dp - 0.22], [x, 0.38, 0.1], 0.06);
        k.box('fabric', [sw - 0.02, 0.42, 0.16], [x, 0.66, -Z + 0.28], 0.07, [-0.12, 0, 0]);
      }
      for (const s of [-1, 1]) k.box('throw', [0.42, 0.42, 0.13], [s * (w / 2 - arm - 0.3), 0.66, -0.06], 0.06, [-0.22, 0, s * 0.08]);
      // rug with a border, and a marble coffee table on a black metal frame
      const rw = 2.6, rd = 1.8, rz = Z + 0.55;
      k.box('rug', [rw, 0.012, rd], [0, 0.006, rz], 0.003);
      for (const s of [-1, 1]) {
        k.box('rugEdge', [rw - 0.17, 0.013, 0.05], [0, 0.0065, rz + s * (rd / 2 - 0.11)], 0);
        k.box('rugEdge', [0.05, 0.013, rd - 0.17], [s * (rw / 2 - 0.11), 0.0065, rz], 0);
      }
      const t = k.at([0, 0, Z + 0.62]);
      t.box('marble', [1.1, 0.03, 0.6], [0, 0.415, 0], 0.008);
      for (const [a, c] of corners) t.box('blackMetal', [0.025, 0.4, 0.025], [a * 0.52, 0.2, c * 0.27], 0.004);
      t.box('walnut', [1.04, 0.02, 0.54], [0, 0.12, 0], 0.004);
      t.lathe('ceramic', BOWL, [0.25, 0.43, 0]);
      t.box('throw', [0.24, 0.03, 0.17], [-0.25, 0.445, 0.02], 0.004);
      t.box('linen', [0.22, 0.025, 0.16], [-0.25, 0.4725, 0.02], 0.004, [0, 0.2, 0]);
      break;
    }
    case 'tv': {
      // TV on a fluted wooden wall panel, floating console with a marble top below.
      const f = k.at([0, -(d.lift ?? 0), 0]), pw = 2.2, ph = 2.4;
      f.box('walnut', [pw, ph, 0.018], [0, ph / 2, -0.026], 0);
      for (let x = -pw / 2 + 0.0225; x < pw / 2; x += 0.045) f.box('walnut', [0.028, ph, 0.012], [x, ph / 2, -0.011], 0);
      k.box('plastic', [w, h, 0.028], [0, h / 2, 0.016], 0.006);
      k.box('screen', [w - 0.014, h - 0.014, 0.003], [0, h / 2, 0.0305], 0.001);
      const cw = 1.9;
      f.box('walnut', [cw, 0.3, 0.4], [0, 0.4, 0.195], 0.008);
      for (let i = 0; i < 3; i++) {
        const x = -cw / 2 + (cw / 3) * (i + 0.5);
        f.box('oak', [cw / 3 - 0.008, 0.28, 0.018], [x, 0.4, 0.404], 0.004);
        f.box('brass', [0.2, 0.01, 0.012], [x, 0.29, 0.418], 0.003);
      }
      f.box('marble', [cw + 0.02, 0.025, 0.42], [0, 0.5625, 0.195], 0.004);
      f.box('plastic', [0.9, 0.065, 0.09], [0, 0.6075, 0.15], 0.015);
      f.lathe('ceramic', VASE, [0.7, 0.575, 0.2]);
      f.lathe('brass', BOWL, [-0.7, 0.575, 0.2], 32, O, [0.7, 1.4, 0.7]);
      break;
    }
    case 'dining': {
      k.box('marble', [w, 0.03, dp], [0, h - 0.015, 0], 0.01);
      k.box('walnut', [w - 0.24, 0.08, dp - 0.22], [0, h - 0.07, 0]);
      for (const [a, c] of corners) k.cyl('walnut', 0.04, 0.025, h - 0.03, [a * (w / 2 - 0.14), (h - 0.03) / 2, c * (dp / 2 - 0.13)], [0, Math.PI / 4, 0], 4);
      for (const x of [-0.55, 0, 0.55]) for (const side of [-1, 1]) diningChair(k.at([x, 0, side * (Z + 0.2)], side < 0 ? 0 : Math.PI), 'walnut', 'fabric');
      k.lathe('ceramic', BOWL, [0, h, 0], 40, O, [1.4, 1.2, 1.4]);
      break;
    }
    case 'plant': pottedPlant(k); break;
    case 'counter': {
      // Base cabinets (drawers + shutters), stone top with an undermount steel sink, tap, tiled backsplash,
      // wall cabinets with an LED strip under them.
      const n = Math.max(2, Math.round(w / 0.6)), dw = w / n, sw = 0.56, sd = 0.42, sz = 0.03, top = h - 0.04;
      k.box('plastic', [w, 0.1, dp - 0.08], [0, 0.05, -0.04], 0.004);
      for (const [a, b, t] of [[-w / 2, -sw / 2 - 0.02, top], [-sw / 2 - 0.02, sw / 2 + 0.02, 0.6], [sw / 2 + 0.02, w / 2, top]]) {
        k.box('lacquer', [b - a, t - 0.1, dp - 0.04], [(a + b) / 2, 0.1 + (t - 0.1) / 2, -0.02], 0.004);
      }
      k.box('plastic', [w - 0.01, 0.74, 0.004], [0, 0.48, Z - 0.038]);
      for (let i = 0; i < n; i++) {
        const x = -w / 2 + dw * (i + 0.5);
        if (i === 0) {
          for (let j = 0; j < 3; j++) {
            const y = 0.11 + 0.123 + j * 0.246;
            k.box('lacquer', [dw - 0.006, 0.24, 0.018], [x, y, Z - 0.031], 0.004);
            k.box('steel', [dw * 0.5, 0.012, 0.016], [x, y + 0.09, Z - 0.014], 0.004);
          }
        } else {
          k.box('lacquer', [dw - 0.006, 0.735, 0.018], [x, 0.4775, Z - 0.031], 0.004);
          k.box('steel', [dw * 0.55, 0.012, 0.016], [x, 0.8, Z - 0.014], 0.004);
        }
      }
      const slab = rect(-w / 2 - 0.01, -(Z + 0.02), w / 2 + 0.01, Z - 0.01) as THREE.Shape; // shape y = -z
      slab.holes.push(rect(-sw / 2, -(sz + sd / 2), sw / 2, -(sz - sd / 2), new THREE.Path()));
      k.ext('top', slab, 0.04, [0, h - 0.02, 0], [-HALF, 0, 0]);
      k.box('steel', [sw + 0.008, 0.004, sd + 0.008], [0, top - 0.2, sz], 0);
      for (const s of [-1, 1]) {
        k.box('steel', [sw + 0.008, 0.2, 0.004], [0, top - 0.1, sz + s * (sd / 2 + 0.002)], 0);
        k.box('steel', [0.004, 0.2, sd + 0.008], [s * (sw / 2 + 0.002), top - 0.1, sz], 0);
      }
      k.cyl('chrome', 0.035, 0.035, 0.004, [0, top - 0.196, sz], O, 24);
      k.cyl('chrome', 0.022, 0.026, 0.05, [0, h + 0.025, -Z + 0.07], O, 24);
      k.cyl('chrome', 0.012, 0.012, 0.3, [0, h + 0.2, -Z + 0.07], O, 16);
      k.add('chrome', new THREE.TorusGeometry(0.09, 0.012, 10, 24, Math.PI), [0, h + 0.35, -Z + 0.16], [0, HALF, 0]);
      k.cyl('chrome', 0.014, 0.012, 0.04, [0, h + 0.33, -Z + 0.25], O, 16);
      k.box('chrome', [0.012, 0.012, 0.07], [0.03, h + 0.08, -Z + 0.09], 0.005, [0, 0.6, 0]);
      u.box('tile', [w, 0.6, 0.012], [0, h + 0.3, -Z + 0.006], 0);
      u.box('oak', [w, 0.7, 0.33], [0, h + 0.95, -Z + 0.165], 0.004);
      u.box('plastic', [w - 0.01, 0.68, 0.004], [0, h + 0.95, -Z + 0.332]);
      for (let i = 0; i < n; i++) {
        const x = -w / 2 + dw * (i + 0.5);
        u.box('oak', [dw - 0.006, 0.69, 0.018], [x, h + 0.95, -Z + 0.339], 0.004);
        u.box('steel', [dw * 0.4, 0.01, 0.014], [x, h + 0.62, -Z + 0.355], 0.003);
      }
      u.box('led', [w - 0.04, 0.006, 0.015], [0, h + 0.597, -Z + 0.28], 0);
      break;
    }
    case 'stove': {
      // Built-in oven under a gas hob (cast-iron pan supports, brass burners), black glass chimney above.
      k.box('plastic', [w, 0.1, dp - 0.08], [0, 0.05, -0.04], 0.004);
      k.box('lacquer', [w, 0.76, dp - 0.04], [0, 0.48, -0.02], 0.004);
      k.box('plastic', [w - 0.01, 0.74, 0.004], [0, 0.48, Z - 0.036]);
      k.box('lacquer', [w - 0.006, 0.17, 0.02], [0, 0.195, Z - 0.026], 0.004);
      k.box('steel', [w - 0.006, 0.56, 0.022], [0, 0.57, Z - 0.025], 0.004);
      k.box('screen', [w - 0.12, 0.3, 0.004], [0, 0.53, Z - 0.012], 0.004);
      k.box('chrome', [w - 0.16, 0.02, 0.02], [0, 0.74, Z + 0.025], 0.008);
      for (const s of [-1, 1]) k.box('chrome', [0.015, 0.015, 0.03], [s * (w / 2 - 0.12), 0.74, Z + 0.003], 0.005);
      for (const x of [-0.2, 0, 0.2]) k.cyl('chrome', 0.017, 0.017, 0.02, [x, 0.81, Z - 0.004], [HALF, 0, 0], 20);
      k.box('top', [w + 0.006, 0.042, dp + 0.034], [0, 0.881, 0.005], 0.002);
      k.box('screen', [0.72, 0.008, 0.5], [0, 0.906, -0.01], 0.003);
      for (const [a, c] of corners) {
        const x = a * 0.17, z = c * 0.11 - 0.02;
        k.cyl('blackMetal', 0.065, 0.065, 0.008, [x, 0.913, z], O, 32);
        k.cyl('brass', 0.045, 0.045, 0.02, [x, 0.92, z], O, 32);
        for (const r of [0, HALF]) k.box('blackMetal', [0.22, 0.014, 0.014], [x, 0.94, z], 0.004, [0, r + Math.PI / 4, 0]);
      }
      for (const x of [-0.27, -0.09, 0.09, 0.27]) k.cyl('plastic', 0.018, 0.02, 0.02, [x, 0.92, 0.215], O, 20);
      u.box('plastic', [w, 0.72, 0.38], [0, 1.85, -Z + 0.19], 0.008);
      u.box('screen', [w - 0.01, 0.34, 0.012], [0, 1.63, -Z + 0.34], 0.004, [-0.45, 0, 0]);
      u.box('led', [0.08, 0.006, 0.004], [0.22, 2.05, -Z + 0.382], 0);
      break;
    }
    case 'fridge': {
      k.box('plastic', [w - 0.04, 0.04, dp - 0.1], [0, 0.02, -0.04], 0.004);
      k.box('steel', [w, h - 0.04, dp - 0.06], [0, 0.04 + (h - 0.04) / 2, -0.03], 0.012);
      k.box('plastic', [w - 0.01, h - 0.06, 0.004], [0, 0.04 + (h - 0.04) / 2, Z - 0.058]);
      k.box('steel', [w - 0.008, 0.58, 0.05], [0, 0.335, Z - 0.033], 0.01); // freezer drawer
      k.box('steel', [w - 0.008, 1.14, 0.05], [0, 1.205, Z - 0.033], 0.01); // fridge door
      k.box('chrome', [0.022, 0.55, 0.03], [w / 2 - 0.06, 1.2, Z + 0.025], 0.008);
      for (const y of [0.95, 1.45]) k.box('chrome', [0.018, 0.018, 0.035], [w / 2 - 0.06, y, Z + 0.004], 0.005);
      k.box('chrome', [0.42, 0.022, 0.03], [0, 0.56, Z + 0.025], 0.008);
      for (const s of [-1, 1]) k.box('chrome', [0.018, 0.018, 0.035], [s * 0.19, 0.56, Z + 0.004], 0.005);
      k.box('screen', [0.09, 0.13, 0.004], [-w / 2 + 0.12, 1.42, Z - 0.006], 0.0015);
      break;
    }
    case 'mandir': {
      // Teak temple: carved base cabinet, ledge with red cloth, arched front on turned pillars, dome with kalash.
      k.box('plastic', [w - 0.06, 0.06, dp - 0.06], [0, 0.03, 0], 0.004);
      k.box('teak', [w, 0.7, dp], [0, 0.41, 0], 0.008);
      for (const s of [-1, 1]) {
        k.box('teak', [w / 2 - 0.035, 0.44, 0.02], [(s * w) / 4, 0.31, Z + 0.01], 0.006);
        k.box('teak', [w / 2 - 0.12, 0.34, 0.012], [(s * w) / 4, 0.31, Z + 0.026], 0.01);
        k.cyl('brass', 0.012, 0.012, 0.03, [s * 0.05, 0.36, Z + 0.035], [HALF, 0, 0], 16);
        k.box('teak', [w / 2 - 0.035, 0.13, 0.02], [(s * w) / 4, 0.64, Z + 0.01], 0.005);
        k.box('brass', [0.1, 0.012, 0.014], [(s * w) / 4, 0.64, Z + 0.025], 0.004);
      }
      k.box('teak', [w + 0.04, 0.04, dp + 0.04], [0, 0.78, 0], 0.008);
      k.box('cloth', [w - 0.16, 0.012, dp - 0.14], [0, 0.806, 0], 0.003);
      k.box('walnut', [w - 0.04, 0.58, 0.02], [0, 1.09, -Z + 0.02], 0.004);
      const aw = w - 0.02, hw = (w - 0.24) / 2, arch = rect(-aw / 2, 0, aw / 2, 0.58) as THREE.Shape;
      const hole = new THREE.Path();
      hole.moveTo(-hw, 0.02); hole.lineTo(-hw, 0.32); hole.absellipse(0, 0.32, hw, 0.18, Math.PI, 0, true, 0); hole.lineTo(hw, 0.02); hole.lineTo(-hw, 0.02);
      arch.holes.push(hole);
      k.ext('teak', arch, 0.04, [0, 0.8, Z - 0.03]);
      const pillar: [number, number][] = [[0, 0], [0.035, 0], [0.035, 0.04], [0.025, 0.05], [0.022, 0.1], [0.03, 0.13], [0.022, 0.16], [0.02, 0.42], [0.03, 0.46], [0.022, 0.5], [0.035, 0.53], [0.035, 0.58], [0, 0.58]];
      for (const s of [-1, 1]) k.lathe('teak', pillar, [s * (w / 2 - 0.05), 0.8, Z], 20);
      k.box('teak', [w + 0.06, 0.05, dp + 0.05], [0, 1.405, 0], 0.008);
      k.box('brass', [w + 0.07, 0.014, 0.006], [0, 1.405, (dp + 0.05) / 2 + 0.003], 0.002);
      k.lathe('teak', [[0, 0], [0.2, 0], [0.2, 0.015], [0.16, 0.03], [0.15, 0.05], [0.11, 0.07], [0.1, 0.09], [0.06, 0.11], [0.05, 0.125], [0, 0.135]], [0, 1.43, -0.02], 8);
      k.lathe('brass', [[0, 0], [0.025, 0], [0.034, 0.015], [0.024, 0.03], [0.01, 0.034], [0.013, 0.04], [0, 0.04]], [0, 1.56, -0.02], 20);
      k.box('brass', [0.26, 0.32, 0.015], [0, 1.0, -Z + 0.04], 0.004); // framed picture of the deity
      k.box('cloth', [0.22, 0.28, 0.004], [0, 1.0, -Z + 0.049], 0.001);
      k.lathe('brass', [[0, 0], [0.055, 0], [0.055, 0.015], [0.04, 0.02], [0.05, 0.06], [0.045, 0.09], [0.025, 0.11], [0.03, 0.13], [0.032, 0.15], [0.02, 0.17], [0, 0.175]], [0, 0.812, -0.04], 24);
      k.lathe('brass', [[0, 0], [0.035, 0], [0.045, 0.02], [0.04, 0.025], [0.02, 0.012], [0, 0.012]], [0.16, 0.812, 0.08], 24);
      k.lathe('flame', [[0, 0], [0.008, 0.006], [0.006, 0.02], [0, 0.032]], [0.16, 0.826, 0.08], 12);
      for (const s of [-1, 1]) {
        k.cyl('brass', 0.002, 0.002, 0.12, [s * 0.3, 1.32, Z - 0.08], O, 6);
        k.lathe('brass', [[0.03, 0], [0.028, 0.01], [0.02, 0.04], [0.006, 0.05], [0, 0.052]], [s * 0.3, 1.21, Z - 0.08], 20);
      }
      break;
    }
    case 'desk': {
      k.box('oak', [w, 0.03, dp], [0, h - 0.015, 0]);
      for (const [a, c] of corners) k.box('blackMetal', [0.035, h - 0.03, 0.035], [a * (w / 2 - 0.05), (h - 0.03) / 2, c * (Z - 0.05)], 0.004);
      for (const a of [-1, 1]) for (const y of [0.08, h - 0.05]) k.box('blackMetal', [0.03, 0.03, dp - 0.1], [a * (w / 2 - 0.05), y, 0], 0.004);
      k.box('blackMetal', [w - 0.13, 0.025, 0.03], [0, h - 0.05, -(Z - 0.05)], 0.004);
      k.box('walnut', [0.42, 0.14, dp - 0.1], [w / 2 - 0.3, h - 0.1, 0], 0.005);
      k.box('oak', [0.4, 0.12, 0.016], [w / 2 - 0.3, h - 0.1, Z - 0.042], 0.004);
      k.box('brass', [0.14, 0.01, 0.014], [w / 2 - 0.3, h - 0.08, Z - 0.028], 0.003);
      // laptop, books, lamp
      const lp = k.at([-0.15, h, 0.02]), tilt = -0.25, nz = Math.cos(tilt), ny = -Math.sin(tilt);
      lp.box('steel', [0.32, 0.014, 0.22], [0, 0.007, 0], 0.006);
      lp.box('plastic', [0.27, 0.002, 0.1], [0, 0.0145, 0.02], 0);
      lp.box('steel', [0.32, 0.215, 0.008], [0, 0.11, -0.135], 0.004, [tilt, 0, 0]);
      lp.box('screen', [0.3, 0.19, 0.002], [0, 0.11 + ny * 0.005, -0.135 + nz * 0.005], 0, [tilt, 0, 0]);
      k.box('throw', [0.22, 0.04, 0.16], [0.38, h + 0.02, -0.12], 0.004);
      k.box('cloth', [0.2, 0.035, 0.15], [0.38, h + 0.0575, -0.12], 0.004, [0, 0.15, 0]);
      k.cyl('blackMetal', 0.07, 0.07, 0.015, [0.42, h + 0.0075, -0.2], O, 32);
      k.cyl('blackMetal', 0.008, 0.008, 0.4, [0.42, h + 0.2, -0.16], [0.2, 0, 0], 8);
      k.cyl('blackMetal', 0.03, 0.07, 0.1, [0.42, h + 0.38, -0.08], [-0.6, 0, 0], 24, true);
      k.cyl('led', 0.06, 0.06, 0.004, [0.42, h + 0.355, -0.045], [-0.6, 0, 0], 24);
      officeChair(k.at([0.05, 0, Z + 0.32], Math.PI));
      break;
    }
    case 'washer': {
      k.box('appliance', [w, h - 0.02, dp - 0.01], [0, 0.02 + (h - 0.02) / 2, -0.005], 0.02);
      for (const [a, c] of corners) k.cyl('plastic', 0.02, 0.02, 0.02, [a * (w / 2 - 0.05), 0.01, c * (Z - 0.05)], O, 12);
      k.box('plastic', [w - 0.02, 0.003, 0.004], [0, h - 0.145, Z - 0.009]);
      k.box('appliance', [0.2, 0.08, 0.01], [-w / 2 + 0.13, h - 0.075, Z - 0.006], 0.006);
      k.box('screen', [0.14, 0.05, 0.004], [0.04, h - 0.075, Z - 0.009], 0.0015);
      k.cyl('chrome', 0.03, 0.03, 0.025, [w / 2 - 0.09, h - 0.075, Z], [HALF, 0, 0], 32);
      k.cyl('plastic', 0.2, 0.2, 0.004, [0, 0.42, Z - 0.008], [HALF, 0, 0], 48);
      k.cyl('steel', 0.15, 0.15, 0.004, [0, 0.42, Z - 0.005], [HALF, 0, 0], 48);
      k.add('chrome', new THREE.TorusGeometry(0.19, 0.025, 16, 56), [0, 0.42, Z + 0.015]);
      k.lathe('glassDark', [[0.18, 0], [0.16, 0.03], [0.1, 0.05], [0, 0.06]], [0, 0.42, Z + 0.015], 48, [HALF, 0, 0]);
      k.box('chrome', [0.03, 0.08, 0.02], [0.2, 0.42, Z + 0.03], 0.008);
      break;
    }
    case 'shoerack': {
      k.box('plastic', [w - 0.04, 0.08, dp - 0.05], [0, 0.04, -0.01], 0.004);
      k.box('oak', [w, h - 0.1, dp - 0.02], [0, 0.08 + (h - 0.1) / 2, -0.01]);
      k.box('plastic', [w - 0.02, h - 0.12, 0.004], [0, 0.08 + (h - 0.1) / 2, Z - 0.018]);
      const fh = (h - 0.1) / 2 - 0.006;
      for (let j = 0; j < 2; j++) {
        const y = 0.083 + fh / 2 + j * (fh + 0.006);
        k.box('oak', [w - 0.008, fh, 0.018], [0, y, Z - 0.009], 0.004);
        k.box('brass', [0.3, 0.012, 0.016], [0, y + fh / 2 - 0.04, Z + 0.008], 0.004);
      }
      k.box('walnut', [w + 0.02, 0.025, dp + 0.01], [0, h - 0.0125, 0], 0.006);
      k.lathe('ceramic', VASE, [0.3, h, 0], 32, O, [0.8, 0.8, 0.8]);
      k.box('brass', [0.18, 0.012, 0.12], [-0.25, h + 0.006, 0], 0.004);
      break;
    }
    case 'wc': {
      // Wall-hung WC: tiled concealed-cistern ledge with a flush plate, elongated bowl and closed lid.
      k.box('tile', [0.55, 1.05, 0.14], [0, 0.525, -Z + 0.07], 0.006);
      k.box('marble', [0.57, 0.02, 0.16], [0, 1.06, -Z + 0.08], 0.004);
      k.box('chrome', [0.23, 0.15, 0.01], [0, 0.9, -Z + 0.145], 0.004);
      for (const s of [-1, 1]) k.box('chrome', [0.1, 0.12, 0.006], [s * 0.053, 0.9, -Z + 0.152], 0.01);
      const zc = -Z + 0.14 + 0.195 * 1.32, oval: V3 = [0.92, 1, 1.32];
      k.lathe('ceramic', [[0, 0.26], [0.1, 0.265], [0.16, 0.29], [0.19, 0.34], [0.195, 0.4], [0.17, 0.4], [0.16, 0.36], [0.07, 0.32], [0, 0.31]], [0, 0, zc], 40, O, oval);
      k.box('ceramic', [0.3, 0.13, 0.14], [0, 0.335, -Z + 0.2], 0.04);
      k.lathe('ceramic', [[0.196, 0], [0.19, 0.008], [0.12, 0.02], [0, 0.024]], [0, 0.4, zc], 40, O, oval);
      for (const s of [-1, 1]) k.cyl('chrome', 0.012, 0.012, 0.03, [s * 0.07, 0.41, -Z + 0.16], [0, 0, HALF], 12);
      break;
    }
    case 'basin': {
      // Floating vanity with drawers, marble top, ceramic vessel basin, tall mixer, back-lit mirror.
      k.box('walnut', [w, 0.42, dp - 0.02], [0, 0.61, -0.01], 0.006);
      k.box('plastic', [w - 0.02, 0.4, 0.004], [0, 0.61, Z - 0.018]);
      for (const y of [0.5045, 0.7155]) {
        k.box('walnut', [w - 0.008, 0.205, 0.018], [0, y, Z - 0.009], 0.004);
        k.box('brass', [0.24, 0.01, 0.014], [0, y + 0.08, Z + 0.007], 0.003);
      }
      k.box('marble', [w + 0.04, 0.03, dp + 0.01], [0, 0.835, 0], 0.004);
      k.lathe('ceramic', [[0, 0], [0.1, 0], [0.17, 0.04], [0.19, 0.13], [0.19, 0.14], [0.18, 0.14], [0.168, 0.05], [0.09, 0.016], [0, 0.016]], [0, 0.85, 0.03], 48);
      k.cyl('chrome', 0.016, 0.018, 0.28, [0, 0.99, -Z + 0.07], O, 24);
      k.cyl('chrome', 0.011, 0.011, 0.13, [0, 1.12, -Z + 0.135], [HALF, 0, 0], 16);
      k.box('chrome', [0.01, 0.01, 0.07], [0, 1.15, -Z + 0.045], 0.004, [-0.5, 0, 0]);
      k.box('led', [0.6, 0.8, 0.006], [0, 1.5, -Z + 0.004], 0.003);
      k.box('mirror', [0.56, 0.76, 0.012], [0, 1.5, -Z + 0.016], 0.02);
      k.lathe('ceramic', [[0, 0], [0.03, 0], [0.032, 0.12], [0.012, 0.13], [0.012, 0.15], [0, 0.15]], [0.23, 0.85, -0.1], 20);
      break;
    }
    case 'shower': {
      // Stone tray with a linear drain, frameless glass with black profiles, rain shower, mixer, hand shower.
      const gh = 1.95, gy = 0.04 + gh / 2;
      k.box('ceramic', [w, 0.04, dp], [0, 0.02, 0], 0.006);
      k.box('steel', [w - 0.24, 0.004, 0.05], [0, 0.042, -Z + 0.09], 0.0015);
      k.box('glass', [w * 0.48, gh, 0.008], [-w / 2 + w * 0.24, gy, Z - 0.03], 0.002);
      k.box('glass', [w * 0.5, gh, 0.008], [w / 2 - w * 0.25 - 0.01, gy, Z - 0.012], 0.002);
      k.box('glass', [0.008, gh, dp - 0.03], [w / 2 - 0.008, gy, -0.015], 0.002);
      k.box('blackMetal', [0.02, gh, 0.03], [-w / 2 + 0.01, gy, Z - 0.03], 0.002);
      k.box('blackMetal', [0.025, gh, 0.025], [w / 2 - 0.008, gy, Z - 0.012], 0.002);
      k.box('blackMetal', [0.03, gh, 0.02], [w / 2 - 0.008, gy, -Z + 0.01], 0.002);
      k.box('blackMetal', [0.02, 0.02, dp - 0.04], [w / 2 - 0.008, 0.04 + gh + 0.01, 0], 0.004);
      k.box('blackMetal', [0.02, 0.35, 0.02], [0.08, 1.05, Z + 0.012], 0.006);
      k.cyl('chrome', 0.01, 0.01, 0.32, [-0.15, 2.0, -Z + 0.16], [HALF, 0, 0], 12);
      k.cyl('chrome', 0.01, 0.01, 0.03, [-0.15, 1.99, -Z + 0.3], O, 12);
      k.box('chrome', [0.26, 0.012, 0.26], [-0.15, 1.97, -Z + 0.3], 0.006);
      k.cyl('chrome', 0.075, 0.075, 0.012, [-0.15, 1.1, -Z + 0.006], [HALF, 0, 0], 40);
      k.box('chrome', [0.016, 0.016, 0.1], [-0.15, 1.1, -Z + 0.05], 0.006);
      k.cyl('chrome', 0.011, 0.011, 0.7, [-0.38, 1.3, -Z + 0.035], O, 12);
      k.cyl('chrome', 0.016, 0.022, 0.24, [-0.38, 1.45, -Z + 0.06], [0.25, 0, 0], 20);
      break;
    }
  }
  return k.parts();
}

const pieces = new Map<FurnitureKind, Part[]>();
/** The built model of a kind (made on first use, then shared by every copy in every house). */
function pieceOf(kind: FurnitureKind): Part[] {
  let p = pieces.get(kind);
  if (!p) { p = build(kind); pieces.set(kind, p); }
  return p;
}

/** Surface that takes the object's own colour (`tint`, e.g. read from a photo). */
const MAIN: Partial<Record<FurnitureKind, MatKey>> = {
  bed: 'fabric', wardrobe: 'oak', safe: 'gunmetal', mirror: 'oak', sofa: 'fabric', tv: 'walnut', dining: 'walnut', plant: 'leaf',
  counter: 'lacquer', fridge: 'steel', mandir: 'teak', desk: 'oak', shoerack: 'oak', basin: 'walnut',
};

const FINISH: Record<string, { r: number; m: number; o?: number }> = {
  matte: { r: 0.85, m: 0 }, satin: { r: 0.5, m: 0 }, gloss: { r: 0.15, m: 0.05 }, metal: { r: 0.3, m: 0.85 }, glass: { r: 0.05, m: 0.1, o: 0.4 }, fabric: { r: 0.95, m: 0 },
};
const D2R = Math.PI / 180;

/** Material swatches of a photo-made object, loaded from storage (material name → texture). */
function useMaterialTextures(c: CustomModel | null | undefined) {
  const [tex, setTex] = useState<Record<string, THREE.Texture>>({});
  const keys = (c?.textures ?? []).map(t => `${t.material}=${t.key}`).join('|');
  useEffect(() => {
    let cancelled = false;
    for (const t of c?.textures ?? []) {
      storageTexture(t.key).then(x => { if (!cancelled) setTex(m => ({ ...m, [t.material]: x })); }).catch(() => {});
    }
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keys]);
  return tex;
}

/** One swatch tiles about every 40 cm on a part, whatever the part's size. */
function tiled(t: THREE.Texture, w: number, h: number): THREE.Texture {
  const c = t.clone();
  c.repeat.set(Math.max(1, w / 0.4), Math.max(1, h / 0.4));
  c.needsUpdate = true;
  return c;
}

/** An object rebuilt from a photo: its parts as they came from the AI (already checked on the server). */
function customModel(c: CustomModel, partTex: (THREE.Texture | null)[]): ReactNode {
  return c.parts.map((p, i) => {
    const f = FINISH[p.finish] ?? FINISH.matte, [sx, sy, sz] = p.size;
    const t = partTex[i];
    return (
      <mesh key={i} position={p.pos as [number, number, number]} rotation={[p.rot[0] * D2R, p.rot[1] * D2R, p.rot[2] * D2R]}
        scale={p.shape === 'sphere' ? [sx, sy, sz] : 1} castShadow receiveShadow>
        {p.shape === 'box' && <boxGeometry args={[sx, sy, sz]} />}
        {p.shape === 'cylinder' && <cylinderGeometry args={[sx / 2, sx / 2, sy, 24]} />}
        {p.shape === 'cone' && <coneGeometry args={[sx / 2, sy, 24]} />}
        {p.shape === 'sphere' && <sphereGeometry args={[0.5, 20, 16]} /* unit sphere, scaled per part */ />}
        {/* a real swatch shows its own colours, so the part colour is not mixed in */}
        <meshStandardMaterial color={t ? 0xffffff : p.color} map={t} roughness={f.r} metalness={f.m} transparent={f.o != null} opacity={f.o ?? 1} />
      </mesh>
    );
  });
}

/** The built-in model: one mesh per material, sharing geometry and materials with every other copy. */
function BuiltinModel({ kind, tint, top, upper, onlyUpper = false }: { kind: FurnitureKind; tint?: number; top: THREE.Material | null; upper: boolean; onlyUpper?: boolean }) {
  const main = MAIN[kind];
  return pieceOf(kind).filter(p => (upper || !p.upper) && (!onlyUpper || p.upper)).map(p => (
    <mesh key={`${p.mat}${p.upper ? 'u' : ''}`} geometry={p.geo} dispose={null} castShadow={!(MAT[p.mat] as Spec).noShadow} receiveShadow
      material={p.mat === 'top' && top ? top : materialOf(p.mat, p.mat === main ? tint : undefined)} />
  ));
}

/** One placed object: turned to `rot` (front faces that way), lifted for wall items, with a selection outline. */
type Grab = (e: ThreeEvent<PointerEvent>) => void;

export function FurnitureMesh({ it, y, selected, tint, top, upper = true, real = false, onClick, onGrab, onDrag, onDrop }: {
  /** Draw the parts above the cut (wall cabinets, chimney). */
  upper?: boolean;
  /** Use the real (NVIDIA) model when the kind has one and the GPU can take it (the storey you walk on). */
  real?: boolean;
  it: FurnitureItem; y: number; selected: boolean; tint?: number; onClick?: () => void;
  /** Counter-top stone texture and the size of one tile in metres. */
  top?: { tex: THREE.Texture; repeatM: number } | null;
  /** Press / move / release on the object: drag it across the floor. */
  onGrab?: Grab; onDrag?: Grab; onDrop?: Grab;
}) {
  const tex = useMaterialTextures(it.custom);
  // One tiled copy per part, made once per loaded swatch (not on every render).
  const partTex = useMemo(
    () => (it.custom?.parts ?? []).map(p => (p.material && tex[p.material] ? tiled(tex[p.material], Math.max(p.size[0], p.size[2]), p.size[1]) : null)),
    [it.custom, tex],
  );
  const d = FURNITURE[it.kind], f = footprint(it), lift = it.custom ? (it.custom.wall ? 1.0 : 0) : d.lift ?? 0;
  // The kitchen's counter stone on the counter and the hob's top (UVs are in metres: one tile every repeatM).
  const stoneTop = !it.custom && (it.kind === 'counter' || it.kind === 'stove');
  const topMat = useMemo(() => {
    if (!top || !stoneTop) return null;
    const t = top.tex.clone();
    t.repeat.set(1 / top.repeatM, 1 / top.repeatM);
    t.needsUpdate = true;
    return makeMaterial(MAT.top, 0xffffff, t);
  }, [top, stoneTop]);
  useEffect(() => () => { topMat?.map?.dispose(); topMat?.dispose(); }, [topMat]);
  // rot is measured from the plan's up side (-z); the model's front is +z, so turn by 180° - rot.
  const yaw = ((180 - it.rot) * Math.PI) / 180;
  // A colour read from a photo (tint) only exists on the built-in model, so a tinted object keeps it.
  const gl = useThree(st => st.gl);
  const useReal = real && !it.custom && tint == null && hasRealSet(it.kind) && realModelsAllowed(gl);
  const keep = useReal ? realKeep(it.kind) : null;
  const builtin = <BuiltinModel kind={it.kind} tint={tint} top={topMat} upper={upper} />;
  return (
    <group position={[it.x, y + lift, it.z]} onClick={onClick ? e => { e.stopPropagation(); onClick(); } : undefined}
      onPointerDown={onGrab} onPointerMove={onDrag} onPointerUp={onDrop}>
      <group rotation={[0, yaw, 0]}>
        {it.custom ? customModel(it.custom, partTex) : useReal ? (
          <>
            <Suspense fallback={keep === 'all' ? null : keep === 'upper' ? <BuiltinModel kind={it.kind} tint={tint} top={topMat} upper={false} /> : builtin}>
              <RealSetModel kind={it.kind} lift={lift} />
            </Suspense>
            {keep && <BuiltinModel kind={it.kind} tint={tint} top={topMat} upper={upper} onlyUpper={keep === 'upper'} />}
          </>
        ) : builtin}
      </group>
      {selected && (
        <mesh position={[0, 0.01 - lift, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <planeGeometry args={[f.hx * 2 + 0.2, f.hz * 2 + 0.2]} />
          <meshBasicMaterial color={0xf08c2e} transparent opacity={0.35} />
        </mesh>
      )}
    </group>
  );
}

/**
 * Where an object will go before it is placed: a see-through box of its size with an arrow at its front,
 * green / yellow / red by its vastu check, red when it stands on another object.
 */
export function FurnitureGhost({ it, y, color }: { it: FurnitureItem; y: number; color: number }) {
  const d = it.custom ? it.custom.size : FURNITURE[it.kind];
  const lift = it.custom ? (it.custom.wall ? 1.0 : 0) : FURNITURE[it.kind].lift ?? 0;
  const yaw = ((180 - it.rot) * Math.PI) / 180;
  return (
    <group position={[it.x, y + lift, it.z]} rotation={[0, yaw, 0]} raycast={() => null}>
      <mesh position={[0, d.h / 2, 0]} raycast={() => null}>
        <boxGeometry args={[d.w, d.h, d.d]} />
        <meshBasicMaterial color={color} transparent opacity={0.28} depthWrite={false} />
      </mesh>
      <lineSegments position={[0, d.h / 2, 0]} raycast={() => null}>
        <edgesGeometry args={[new THREE.BoxGeometry(d.w, d.h, d.d)]} />
        <lineBasicMaterial color={color} />
      </lineSegments>
      <mesh position={[0, 0.02 - lift, d.d / 2 + 0.18]} rotation={[Math.PI / 2, 0, 0]} raycast={() => null}>
        <coneGeometry args={[0.12, 0.28, 3]} />
        <meshBasicMaterial color={color} />
      </mesh>
    </group>
  );
}
