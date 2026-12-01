'use client';

import { useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { CEILING_SUGGEST, SLAB_M, WALL_H, type CeilingChoice, type HouseDesign, type RoomType, type StripColour, type Storey3D } from '../lib';
import { isPhone } from './Atmosphere';

const DROP = 0.3, BAND = 0.6, THICK = 0.1, BEAM = 0.15, GRID = 1.2;

// Lamp colours (3D lights, not app UI): warm white (about 3000 K) at night, neutral white (about 4000 K) by day.
const LAMP = { warm: 0xffcf9e, neutral: 0xfff2e2, cove: 0xffc98a };

const choiceOf = (design: HouseDesign, roomId: string, type: string): CeilingChoice =>
  design.ceiling?.[roomId] ?? { kind: CEILING_SUGGEST[type as RoomType] ?? 'none' };

// LED strip colours (3D light, not app UI), by the Room Design choice.
const STRIP: Record<StripColour, number> = { warm: 0xffc98a, neutral: 0xfff0dc, cool: 0xdfeeff, blue: 0x6fa8ff, pink: 0xff8fc8 };
// Wooden slats, the dark board behind them, brass and black metal of the centre lights.
const MAT = { slat: 0xa77b52, behind: 0x2b2724, brass: 0xb08d57, cord: 0x1e1c1a, glass: 0xfff4e2 };
const WHITE = `#${new THREE.Color(0xfbfaf7).getHexString()}`;

let glowTex: THREE.Texture | null = null;
/** Light spilling from a cove onto the slab above: bright along the edges, fading towards the middle (drawn once). */
function coveGlow(): THREE.Texture {
  if (glowTex) return glowTex;
  const N = 64, data = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const e = Math.min(x, y, N - 1 - x, N - 1 - y) / (N / 2), v = Math.round(255 * (0.18 + 0.82 * Math.exp(-e * 5))), i = (y * N + x) * 4;
    data[i] = v; data[i + 1] = v; data[i + 2] = v; data[i + 3] = 255;
  }
  glowTex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  glowTex.magFilter = THREE.LinearFilter;
  glowTex.minFilter = THREE.LinearFilter;
  glowTex.needsUpdate = true;
  return glowTex;
}

type Bag = Map<string, THREE.BufferGeometry[]>;
const into = (bag: Bag, k: string, g: THREE.BufferGeometry) => { const l = bag.get(k) ?? []; l.push(g); bag.set(k, l); };

/**
 * False ceilings of a storey's rooms, as designed (Room Design / Builder) or else the suggestion: plain = a flat
 * lowered ceiling; cove = a lowered frame round the room with an LED cove, the middle open to the slab; coffered =
 * the frame plus a grid of beams; peripheral = the frame and a floating centre panel lit round its edge; slats =
 * wooden battens over a dark board; layered = two stepped frames, an LED cove at each step; stretch = a glossy
 * membrane in a slim frame. Each room's paint colour, downlight count, LED colour and centre light (pendant,
 * chandelier, fan) as chosen. Drawn when walking inside.
 */
export function Ceilings({ st, design, night }: { st: Storey3D; design: HouseDesign; night: boolean }) {
  const parts = useMemo(() => {
    const board: Bag = new Map(), led: Bag = new Map(), glow: Bag = new Map(), gloss: Bag = new Map();
    const disc: THREE.BufferGeometry[] = [], trim: THREE.BufferGeometry[] = [], slat: THREE.BufferGeometry[] = [], behind: THREE.BufferGeometry[] = [];
    const brass: THREE.BufferGeometry[] = [], cord: THREE.BufferGeometry[] = [], bulb: THREE.BufferGeometry[] = [];
    const y = st.y + SLAB_M + WALL_H - DROP, top = st.y + SLAB_M + WALL_H - 0.004, under = y - THICK / 2;
    const box = (x: number, yy: number, z: number, w: number, h: number, d: number, to: THREE.BufferGeometry[]) => {
      if (w <= 0.02 || d <= 0.02) return;
      const g = new THREE.BoxGeometry(w, h, d);
      g.translate(x, yy, z);
      to.push(g);
    };
    const boxK = (bag: Bag, k: string, x: number, yy: number, z: number, w: number, h: number, d: number) => {
      const l: THREE.BufferGeometry[] = [];
      box(x, yy, z, w, h, d, l);
      for (const g of l) into(bag, k, g);
    };
    /** A flat piece facing down (circle or ring) at (x, yy, z). */
    const down = (g: THREE.BufferGeometry, x: number, yy: number, z: number, to: THREE.BufferGeometry[]) => {
      g.rotateX(Math.PI / 2);
      g.translate(x, yy, z);
      to.push(g);
    };
    /** A frame of band `b` round a w × d rectangle centred at (x, z), at height yy. */
    const frame = (k: string, x: number, z: number, w: number, d: number, b: number, yy: number) => {
      boxK(board, k, x, yy, z - d / 2 + b / 2, w, THICK, b);
      boxK(board, k, x, yy, z + d / 2 - b / 2, w, THICK, b);
      boxK(board, k, x - w / 2 + b / 2, yy, z, b, THICK, d - 2 * b);
      boxK(board, k, x + w / 2 - b / 2, yy, z, b, THICK, d - 2 * b);
    };
    /** An LED line round a w × d rectangle at height yy. */
    const ring = (k: string, x: number, z: number, w: number, d: number, yy: number) => {
      boxK(led, k, x, yy, z - d / 2, w, 0.02, 0.03); boxK(led, k, x, yy, z + d / 2, w, 0.02, 0.03);
      boxK(led, k, x - w / 2, yy, z, 0.03, 0.02, d); boxK(led, k, x + w / 2, yy, z, 0.03, 0.02, d);
    };
    /** The cove's light washing the slab (or panel) above an opening. */
    const wash = (k: string, x: number, z: number, w: number, d: number, yy: number) => {
      const p = new THREE.PlaneGeometry(w, d);
      p.rotateX(Math.PI / 2);
      p.translate(x, yy, z);
      into(glow, k, p);
    };
    for (const sl of st.slabs) {
      if (!sl.roomId || sl.outside) continue;
      const ch = choiceOf(design, sl.roomId, sl.type), kind = ch.kind;
      if (kind === 'none') continue;
      const col = ch.color ?? WHITE, strip = ch.strip ?? 'warm';
      const w = sl.w - 0.02, d = sl.d - 0.02;
      let low = under;
      if (kind === 'plain') {
        boxK(board, col, sl.x, y, sl.z, w, THICK, d);
      } else if (kind === 'slats') {
        // a dark board, battens 5 cm wide every 12 cm along the room's long side, a slim white edge
        box(sl.x, y + 0.03, sl.z, w, 0.04, d, behind);
        const alongX = w >= d, n = Math.floor((alongX ? d : w) / 0.12);
        for (let k = 0; k < n; k++) {
          const o = -((alongX ? d : w) / 2) + 0.06 + k * 0.12;
          if (alongX) box(sl.x, y - 0.03, sl.z + o, w - 0.04, 0.08, 0.05, slat); else box(sl.x + o, y - 0.03, sl.z, 0.05, 0.08, d - 0.04, slat);
        }
        low = y - 0.07;
      } else if (kind === 'stretch') {
        const b = Math.min(0.3, w / 4, d / 4);
        frame(col, sl.x, sl.z, w, d, b, y);
        const g = new THREE.PlaneGeometry(w - 2 * b, d - 2 * b);
        g.rotateX(Math.PI / 2);
        g.translate(sl.x, y + 0.06, sl.z);
        into(gloss, col, g);
      } else {
        const b = Math.min(kind === 'peripheral' ? 0.75 : BAND, w / 3, d / 3);
        frame(col, sl.x, sl.z, w, d, b, y);
        const iw = w - 2 * b, id = d - 2 * b, ly = y + THICK / 2 + 0.02;
        if (kind === 'layered') {
          // a second, higher step inside the first, with its own cove
          const b2 = Math.min(0.45, iw / 4, id / 4), y2 = y + 0.14;
          frame(col, sl.x, sl.z, iw, id, b2, y2);
          ring(strip, sl.x, sl.z, iw, id, ly);
          ring(strip, sl.x, sl.z, iw - 2 * b2, id - 2 * b2, y2 + THICK / 2 + 0.02);
          wash(strip, sl.x, sl.z, iw - 2 * b2, id - 2 * b2, top);
        } else if (kind === 'peripheral') {
          // a floating centre panel 12 cm above the band, lit round its edge, a gap of light to the band
          const pw = iw - 0.5, pd = id - 0.5;
          if (pw > 0.4 && pd > 0.4) {
            boxK(board, col, sl.x, y + 0.12, sl.z, pw, THICK, pd);
            ring(strip, sl.x, sl.z, pw + 0.04, pd + 0.04, y + 0.12 + THICK / 2 + 0.015);
          }
          ring(strip, sl.x, sl.z, iw, id, ly);
          wash(strip, sl.x, sl.z, iw, id, top);
        } else {
          ring(strip, sl.x, sl.z, iw, id, ly);
          wash(strip, sl.x, sl.z, iw, id, top);
          if (kind === 'coffered') {
            for (let gx = -iw / 2 + GRID; gx < iw / 2 - 0.2; gx += GRID) boxK(board, col, sl.x + gx, y + 0.12, sl.z, BEAM, 0.15, id);
            for (let gz = -id / 2 + GRID; gz < id / 2 - 0.2; gz += GRID) boxK(board, col, sl.x, y + 0.12, sl.z + gz, iw, 0.15, BEAM);
          }
        }
      }
      // downlights: as chosen, else about one per 25 sq ft, in a ring; a lit disc in a thin metal trim
      const n = ch.lights != null ? Math.max(0, Math.min(24, Math.round(ch.lights))) : Math.max(2, Math.min(12, Math.round((sl.w * sl.d) / 2.3)));
      for (let k = 0; k < n; k++) {
        const a = (k / n) * Math.PI * 2, x = sl.x + Math.cos(a) * (w / 2 - 0.35), z = sl.z + Math.sin(a) * (d / 2 - 0.35);
        down(new THREE.CircleGeometry(0.05, 16), x, low - 0.006, z, disc);
        down(new THREE.RingGeometry(0.05, 0.068, 16), x, low - 0.004, z, trim);
      }
      // the centre light
      const f = ch.feature ?? 'none', cy = st.y + SLAB_M + WALL_H;
      if (f === 'pendant') {
        box(sl.x, cy - 0.45, sl.z, 0.006, 0.9, 0.006, cord);
        const g = new THREE.CylinderGeometry(0.06, 0.22, 0.24, 28, 1, true);
        g.translate(sl.x, cy - 1.0, sl.z);
        brass.push(g);
        const b = new THREE.SphereGeometry(0.06, 16, 12);
        b.translate(sl.x, cy - 1.05, sl.z);
        bulb.push(b);
      } else if (f === 'chandelier') {
        box(sl.x, cy - 0.35, sl.z, 0.012, 0.7, 0.012, brass);
        const r = new THREE.TorusGeometry(0.38, 0.012, 8, 40);
        r.rotateX(Math.PI / 2);
        r.translate(sl.x, cy - 0.85, sl.z);
        brass.push(r);
        for (let k = 0; k < 10; k++) {
          const a = (k / 10) * Math.PI * 2, b = new THREE.SphereGeometry(0.045, 12, 8);
          b.translate(sl.x + Math.cos(a) * 0.38, cy - 0.8, sl.z + Math.sin(a) * 0.38);
          bulb.push(b);
        }
      } else if (f === 'fan') {
        box(sl.x, cy - 0.2, sl.z, 0.02, 0.4, 0.02, cord);
        const hub = new THREE.CylinderGeometry(0.1, 0.1, 0.1, 20);
        hub.translate(sl.x, cy - 0.42, sl.z);
        brass.push(hub);
        for (let k = 0; k < 3; k++) {
          const g = new THREE.BoxGeometry(0.55, 0.01, 0.11);
          g.translate(0.36, 0, 0);
          g.rotateY((k / 3) * Math.PI * 2);
          g.translate(sl.x, cy - 0.44, sl.z);
          brass.push(g);
        }
      }
    }
    const m = (gs: THREE.BufferGeometry[] | undefined) => (gs?.length ? mergeGeometries(gs, false) : null);
    const mm = (bag: Bag) => [...bag.entries()].map(([k, gs]) => ({ k, g: m(gs) }));
    return {
      board: mm(board), led: mm(led), glow: mm(glow), gloss: mm(gloss),
      disc: m(disc), trim: m(trim), slat: m(slat), behind: m(behind), brass: m(brass), cord: m(cord), bulb: m(bulb),
    };
  }, [st, design]);

  return (
    <group>
      {parts.board.map(p => p.g && <mesh key={`b${p.k}`} geometry={p.g} castShadow receiveShadow><meshStandardMaterial color={p.k} roughness={0.9} /></mesh>)}
      {parts.gloss.map(p => p.g && (
        <mesh key={`s${p.k}`} geometry={p.g}>
          <meshPhysicalMaterial color={p.k} roughness={0.08} clearcoat={1} clearcoatRoughness={0.03} side={THREE.DoubleSide} />
        </mesh>
      ))}
      {parts.led.map(p => p.g && <mesh key={`l${p.k}`} geometry={p.g}><meshStandardMaterial color={0xfff1d6} emissive={STRIP[p.k as StripColour] ?? LAMP.cove} emissiveIntensity={night ? 4 : 1.2} /></mesh>)}
      {parts.glow.map(p => p.g && (
        <mesh key={`g${p.k}`} geometry={p.g}>
          <meshStandardMaterial color={0xf6f1ea} roughness={0.95} emissive={STRIP[p.k as StripColour] ?? LAMP.cove} emissiveMap={coveGlow()} emissiveIntensity={night ? 1.1 : 0.18} side={THREE.DoubleSide} />
        </mesh>
      ))}
      {parts.behind && <mesh geometry={parts.behind}><meshStandardMaterial color={MAT.behind} roughness={0.9} /></mesh>}
      {parts.slat && <mesh geometry={parts.slat} castShadow receiveShadow><meshStandardMaterial color={MAT.slat} roughness={0.55} /></mesh>}
      {parts.brass && <mesh geometry={parts.brass} castShadow><meshStandardMaterial color={MAT.brass} metalness={1} roughness={0.3} side={THREE.DoubleSide} /></mesh>}
      {parts.cord && <mesh geometry={parts.cord}><meshStandardMaterial color={MAT.cord} roughness={0.6} /></mesh>}
      {parts.bulb && <mesh geometry={parts.bulb}><meshStandardMaterial color={MAT.glass} emissive={LAMP.warm} emissiveIntensity={night ? 5 : 1.5} /></mesh>}
      {parts.disc && <mesh geometry={parts.disc}><meshStandardMaterial color={0xffffff} emissive={night ? LAMP.warm : LAMP.neutral} emissiveIntensity={night ? 6 : 2} side={THREE.DoubleSide} /></mesh>}
      {parts.trim && <mesh geometry={parts.trim}><meshStandardMaterial color={0xd9d6d0} metalness={0.8} roughness={0.35} side={THREE.DoubleSide} /></mesh>}
    </group>
  );
}

/** Downlights that really light the rooms (shadowless spots): desktop 6, phone 3, always the same number so lights never recompile shaders. */
const POOL_DESK = 6, POOL_PHONE = 3;

type Room = { x: number; z: number; w: number; d: number; area: number };
type Slots = { room: Int16Array; fade: Float32Array; want: Int16Array; dist: Float32Array; tick: number };

/**
 * The light inside the storey you walk on: a pool of ceiling spots shining down, given to the rooms nearest the
 * camera (the room you stand in first) and faded in when they move, so the floor gets a real pool of light and the
 * walls a soft scallop. Warm and strong at night; by day a dim neutral fill, as the windows carry the light.
 */
export function InteriorLights({ st, day }: { st: Storey3D; day: number }) {
  const [pool] = useState(() => (isPhone() ? POOL_PHONE : POOL_DESK));
  const [targets] = useState(() => Array.from({ length: POOL_DESK }, () => new THREE.Object3D()));
  const spots = useRef<(THREE.SpotLight | null)[]>([]);
  const slots = useRef<Slots | null>(null);
  const rooms = useMemo<Room[]>(() => st.slabs
    .filter(sl => sl.roomId && !sl.outside)
    .map(sl => ({ x: sl.x, z: sl.z, w: sl.w, d: sl.d, area: sl.w * sl.d })), [st]);
  const y = st.y + SLAB_M + WALL_H - DROP - THICK / 2 - 0.02;
  const night = day < 0.05;
  // Candela-like: about 1.5 on the floor under a lamp at night in a 14 m² room (sun outside is 3.6).
  const strength = night ? 1 : 0.3 + 0.3 * (1 - day);

  useFrame((state, dt) => {
    let s = slots.current;
    if (!s || s.dist.length !== rooms.length) {
      s = { room: new Int16Array(pool).fill(-1), fade: new Float32Array(pool), want: new Int16Array(pool), dist: new Float32Array(rooms.length), tick: 1 };
      slots.current = s;
    }
    s.tick += dt;
    if (s.tick > 0.25) {
      // Which rooms deserve a light: distance from the camera to each room's rectangle (0 inside it), nearest first.
      s.tick = 0;
      const cx = state.camera.position.x, cz = state.camera.position.z;
      for (let i = 0; i < rooms.length; i++) {
        const r = rooms[i], dx = Math.max(0, Math.abs(cx - r.x) - r.w / 2), dz = Math.max(0, Math.abs(cz - r.z) - r.d / 2);
        s.dist[i] = dx * dx + dz * dz;
      }
      for (let k = 0; k < pool; k++) {
        let best = -1;
        for (let i = 0; i < rooms.length; i++) {
          if (s.dist[i] < 0) continue;
          if (best < 0 || s.dist[i] < s.dist[best]) best = i;
        }
        s.want[k] = best;
        if (best >= 0) s.dist[best] = -1;
      }
      // Lights keep their room while it is still wanted; freed ones move to the new rooms and fade in.
      for (let k = 0; k < pool; k++) {
        let kept = false;
        for (let j = 0; j < pool; j++) if (s.want[j] === s.room[k] && s.room[k] >= 0) { s.want[j] = -2; kept = true; }
        if (!kept) s.room[k] = -1;
      }
      for (let j = 0; j < pool; j++) {
        if (s.want[j] < 0) continue;
        for (let k = 0; k < pool; k++) if (s.room[k] === -1) {
          s.room[k] = s.want[j]; s.fade[k] = 0;
          const r = rooms[s.want[j]], l = spots.current[k];
          if (l) { l.position.set(r.x, y, r.z); l.distance = Math.max(r.w, r.d) * 1.4 + 2; }
          break;
        }
      }
    }
    for (let k = 0; k < pool; k++) {
      const l = spots.current[k];
      if (!l) continue;
      const ri = s.room[k];
      s.fade[k] = Math.min(1, s.fade[k] + dt * 2.5);
      l.intensity = ri < 0 ? 0 : (6 + Math.min(30, rooms[ri].area) * 0.35) * strength * s.fade[k];
    }
  });

  return (
    <>
      {targets.slice(0, pool).map((t, k) => (
        <spotLight key={k} ref={el => { spots.current[k] = el; }} position={[0, y, 0]} target={t} intensity={0} angle={1.1} penumbra={0.85} decay={2}
          color={night ? LAMP.warm : LAMP.neutral}>
          <primitive object={t} position={[0, -1, 0]} />
        </spotLight>
      ))}
    </>
  );
}
