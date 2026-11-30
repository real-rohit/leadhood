'use client';

import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { SLAB_M, archDetails, type FurnitureItem, type House3D, type HouseDesign, type StoneRef, type Storey3D } from '../lib';
import { TILE_TOP, facePoint, interiorFinishes, type FinishPart, type RoomFace } from '../lib/interiors';
import { DEFAULT_STONE, builtinTexture, stoneLook } from './stones';

// Interior materials (3D, not app UI): painted trims, linen drapes and sheers, ceramic tiles, walnut, brass, switch plastic.
const COL = {
  trim: 0xf6f3ec, rod: 0x3a3330, sheer: 0xfbf8f2, venetian: 0xe9e6e0, roller: 0xe6dfd2, walnut: 0xa77b52, fabric: 0x7d7166,
  led: 0xffe2b8, ledGlow: 0xffc98a, plate: 0xfbfaf7, rocker: 0xe4e1db, brass: 0xb08d57, steel: 0xc9cbcd, chrome: 0xd8dade,
  shade: 0xfff3e0, shadeGlow: 0xffd9a8, tile: 0xefeae2, tileAlt: 0xe8e2d8, grout: 0xcdc6ba, subway: 0xf4f2ee,
};
/** Drape colour by room: sand in the living / dining, taupe in bedrooms, deeper in the master bedroom. */
const DRAPE: Record<string, number> = { living: 0xcbb89b, lounge: 0xcbb89b, dining: 0xc7b293, master_bedroom: 0x8e7f70, bedroom: 0xa89a8a, kids_bedroom: 0xa7b0b6, guest_bedroom: 0xb3a692 };
const DRAPE_DEFAULT = 0xc2b49f;
/** A canvas tile texture covers this many metres. */
const TILE_M = 1.2;

type Spec =
  | { m: 'stone'; ref: StoneRef }
  | { m: 'tvstone'; id: string }
  | { m: 'tile' | 'subway' | 'trim' | 'rod' | 'sheer' | 'venetian' | 'roller' | 'wood' | 'fabric' | 'led' | 'plate' | 'rocker' | 'brass' | 'steel' | 'chrome' | 'shade' }
  | { m: 'drape'; color: number };

const keyOf = (s: Spec) => (s.m === 'stone' ? `stone:${s.ref.kind === 'builtin' ? `b${s.ref.id}` : `p${s.ref.productId}`}` : s.m === 'tvstone' ? `tv:${s.id}` : s.m === 'drape' ? `drape:${s.color}` : s.m);

const texCache = new Map<string, THREE.Texture>();
/** Ceramic wall tiles (2 × 1 ft, staggered) or white subway tiles, with grout: a canvas TILE_M metres square. */
export function tileTexture(kind: 'tile' | 'subway'): THREE.Texture {
  const hit = texCache.get(kind);
  if (hit) return hit;
  const n = 512, c = document.createElement('canvas');
  c.width = c.height = n;
  const g = c.getContext('2d')!, px = n / TILE_M, css = (v: number) => new THREE.Color(v).getStyle();
  g.fillStyle = css(COL.grout);
  g.fillRect(0, 0, n, n);
  const [tw, th] = kind === 'tile' ? [0.6, 0.3] : [0.3, 0.075];
  const rows = Math.round(TILE_M / th), cols = Math.round(TILE_M / tw), gap = kind === 'tile' ? 2 : 1.5;
  for (let r = 0; r < rows; r++) {
    for (let k = -1; k < cols + 1; k++) {
      const x = (k + (r % 2 ? 0.5 : 0)) * tw * px, y = r * th * px;
      g.fillStyle = css(kind === 'subway' ? COL.subway : (r * 7 + k * 3) % 5 === 0 ? COL.tileAlt : COL.tile);
      g.fillRect(x + gap / 2, y + gap / 2, tw * px - gap, th * px - gap);
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  texCache.set(kind, t);
  return t;
}

/** A texture repeated so that one copy covers `m` metres (geometry UVs are in metres). */
export function metric(t: THREE.Texture, m: number): THREE.Texture {
  const c = t.clone();
  c.repeat.set(1 / m, 1 / m);
  c.needsUpdate = true;
  return c;
}

function material(s: Spec, textureOf: (ref: StoneRef) => THREE.Texture, night: boolean): THREE.Material {
  const std = (color: number, roughness: number, metalness = 0, extra: THREE.MeshStandardMaterialParameters = {}) => new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra });
  switch (s.m) {
    case 'stone': {
      const look = stoneLook(s.ref);
      return new THREE.MeshPhysicalMaterial({ map: metric(textureOf(s.ref), look.repeatM), roughness: look.rough, clearcoat: look.rough < 0.3 ? 0.7 : 0, clearcoatRoughness: 0.08 });
    }
    case 'tvstone': return new THREE.MeshPhysicalMaterial({ map: metric(builtinTexture(s.id), 2.6), roughness: 0.15, clearcoat: 0.8, clearcoatRoughness: 0.05 });
    case 'tile': case 'subway': return new THREE.MeshPhysicalMaterial({ map: metric(tileTexture(s.m), TILE_M), roughness: 0.2, clearcoat: 0.6, clearcoatRoughness: 0.1 });
    case 'wood': return std(COL.walnut, 0.5, 0, { map: metric(builtinTexture('wood'), 1.6) });
    case 'drape': return new THREE.MeshPhysicalMaterial({ color: s.color, roughness: 0.92, sheen: 1, sheenRoughness: 0.55, sheenColor: new THREE.Color(COL.sheer), side: THREE.DoubleSide });
    case 'sheer': return new THREE.MeshStandardMaterial({ color: COL.sheer, roughness: 0.95, transparent: true, opacity: 0.42, side: THREE.DoubleSide, depthWrite: false });
    case 'fabric': return new THREE.MeshPhysicalMaterial({ color: COL.fabric, roughness: 0.9, sheen: 1, sheenRoughness: 0.5, sheenColor: new THREE.Color(COL.rocker) });
    case 'led': return std(COL.led, 0.6, 0, { emissive: COL.ledGlow, emissiveIntensity: night ? 3 : 1.1 });
    case 'shade': return std(COL.shade, 0.7, 0, { emissive: COL.shadeGlow, emissiveIntensity: night ? 2.4 : 0.7 });
    case 'trim': return std(COL.trim, 0.45);
    case 'rod': return std(COL.rod, 0.35, 0.8);
    case 'venetian': return std(COL.venetian, 0.4, 0.3);
    case 'roller': return std(COL.roller, 0.95, 0, { side: THREE.DoubleSide });
    case 'plate': return std(COL.plate, 0.35);
    case 'rocker': return std(COL.rocker, 0.4);
    case 'brass': return std(COL.brass, 0.3, 1);
    case 'steel': return std(COL.steel, 0.25, 1);
    case 'chrome': return std(COL.chrome, 0.15, 1);
  }
}

/** Scale a one-segment BoxGeometry's UVs to metres (u0, v0 = where the box starts along the wall and up). */
export function metresUV(g: THREE.BufferGeometry, w: number, h: number, d: number, u0 = 0, v0 = 0) {
  const uv = g.getAttribute('uv') as THREE.BufferAttribute;
  // face order +x, -x, +y, -y, +z, -z; 4 vertices each
  const size: [number, number, number, number][] = [[d, h, 0, v0], [d, h, 0, v0], [w, d, u0, 0], [w, d, u0, 0], [w, h, u0, v0], [w, h, u0, v0]];
  for (let f = 0; f < 6; f++) for (let k = 0; k < 4; k++) {
    const i = f * 4 + k, [su, sv, ou, ov] = size[f];
    uv.setXY(i, ou + uv.getX(i) * su, ov + uv.getY(i) * sv);
  }
  return g;
}

const UP = new THREE.Vector3(0, 1, 0);
/** World matrix of a face's frame at (along, y, off): x along the face, y up, z = x × y (box geometry stays right-handed). */
export function faceMatrix(f: RoomFace, at: number, y: number, off: number) {
  const p = facePoint(f, at, off), X = new THREE.Vector3(f.ux, 0, f.uz), Z = new THREE.Vector3().crossVectors(X, UP);
  return new THREE.Matrix4().makeBasis(X, UP, Z).setPosition(p.x, y, p.z);
}

/** Builds merged geometry per material for a storey's finishes. */
class Buckets {
  map = new Map<string, { spec: Spec; geos: THREE.BufferGeometry[] }>();
  add(spec: Spec, g: THREE.BufferGeometry) {
    const k = keyOf(spec), b = this.map.get(k) ?? { spec, geos: [] };
    b.geos.push(g);
    this.map.set(k, b);
  }
  /** A box on a face: [a, b] along it, [lo, hi] above the floor (y0), [o0, o1] out from the face into the room. */
  box(spec: Spec, f: RoomFace, y0: number, a: number, b: number, lo: number, hi: number, o0: number, o1: number) {
    const w = b - a, h = hi - lo, d = o1 - o0;
    if (w < 0.003 || h < 0.003 || d < 0.001) return;
    const g = metresUV(new THREE.BoxGeometry(w, h, d), w, h, d, a, lo);
    g.applyMatrix4(faceMatrix(f, (a + b) / 2, y0 + (lo + hi) / 2, (o0 + o1) / 2));
    this.add(spec, g);
  }
  /** A flat sheet on a face looking into the room (UVs in metres along the face and up). */
  quad(spec: Spec, f: RoomFace, y0: number, a: number, b: number, lo: number, hi: number, off: number) {
    this.add(spec, sheet(f, y0, a, b, lo, hi, () => off));
  }
  /** Fabric hanging in folds: `off` + a wave of `amp` metres, one fold per `period`. */
  folds(spec: Spec, f: RoomFace, y0: number, a: number, b: number, lo: number, hi: number, off: number, amp: number, period: number) {
    this.add(spec, sheet(f, y0, a, b, lo, hi, s => off + amp * (0.5 - 0.5 * Math.cos(((s - a) / period) * Math.PI * 2)), Math.max(2, Math.ceil((b - a) / 0.02))));
  }
  /** A cylinder along the face (rod) at height y, `off` out from it. */
  rod(spec: Spec, f: RoomFace, y: number, a: number, b: number, off: number, r: number) {
    const g = new THREE.CylinderGeometry(r, r, b - a, 12).rotateZ(Math.PI / 2);
    this.add(spec, g.applyMatrix4(faceMatrix(f, (a + b) / 2, y, off)));
  }
  /** Any geometry placed with a matrix. */
  put(spec: Spec, g: THREE.BufferGeometry, m: THREE.Matrix4) {
    this.add(spec, g.applyMatrix4(m));
  }
}

/** A vertical sheet along a face, `n` columns; its offset from the face may vary along it (folds). */
export function sheet(f: RoomFace, y0: number, a: number, b: number, lo: number, hi: number, offAt: (s: number) => number, n = 1) {
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  for (let k = 0; k <= n; k++) {
    const s = a + ((b - a) * k) / n, p = facePoint(f, s, offAt(s));
    pos.push(p.x, y0 + lo, p.z, p.x, y0 + hi, p.z);
    uv.push(s, lo, s, hi);
  }
  // winding so the front looks into the room: (u × up) points to (-uz, ux)
  const flip = -f.uz * f.nx + f.ux * f.nz < 0;
  for (let k = 0; k < n; k++) {
    const i = k * 2;
    if (flip) idx.push(i, i + 3, i + 2, i, i + 1, i + 3); else idx.push(i, i + 2, i + 3, i, i + 3, i + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Light stones for a dark TV wall and the other way round. */
const DARK = new Set(['emperador', 'absolute-black', 'red-granite']);

function build(st: Storey3D, model: House3D, objects: FurnitureItem[], design: HouseDesign): Buckets {
  const B = new Buckets(), y0 = st.y + SLAB_M;
  const { faces, parts } = interiorFinishes(st, objects, archDetails(model).filter(b => b.storey === st.index));
  const floorOf = (roomId: string): StoneRef => design.floorStone[roomId] || design.defaultStone || DEFAULT_STONE;
  const counter = design.counterFinish ?? null;
  // Room Design takes over a room's skirting stone, its bathroom tiles and its kitchen backsplash (three/RoomDesign3D.tsx).
  const rd = (roomId: string) => design.rooms?.[roomId];
  const wet = (f: RoomFace) => f.type === 'toilet';
  for (const p of parts) {
    if (p.kind === 'handle') { handle(B, p); continue; }
    const f = faces[p.face];
    const base = wet(f) ? 0.014 : 0;
    switch (p.kind) {
      case 'skirting': {
        const sk = rd(f.roomId)?.skirting;
        if (sk === null) break;
        // a little taller and prouder than the plain skirting of the outside view, which it covers
        B.box({ m: 'stone', ref: sk ?? floorOf(f.roomId) }, f, y0, p.a - (p.a > 0 ? 0.003 : 0), p.b + (p.b < f.L ? 0.003 : 0), 0, 0.11, 0, 0.016);
        break;
      }
      case 'sill':
        B.box({ m: 'stone', ref: floorOf(f.roomId) }, f, y0, p.a - 0.06, p.b + 0.06, p.y - 0.005, p.y + 0.025, -(f.thick - 0.1), 0.045);
        break;
      case 'trim': {
        const T = 0.06, o1 = base + 0.018, lo = p.sill ? p.bottom + 0.025 : p.bottom;
        B.box({ m: 'trim' }, f, y0, p.a - T, p.a, lo, p.top + T, base, o1);
        B.box({ m: 'trim' }, f, y0, p.b, p.b + T, lo, p.top + T, base, o1);
        B.box({ m: 'trim' }, f, y0, p.a, p.b, p.top, p.top + T, base, o1);
        if (!p.sill && p.bottom > 0) B.box({ m: 'trim' }, f, y0, p.a, p.b, p.bottom - T, p.bottom, base, o1);
        break;
      }
      case 'curtain': {
        const drape: Spec = { m: 'drape', color: DRAPE[f.type] ?? DRAPE_DEFAULT };
        B.rod({ m: 'rod' }, f, y0 + p.top, p.a, p.b, 0.13, 0.012);
        for (const e of [p.a, p.b]) B.rod({ m: 'rod' }, f, y0 + p.top, e - 0.025, e + 0.025, 0.13, 0.02);
        // drapes drawn open at both sides, overlapping the window a little; a sheer across it
        const left: [number, number] = [p.a + 0.02, Math.max(p.a + 0.32, p.ha + 0.1)], right: [number, number] = [Math.min(p.b - 0.32, p.hb - 0.1), p.b - 0.02];
        for (const [a, b] of [left, right]) B.folds(drape, f, y0, a, b, 0.015, p.top - 0.03, 0.105, 0.06, 0.13);
        B.folds({ m: 'sheer' }, f, y0, Math.max(p.a + 0.05, p.ha - 0.06), Math.min(p.b - 0.05, p.hb + 0.06), 0.02, p.top - 0.03, 0.075, 0.025, 0.09);
        break;
      }
      case 'blind': {
        const a = p.a + 0.015, b = p.b - 0.015, o = -0.05;
        B.box({ m: p.style === 'venetian' ? 'venetian' : 'roller' }, f, y0, a - 0.01, b + 0.01, p.top - 0.06, p.top, o - 0.025, o + 0.025);
        const down = p.bottom + (p.top - p.bottom) * (p.style === 'venetian' ? 0.42 : 0.3);
        if (p.style === 'venetian') {
          for (let y = p.top - 0.09; y > down; y -= 0.028) B.box({ m: 'venetian' }, f, y0, a, b, y, y + 0.004, o - 0.016, o + 0.016);
          B.box({ m: 'venetian' }, f, y0, a, b, down - 0.02, down, o - 0.016, o + 0.016);
        } else {
          B.box({ m: 'roller' }, f, y0, a, b, down, p.top - 0.06, o - 0.002, o + 0.002);
          B.box({ m: 'chrome' }, f, y0, a, b, down - 0.025, down, o - 0.008, o + 0.008);
        }
        break;
      }
      case 'tiles':
        if (rd(f.roomId)?.bath) break;
        B.quad({ m: 'tile' }, f, y0, p.a, p.b, p.bottom, p.top, 0.014);
        // a slim metal strip finishing the top of the tiles
        if (Math.abs(p.top - TILE_TOP) < 1e-6) B.box({ m: 'chrome' }, f, y0, p.a, p.b, p.top - 0.004, p.top + 0.012, 0, 0.02);
        break;
      case 'splash':
        if (rd(f.roomId)?.kitchen) break;
        if (counter) B.box({ m: 'stone', ref: counter }, f, y0, p.a, p.b, p.bottom, p.top, 0, 0.02);
        else B.quad({ m: 'subway' }, f, y0, p.a, p.b, p.bottom, p.top, 0.012);
        break;
      case 'tvwall': {
        const floor = floorOf(f.roomId), id = floor.kind === 'builtin' && DARK.has(floor.id) ? 'statuario' : 'emperador';
        B.box({ m: 'tvstone', id }, f, y0, p.a, p.b, 0, p.top, 0, 0.03);
        // fluted walnut both sides: a backing board and battens
        for (const [a, b] of [[p.pa, p.a - 0.02], [p.b + 0.02, p.pb]] as const) {
          if (b - a < 0.1) continue;
          B.box({ m: 'wood' }, f, y0, a, b, 0, p.top, 0, 0.012);
          const n = Math.max(1, Math.floor((b - a) / 0.055));
          for (let k = 0; k < n; k++) {
            const s = a + ((b - a) * (k + 0.5)) / n;
            B.box({ m: 'wood' }, f, y0, s - 0.017, s + 0.017, 0.02, p.top - 0.02, 0.012, 0.034);
          }
        }
        // warm light in the reveals beside the stone and along the top
        for (const s of [p.a - 0.012, p.b + 0.012]) B.box({ m: 'led' }, f, y0, s - 0.004, s + 0.004, 0.02, p.top - 0.02, 0, 0.006);
        B.box({ m: 'led' }, f, y0, p.pa, p.pb, p.top - 0.008, p.top, 0, 0.02);
        break;
      }
      case 'headboard': {
        B.box({ m: 'wood' }, f, y0, p.a, p.b, 0.1, p.top, 0, 0.018);
        B.box({ m: 'brass' }, f, y0, p.a, p.b, 1.58, 1.6, 0.018, 0.022);
        const n = Math.max(4, Math.round((p.hb - p.ha) / 0.16)), w = (p.hb - p.ha) / n;
        for (let k = 0; k < n; k++) B.box({ m: 'fabric' }, f, y0, p.ha + k * w + 0.004, p.ha + (k + 1) * w - 0.004, 0.32, 1.45, 0.018, 0.075);
        break;
      }
      case 'switch': {
        B.box({ m: 'plate' }, f, y0, p.at - 0.09, p.at + 0.09, p.y - 0.055, p.y + 0.055, base, base + 0.01);
        for (let k = 0; k < 4; k++) {
          const s = p.at - 0.06 + k * 0.04;
          B.box({ m: 'rocker' }, f, y0, s - 0.015, s + 0.015, p.y - 0.025, p.y + 0.025, base + 0.01, base + 0.016);
        }
        break;
      }
      case 'sconce': {
        B.box({ m: 'brass' }, f, y0, p.at - 0.04, p.at + 0.04, p.y - 0.07, p.y + 0.07, 0, 0.015);
        B.box({ m: 'brass' }, f, y0, p.at - 0.008, p.at + 0.008, p.y - 0.008, p.y + 0.008, 0.015, 0.12);
        B.put({ m: 'shade' }, new THREE.CylinderGeometry(0.05, 0.075, 0.17, 20, 1, true), faceMatrix(f, p.at, y0 + p.y + 0.02, 0.15));
        break;
      }
    }
  }
  return B;
}

/** A lever handle on both faces of an inner door leaf; a long brass pull on the main door. */
function handle(B: Buckets, p: Extract<FinishPart, { kind: 'handle' }>) {
  const turn = new THREE.Matrix4().makeRotationY(p.rotY).setPosition(p.x, p.y, p.z);
  for (const s of [1, -1]) {
    const out = s * (p.main ? 0.025 : 0.0175);
    if (p.main) {
      B.put({ m: 'brass' }, new THREE.CylinderGeometry(0.012, 0.012, 0.6, 12).translate(0, 0, out + s * 0.06), turn.clone());
      for (const dy of [-0.24, 0.24]) B.put({ m: 'brass' }, new THREE.CylinderGeometry(0.008, 0.008, 0.06, 8).rotateX(Math.PI / 2).translate(0, dy, out + s * 0.03), turn.clone());
    } else {
      B.put({ m: 'steel' }, new THREE.CylinderGeometry(0.026, 0.026, 0.01, 20).rotateX(Math.PI / 2).translate(0, 0, out + s * 0.005), turn.clone());
      B.put({ m: 'steel' }, new THREE.CylinderGeometry(0.008, 0.008, 0.05, 10).rotateX(Math.PI / 2).translate(0, 0, out + s * 0.03), turn.clone());
      // the lever points back towards the hinge side's middle: along the leaf
      B.put({ m: 'steel' }, new THREE.BoxGeometry(0.13, 0.016, 0.016).translate(0, 0, out + s * 0.055), turn.clone());
    }
  }
}

/**
 * Finishes inside the rooms of the storey you walk: stone skirting and window boards, curtains and blinds, toilet
 * tiles and kitchen backsplash, the living's stone TV wall, the master bedroom's headboard panel, switchboards by
 * the doors, wall lights by the beds and handles on the doors. One merged mesh per material.
 */
export function Interiors3D({ model, st, design, objects, textureOf, night }: {
  model: House3D; st: Storey3D; design: HouseDesign; objects: FurnitureItem[]; textureOf: (ref: StoneRef) => THREE.Texture; night: boolean;
}) {
  const buckets = useMemo(() => build(st, model, objects, design), [st, model, objects, design]);
  const meshes = useMemo(() => [...buckets.map.values()].map(b => ({
    key: keyOf(b.spec),
    geo: mergeGeometries(b.geos, false),
    mat: material(b.spec, textureOf, night),
    soft: b.spec.m === 'sheer',
  })), [buckets, textureOf, night]);
  useEffect(() => () => {
    for (const m of meshes) {
      m.geo?.dispose();
      // every map is this material's own clone (the images behind them are shared and stay)
      (m.mat as THREE.MeshStandardMaterial).map?.dispose();
      m.mat.dispose();
    }
  }, [meshes]);
  return (
    <group>
      {meshes.map(m => m.geo && <mesh key={m.key} geometry={m.geo} material={m.mat} receiveShadow={!m.soft} renderOrder={m.soft ? 1 : 0} />)}
    </group>
  );
}
