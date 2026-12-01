'use client';

import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import * as THREE from 'three';
import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { Html, OrbitControls, PointerLockControls } from '@react-three/drei';
import { ActionIcon, Badge, Button, Group, Paper, Popover, SegmentedControl, Select, Slider, Stack, Switch, Text, Tooltip } from '@mantine/core';
import { IconArmchair, IconBrush, IconCompass, IconCube, IconMaximize, IconPanoramaHorizontal, IconVideo, IconMinimize, IconMoon, IconMouse, IconSun, IconWalk } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { notifications } from '@mantine/notifications';
import { base64Of, thumbnailOf } from '../editor/plan-file';
import { VastuService } from '@/services/vastu.service';
import {
  STOREY_M, SLAB_M, WALL_H, bestRotation, catalogItem, openingKey, roomOpenings, dayOfYear, daylight, sunPosition, canWalk, checkFurniture, furnishHouse, furnitureClash, furnitureDef, furnitureObstacles, houseModel, placeFurniture, slabAt, wallPieces, zone16,
  type CustomModel, type Finish, type FloorLaying, type RoadAccess, type RoadFront, type OpeningSpec, type RoomSide, type FurnitureItem, type FurnitureKind, type House3D as HouseModel, type HouseDesign, type Results, type Slab3D, type StoneRef, type Storey3D, type VastuState,
} from '../lib';
import { duplicateItem, facingTo, itemLabel, itemOf, liftItem, liftable, moveItem, placeItem, replacements, swapItem, turnItem } from '../lib/studio';
import { FloorPicker, LiveLayer, Outline, Piece, PickerBridge, RotateRing, ScreenAnchor, liveStore } from './Studio3D';
import { LibraryPanel, photoKey } from './LibraryPanel';
import { ArrangeBar } from './ArrangeBar';
import { DEFAULT_STONE, PLASTER_M, grassTexture, WALL_INSIDE, WALL_OUTSIDE, builtinTexture, photoTexture, plasterTexture, stoneLook } from './stones';
import { StonePicker } from './StonePicker';
import { RenderPhoto } from './RenderPhoto';
import { RoomStone } from './RoomStone';
import { IconHome } from '@tabler/icons-react';
import { ELEMENT_INFO, ZONE_ELEMENT, designWithFacade, exteriorOf, facadeStyle, gridDiff, plotBearing, plotSkew, poolSpot, take3d, type View3D } from '../lib';
import { Stairs } from './Stairs';
import { Exterior } from './Exterior';
import { ExteriorPanel } from './ExteriorPanel';
import { Facade } from './Facade';
import { Atmosphere } from './Atmosphere';
import { Neighbourhood } from './Neighbourhood';
import { OpeningsPanel } from './OpeningsPanel';
import { VastuZones3D } from './VastuZones3D';
import { LayingControls, LayingOverlay } from './Laying';
import { PanoramaShot } from './Panorama';
import { Details, FacadeUplights } from './Details';
import { Ceilings, InteriorLights } from './Ceilings';
import { Interiors3D } from './Interiors3D';
import { RoomDesign3D, type RoomPick } from './RoomDesign3D';
import { RoomDesignPanel } from './RoomDesignPanel';

// Scene colours (3D materials, not app UI).
const COL = { wall: 0xf1ece4, wallOuter: 0xe6dccb, grass: 0x7a9a5b, plot: 0x93ad74, open: 0xd9d4ca, parking: 0x9a9a9a, lawn: 0x6f9a4f, ceiling: 0xfaf8f4, glass: 0x9ec9e6 };
const EYE = 1.6, WALK = 2.2, RUN = 4.2;

/** An object id not used yet (base-1, base-2, …); a copy's base drops the number of the one it copies. */
const nextId = (items: { id: string }[], base: string) => {
  let n = items.length;
  while (items.some(o => o.id === `${base}-${n}`)) n++;
  return `${base}-${n}`;
};
const baseOf = (it: FurnitureItem) => it.item ?? it.id.replace(/-\d+$/, '');

type Props = {
  state: VastuState;
  results: Results | null;
  /** The org has a Gemini key (photo → 3D object). */
  aiAvailable: boolean;
  projectId: string;
  patch: (p: Partial<VastuState> | ((s: VastuState) => Partial<VastuState> | null)) => void;
  /** Share-link view: look and walk only (no furniture, stone or finish editing, no calls that need login). */
  readOnly?: boolean;
  /** Redesign the house facing this compass bearing (its road); designed houses only. */
  onTurnFront?: (bearing: number) => void;
  /** Turn the plot into a rectangle lined up with this bearing (the street grid) and redesign. */
  onSquarePlot?: (bearing: number) => void;
  /** Designed houses: rebuild with this many storeys (the photo's house has more or fewer). */
  onHouseStoreys?: (n: number) => void;
};

/** Plan-up → scene: the angle (deg, clockwise from above) of a compass bearing. */
const sceneDir = (bearing: number, s: VastuState) => {
  const a = (bearing + (+s.decl || 0) - s.rot) * Math.PI / 180;
  return new THREE.Vector3(Math.sin(a), 0, -Math.cos(a));
};

/**
 * Floor stone texture for a room: built-in now, the catalog stone once its texture is ready. The first time a
 * product is used the AI makes a seamless texture from its photo (a few seconds), so a notice shows meanwhile.
 */
function useStoneTextures(refs: StoneRef[], t: ReturnType<typeof useT>['t'], readOnly = false) {
  const [photos, setPhotos] = useState<Record<string, string>>({});
  // Read-only (share link, no login): catalog textures need login, so the built-in look is used.
  const ids = useMemo(() => (readOnly ? [] : [...new Set(refs.filter(r => r.kind === 'product').map(r => (r as { productId: string }).productId))]), [refs, readOnly]);
  useEffect(() => {
    let cancelled = false;
    for (const id of ids) {
      if (photos[id]) continue;
      const name = (refs.find(r => r.kind === 'product' && r.productId === id) as { name?: string } | undefined)?.name ?? '';
      const note = setTimeout(() => notifications.show({ id: `vastu-tex-${id}`, loading: true, autoClose: false, message: t('webVastu.ed.stoneMaking', { name }) }), 600);
      VastuService.texture(id)
        .then(x => { if (!cancelled) setPhotos(p => ({ ...p, [id]: `data:${x.mime};base64,${x.data}` })); })
        .catch(() => {})
        .finally(() => { clearTimeout(note); notifications.hide(`vastu-tex-${id}`); });
    }
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids.join(',')]);
  return useCallback(
    (ref: StoneRef) => (ref.kind === 'product' && photos[ref.productId] ? photoTexture(ref.productId, photos[ref.productId]) : builtinTexture(ref.kind === 'builtin' ? ref.id : 'statuario')),
    [photos],
  );
}

function Slab({ sl, y, tex, look, selected, onPick, onHover }: { sl: Slab3D; y: number; tex: THREE.Texture | null; look: { repeatM: number; rough: number }; selected: boolean; onPick?: (p: THREE.Vector3, at: number) => void; onHover?: (p: THREE.Vector3) => void }) {
  const mat = useMemo(() => {
    if (!tex) return null;
    const t = tex.clone();
    t.repeat.set(sl.w / look.repeatM, sl.d / look.repeatM);
    t.needsUpdate = true;
    return t;
  }, [tex, sl.w, sl.d, look.repeatM]);
  const color = sl.type === 'parking' ? COL.parking : sl.type === 'balcony' && sl.outside ? COL.lawn : sl.type === 'open' ? COL.open : 0xffffff;
  return (
    <mesh position={[sl.x, y + SLAB_M / 2, sl.z]} receiveShadow onClick={onPick ? e => { e.stopPropagation(); onPick(e.point, e.nativeEvent.timeStamp); } : undefined}
      onPointerMove={onHover ? e => onHover(e.point) : undefined}>
      <boxGeometry args={[sl.w, SLAB_M, sl.d]} />
      {/* Polished stone gets a clear coat so it reflects the room like real marble / granite. */}
      <meshPhysicalMaterial map={mat && !sl.outside && sl.type !== 'open' ? mat : null} color={selected ? 0xffe2b8 : color} roughness={look.rough} metalness={0.05}
        clearcoat={look.rough < 0.3 && !sl.outside ? 0.8 : 0} clearcoatRoughness={0.06} />
    </mesh>
  );
}

/** Which side of a wall a face looks at: a room (its walls' finish), an open area, or outside the house. */
export type WallSide = { roomId: string | null; outside: boolean };
type Textures = (ref: StoneRef) => THREE.Texture;

const finishKey = (f: Finish | null | undefined) => (!f ? '' : f.kind === 'paint' ? `c${f.color}` : f.kind === 'builtin' ? `b${f.id}` : `p${f.productId}`);

/**
 * Walls of a storey; `cut` = cut them at this height (outside view), so the floors inside show. Each face takes the
 * finish of what it looks at: the room's wall finish inside, the elevation finish outside (paint or stone, a stone
 * tiled by the face's size). Clicking a face reports that side.
 */
function Walls({ st, y, cut, design, textureOf, onFace, night = false }: { st: Storey3D; y: number; cut: number | null; design: HouseDesign; textureOf: Textures; onFace?: (side: WallSide) => void; night?: boolean }) {
  const pieces = useMemo(() => st.walls.flatMap((w, wi) => {
    const L = Math.hypot(w.x2 - w.x1, w.z2 - w.z1), ux = (w.x2 - w.x1) / L, uz = (w.z2 - w.z1) / L, ang = Math.atan2(-uz, ux);
    // The box's local +z points to (-uz, ux): find what lies on each side of the wall.
    const sideAt = (cx: number, cz: number, sgn: number): WallSide => {
      const d = w.thick / 2 + 0.2, sl = slabAt(st, cx - uz * d * sgn, cz + ux * d * sgn);
      return !sl || sl.outside ? { roomId: null, outside: true } : { roomId: sl.roomId, outside: false };
    };
    return wallPieces(w).filter(([, , lo]) => cut == null || lo < cut).map(([a, b, lo, hi0], pi) => {
      const hi = cut == null ? hi0 : Math.min(hi0, cut), cx = w.x1 + ux * (a + b) / 2, cz = w.z1 + uz * (a + b) / 2;
      return {
        key: `${wi}-${pi}`, outer: w.outer,
        pos: [cx, y + SLAB_M + (lo + hi) / 2, cz] as [number, number, number],
        size: [b - a, hi - lo, w.thick] as [number, number, number], ang,
        front: sideAt(cx, cz, 1), back: sideAt(cx, cz, -1),
      };
    });
  }), [st, y, cut]);
  // One material per finish and face size (stone repeats by the face's metres); ends and tops stay plain.
  const mats = useMemo(() => {
    const made = new Map<string, THREE.Material>();
    // Paint on sand-faced plaster; the plaster grain keeps one size on every wall piece (sizes rounded to 25 cm).
    const plain = (color: string, w = 1, h = 1) => {
      const rw = Math.max(0.25, Math.round(w * 4) / 4), rh = Math.max(0.25, Math.round(h * 4) / 4), k = `plain${color}|${rw}|${rh}`;
      if (!made.has(k)) {
        const tex = plasterTexture().clone();
        tex.repeat.set(rw / PLASTER_M, rh / PLASTER_M);
        tex.needsUpdate = true;
        made.set(k, new THREE.MeshStandardMaterial({ color, map: tex, bumpMap: tex, bumpScale: 0.35, roughness: 0.92 }));
      }
      return made.get(k)!;
    };
    const face = (side: WallSide, w: number, h: number) => {
      const f: Finish | null = side.outside ? design.outerFinish ?? null : side.roomId ? design.wallFinish?.[side.roomId] ?? null : null;
      if (!f) return plain(side.outside ? WALL_OUTSIDE : WALL_INSIDE, w, h);
      if (f.kind === 'paint') return plain(f.color, w, h);
      const look = stoneLook(f), k = `${finishKey(f)}|${w.toFixed(2)}|${h.toFixed(2)}`;
      if (!made.has(k)) {
        const tex = textureOf(f).clone();
        tex.repeat.set(Math.max(w, 0.1) / look.repeatM, Math.max(h, 0.1) / look.repeatM);
        tex.needsUpdate = true;
        made.set(k, new THREE.MeshStandardMaterial({ map: tex, roughness: Math.min(0.5, look.rough + 0.1) }));
      }
      return made.get(k)!;
    };
    return pieces.map(p => {
      const end = plain(p.outer ? WALL_OUTSIDE : WALL_INSIDE);
      // BoxGeometry face order: +x, -x, +y, -y, +z, -z.
      return [end, end, end, end, face(p.front, p.size[0], p.size[1]), face(p.back, p.size[0], p.size[1])];
    });
  }, [pieces, design.outerFinish, design.wallFinish, textureOf]);
  const windows = useMemo(() => st.walls.flatMap((w, wi) => {
    const L = Math.hypot(w.x2 - w.x1, w.z2 - w.z1), ux = (w.x2 - w.x1) / L, uz = (w.z2 - w.z1) / L, ang = Math.atan2(-uz, ux);
    // Glass would float above cut walls, so windows only show at full height.
    return w.openings.filter(o => (o.kind === 'window' || o.glass) && cut == null).map((o, oi) => ({
      key: `g${wi}-${oi}`, ang, size: [o.width, o.top - o.bottom, 0.02] as [number, number, number],
      pos: [w.x1 + ux * o.at, y + SLAB_M + (o.top + o.bottom) / 2, w.z1 + uz * o.at] as [number, number, number],
    }));
  }), [st, y, cut]);
  return (
    <group>
      {pieces.map((p, i) => (
        <mesh key={p.key} position={p.pos} rotation={[0, p.ang, 0]} castShadow receiveShadow material={mats[i]}
          onClick={onFace ? e => {
            e.stopPropagation();
            const nz = e.face?.normal.z ?? 0;
            if (Math.abs(nz) > 0.5) onFace(nz > 0 ? p.front : p.back);
          } : undefined}>
          <boxGeometry args={p.size} />
        </mesh>
      ))}
      {windows.map(g => (
        <mesh key={g.key} position={g.pos} rotation={[0, g.ang, 0]}>
          <boxGeometry args={g.size} />
          {/* At night the windows glow with the warm light inside. */}
          <meshStandardMaterial color={night ? COL.glass : 0x8fa9bb} transparent opacity={night ? 0.85 : 0.62} roughness={0.03} metalness={night ? 0.2 : 0.75} envMapIntensity={2.2} emissive={night ? 0xffc477 : 0x000000} emissiveIntensity={night ? 1.6 : 0} />
        </mesh>
      ))}
    </group>
  );
}

/** First-person walking: WASD / arrows, Shift to run, walls stop you, E / Q = stairs up / down. */
/** Walk mode: put the camera in the middle of a room at eye height when `jump` changes (the "Go to room" picker). */
function JumpTo({ jump, y }: { jump: { x: number; z: number; w: number; d: number; n: number } | null; y: number }) {
  const get = useThree(st3 => st3.get);
  useEffect(() => {
    if (!jump) return;
    // Stand in a corner, clear of the curtains and wall panels, and look diagonally across to the far corner at a
    // level eye line, as an interior photographer would: the most of the room in one frame.
    const cam = get().camera, eye = y + SLAB_M + EYE, inX = Math.min(0.9, jump.w / 4), inZ = Math.min(0.9, jump.d / 4);
    cam.position.set(jump.x - jump.w / 2 + inX, eye, jump.z - jump.d / 2 + inZ);
    cam.lookAt(jump.x + jump.w / 2 - inX, eye - 0.15, jump.z + jump.d / 2 - inZ);
  }, [get, jump, y]);
  return null;
}

function Walker({ model, storey, setStorey, onMove, obstacles, hold }: { model: HouseModel; storey: number; setStorey: (i: number) => void; onMove: (x: number, z: number, heading: number) => void; obstacles: { x: number; z: number; hx: number; hz: number }[]; /** True while a piece is dragged: the drag must not turn the view. */ hold: { current: boolean } }) {
  // The camera is read through `get()` / the frame state: three.js objects are changed in place, outside React.
  const get = useThree(st3 => st3.get);
  const keys = useRef<Record<string, boolean>>({});
  const st = model.storeys[storey];
  useEffect(() => {
    // Start outside the main door, looking in.
    const d = model.door ?? { x: 0, z: model.D / 2, nx: 0, nz: 1 }, cam = get().camera;
    cam.position.set(d.x + d.nx * 1.5, st.y + SLAB_M + EYE, d.z + d.nz * 1.5);
    cam.lookAt(d.x - d.nx * 2, st.y + SLAB_M + EYE, d.z - d.nz * 2);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { get().camera.position.setY(st.y + SLAB_M + EYE); }, [get, st.y]);
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      keys.current[e.code] = true;
      if (e.code === 'KeyE' || e.code === 'KeyQ') {
        const c = get().camera.position, here = slabAt(st, c.x, c.z);
        if (here?.type === 'staircase') {
          const next = storey + (e.code === 'KeyE' ? 1 : -1);
          if (next >= 0 && next < model.storeys.length) setStorey(next);
        }
      }
    };
    const up = (e: KeyboardEvent) => { keys.current[e.code] = false; };
    window.addEventListener('keydown', down); window.addEventListener('keyup', up);
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); };
  }, [get, model, setStorey, st, storey]);
  // Look around by dragging when the mouse is not locked (touch screens, or a browser that refuses the lock).
  useEffect(() => {
    const el = get().gl.domElement, euler = new THREE.Euler(0, 0, 0, 'YXZ');
    let last: { x: number; y: number } | null = null;
    const downH = (e: PointerEvent) => { if (document.pointerLockElement !== el) last = { x: e.clientX, y: e.clientY }; };
    const moveH = (e: PointerEvent) => {
      if (!last || document.pointerLockElement === el || hold.current) return;
      const cam = get().camera;
      euler.setFromQuaternion(cam.quaternion);
      euler.y -= (e.clientX - last.x) * 0.005;
      euler.x = Math.max(-1.3, Math.min(1.3, euler.x - (e.clientY - last.y) * 0.005));
      cam.quaternion.setFromEuler(euler);
      last = { x: e.clientX, y: e.clientY };
    };
    const upH = () => { last = null; };
    el.addEventListener('pointerdown', downH); window.addEventListener('pointermove', moveH); window.addEventListener('pointerup', upH);
    return () => { el.removeEventListener('pointerdown', downH); window.removeEventListener('pointermove', moveH); window.removeEventListener('pointerup', upH); };
  }, [get, hold]);
  useFrame((frame, dt) => {
    const camera = frame.camera;
    const k = keys.current, f = (k.KeyW || k.ArrowUp ? 1 : 0) - (k.KeyS || k.ArrowDown ? 1 : 0), r = (k.KeyD || k.ArrowRight ? 1 : 0) - (k.KeyA || k.ArrowLeft ? 1 : 0);
    const dir = new THREE.Vector3();
    camera.getWorldDirection(dir);
    dir.y = 0; dir.normalize();
    const right = new THREE.Vector3(-dir.z, 0, dir.x);
    if (f || r) {
      const sp = (k.ShiftLeft || k.ShiftRight ? RUN : WALK) * Math.min(dt, 0.05);
      const step = dir.clone().multiplyScalar(f).add(right.multiplyScalar(r)).normalize().multiplyScalar(sp);
      const p = camera.position;
      // Slide along walls: try the full step, then each axis on its own.
      if (canWalk(st, p.x + step.x, p.z + step.z, 0.25, obstacles)) camera.position.set(p.x + step.x, p.y, p.z + step.z);
      else if (canWalk(st, p.x + step.x, p.z, 0.25, obstacles)) camera.position.setX(p.x + step.x);
      else if (canWalk(st, p.x, p.z + step.z, 0.25, obstacles)) camera.position.setZ(p.z + step.z);
    }
    onMove(camera.position.x, camera.position.z, Math.atan2(dir.x, -dir.z) * 180 / Math.PI);
  });
  // The lock is asked for by our own button (see House3D), never by a plain click on the scene.
  return <PointerLockControls selector="#vastu-walk-lock" />;
}

/** Back in the outside view: camera above the front corner, looking at the storey. */
function OrbitStart({ model, storey }: { model: HouseModel; storey: number }) {
  const get = useThree(st3 => st3.get);
  useEffect(() => {
    const cam = get().camera;
    cam.position.set(model.W * 0.55, storey * STOREY_M + Math.max(model.W, model.D) * 1.35, model.D * 0.9);
    cam.lookAt(0, storey * STOREY_M, 0);
  }, [get, model, storey]);
  return null;
}

/**
 * "View from the street": the camera stands on the road in front of the main door (or the +z side), far enough
 * to see the whole front, at a little above eye height. `shot` changes each time the button is pressed.
 */
function StreetView({ model, shot }: { model: HouseModel; shot: number }) {
  const get = useThree(st3 => st3.get);
  useEffect(() => {
    if (!shot) return;
    const n = model.door ? { x: model.door.nx, z: model.door.nz } : { x: 0, z: 1 };
    const half = Math.abs(n.z) > 0.5 ? model.D / 2 : model.W / 2, wide = Math.abs(n.z) > 0.5 ? model.W : model.D;
    const H = model.storeys.length * STOREY_M, dist = half + Math.max(wide, H) * 1.15 + 4;
    const cam = get().camera, controls = get().controls as unknown as { target: THREE.Vector3; update: () => void } | null;
    cam.position.set(n.x * dist + (n.z ? wide * 0.12 : 0), Math.max(1.7, H * 0.38), n.z * dist + (n.x ? wide * 0.12 : 0));
    if (controls) { controls.target.set(0, H * 0.42, 0); controls.update(); } else cam.lookAt(0, H * 0.42, 0);
  }, [get, model, shot]);
  return null;
}

const TOUR_S = 12;

/**
 * Fly-around for the video: one smooth circle round the house starting in front of the main door, coming down from
 * a high view to eye level of the top floor, always looking at the house. Calls `onDone` at the end.
 */
function FlyAround({ model, run, onDone }: { model: HouseModel; run: number; onDone: () => void }) {
  const t0 = useRef<number | null>(null);
  useEffect(() => { t0.current = null; }, [run]);
  useFrame(st3 => {
    if (!run) return;
    const now = st3.clock.elapsedTime;
    if (t0.current == null) t0.current = now;
    const k = Math.min(1, (now - t0.current) / TOUR_S), e = k * k * (3 - 2 * k);
    const H = model.storeys.length * STOREY_M, R = Math.max(model.W, model.D) * 0.95 + 6;
    const n = model.door ?? { nx: 0, nz: 1 }, a = Math.atan2(n.nx, n.nz) + e * Math.PI * 2;
    const cam = st3.camera, controls = st3.controls as unknown as { target: THREE.Vector3 } | null;
    cam.position.set(Math.sin(a) * R, H * (1.6 - 0.9 * e) + 2, Math.cos(a) * R);
    controls?.target.set(0, H * 0.4, 0);
    cam.lookAt(0, H * 0.4, 0);
    if (k >= 1) onDone();
  });
  return null;
}

/** The designed house in 3D: orbit around it (dollhouse) or walk inside it like a game. */
export default function House3D({ state: s, results: r, patch, aiAvailable, projectId, readOnly = false, onHouseStoreys, onTurnFront, onSquarePlot }: Props) {
  const { t } = useT();
  const model = useMemo(() => houseModel(s), [s]);
  const [mode, setMode] = useState<'orbit' | 'walk'>('orbit');
  const [storey, setStorey] = useState(0);
  const [pick, setPick] = useState<string | null>(null);
  /** A wall face or the counters picked for a finish (outside view, furniture panel closed). */
  /** What the room picker changes: its floor, its walls, or the outside of the house. */
  const [pickWhat, setPickWhat] = useState<'floor' | 'walls' | 'outside' | 'openings'>('floor');
  const [surface, setSurface] = useState<{ kind: 'wall'; side: WallSide } | { kind: 'counter' } | null>(null);
  const [pos, setPos] = useState<{ x: number; z: number; heading: number } | null>(null);
  /** Room Design panel: open, and the room surface being designed (a tap in 3D picks it). */
  const [rdOpen, setRdOpen] = useState(false);
  const [rdPick, setRdPick] = useState<RoomPick | null>(null);
  const [full, setFull] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  /** The house itself (storeys, outside, front design), for the 3D file download. */
  const houseRef = useRef<THREE.Group>(null);
  // The house's own road: the user's setting, else at the front (drawn only when the map has no road along the plot).
  const roadSet = s.design?.road ?? null;
  const roadAccess = useMemo<RoadAccess | null>(() => {
    const d = model?.door;
    if (!d) return null;
    const side = roadSet?.side ?? 'front';
    const v = side === 'front' ? [d.nx, d.nz] : side === 'back' ? [-d.nx, -d.nz] : side === 'right' ? [d.nz, -d.nx] : [-d.nz, d.nx];
    return { x: v[0], y: v[1], gap: roadSet?.gap ?? 0, width: roadSet?.width ?? 6, forced: !!roadSet };
  }, [model, roadSet]);
  const [roadFronts, setRoadFronts] = useState<RoadFront[]>([]);
  const [grid, setGrid] = useState<{ bearing: number; strength: number } | null>(null);
  // A hand-drawn plot that is skewed, or turned off the street grid the neighbours follow, looks crooked: offer to
  // straighten it (a rectangle of the same area, lined up with the grid).
  const plotFix = useMemo(() => {
    const pts = s.plotPts;
    if (!pts || pts.length < 3) return null;
    const skew = plotSkew(pts), own = plotBearing(pts);
    const g = grid && grid.strength > 0.3 ? grid.bearing : null, off = g != null ? Math.abs(gridDiff(g, own)) : 0;
    if (skew < 4 && off < 3) return null;
    return { skew: Math.round(skew), off: Math.round(off), bearing: g ?? own };
  }, [s.plotPts, grid]);
  // Owner rule: the plot must run parallel to the street. Once the neighbours / roads give a clear grid, line a
  // crooked plot up with it automatically (same area and centre, house redesigned); once per plot, undo brings it back.
  const autoSquared = useRef(new Set<string>());
  useEffect(() => {
    if (!plotFix || !onSquarePlot || readOnly || !s.plotPts) return;
    const k = s.plotPts.map(p => `${p.lat.toFixed(7)},${p.lng.toFixed(7)}`).join(';');
    if (autoSquared.current.has(k)) return;
    // wait for the street grid to settle (it is refined as neighbours load) before turning the plot
    const id = setTimeout(() => {
      autoSquared.current.add(k);
      onSquarePlot(plotFix.bearing);
      notifications.show({ color: 'teal', message: t('webVastu.ed.plotAutoSquared', { deg: Math.max(plotFix.off, plotFix.skew) }) });
    }, 1500);
    return () => clearTimeout(id);
  }, [plotFix, onSquarePlot, readOnly, s.plotPts, t]);
  // Does the main door face a mapped road? If a road runs along another side only, say so (and offer to turn).
  const doorBearing = model?.door ? (((Math.atan2(model.door.nx, -model.door.nz) * 180) / Math.PI + s.rot) % 360 + 360) % 360 : null;
  const offRoad = doorBearing != null && roadFronts.length > 0 && !roadSet
    && !roadFronts.some(f => Math.abs(((f.bearing - doorBearing + 540) % 360) - 180) < 30) ? roadFronts[0] : null;
  // Same rule for the front: when the mapped road runs along another side, turn the house to face it (once per plot
  // and road; Ctrl+Z undoes). A road the user set by hand is never overridden.
  const autoTurned = useRef(new Set<string>());
  const offRoadBearing = offRoad ? offRoad.bearing : null;
  useEffect(() => {
    if (offRoadBearing == null || !onTurnFront || readOnly || plotFix || !s.plotPts) return;
    const k = `${s.plotPts.map(p => `${p.lat.toFixed(7)},${p.lng.toFixed(7)}`).join(';')}|${Math.round(offRoadBearing)}`;
    if (autoTurned.current.has(k)) return;
    const id = setTimeout(() => {
      autoTurned.current.add(k);
      onTurnFront(offRoadBearing);
      notifications.show({ color: 'teal', message: t('webVastu.ed.roadAutoTurned', { road: zone16(offRoadBearing) }) });
    }, 1500);
    return () => clearTimeout(id);
  }, [offRoadBearing, onTurnFront, readOnly, plotFix, s.plotPts, t]);
  // Lawn on the plot, one grass texture per 4 m.
  const plotGrass = useMemo(() => {
    if (!model) return null;
    const t = grassTexture().clone();
    t.repeat.set(model.W / 4, model.D / 4);
    t.needsUpdate = true;
    return t;
  }, [model]);
  // Walls are cut in the outside view; while a 3D file is made they stand at full height for a frame or two.
  const [exporting, setExporting] = useState(false);
  /** Bumped to take a 360° picture from the camera. */
  const [pano, setPano] = useState(0);
  // Fly-around video: the canvas is recorded while the camera circles the house.
  const [tour, setTour] = useState(0);
  const rec = useRef<MediaRecorder | null>(null);
  const startTour = () => {
    const cv = box.current?.querySelector('canvas');
    if (!cv || typeof MediaRecorder === 'undefined') return;
    const type = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find(m => MediaRecorder.isTypeSupported(m));
    const r = new MediaRecorder(cv.captureStream(30), { ...(type ? { mimeType: type } : {}), videoBitsPerSecond: 8_000_000 });
    const parts: Blob[] = [];
    r.ondataavailable = ev => { if (ev.data.size) parts.push(ev.data); };
    r.onstop = () => {
      const url = URL.createObjectURL(new Blob(parts, { type: 'video/webm' }));
      const a = document.createElement('a');
      a.href = url; a.download = 'house-tour.webm'; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    };
    rec.current = r;
    r.start(500);
    setPick(null); setFurnOpen(false); setExtOpen(false); setSelObj(null); setArmed(null);
    setTour(n => n + 1);
  };
  const endTour = useCallback(() => {
    if (rec.current?.state === 'recording') rec.current.stop();
    rec.current = null;
    setTour(0);
  }, []);
  const savePano = (url: string) => { const a = document.createElement('a'); a.href = url; a.download = 'house-360.jpg'; a.click(); };
  useEffect(() => {
    if (!exporting) return;
    let off = false;
    const id = requestAnimationFrame(() => requestAnimationFrame(async () => {
      try {
        const g = houseRef.current;
        if (!g || off) return;
        const { GLTFExporter } = await import('three/examples/jsm/exporters/GLTFExporter.js');
        const glb = await new GLTFExporter().parseAsync(g, { binary: true, onlyVisible: true });
        const url = URL.createObjectURL(new Blob([glb as ArrayBuffer], { type: 'model/gltf-binary' }));
        const a = document.createElement('a');
        a.href = url; a.download = 'house-3d.glb'; a.click();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
      } catch (e) {
        notifications.show({ color: 'red', message: (e as Error).message || t('webVastu.ed.glbFailed') });
      } finally {
        if (!off) setExporting(false);
      }
    }));
    return () => { off = true; cancelAnimationFrame(id); };
  }, [exporting, t]);
  const design = useMemo(() => s.design ?? { floorStone: {}, defaultStone: null }, [s.design]);
  const stoneOf = (roomId: string | null) => (roomId && design.floorStone[roomId]) || design.defaultStone || DEFAULT_STONE;
  const allRefs = useMemo(() => [
    design.defaultStone ?? DEFAULT_STONE, ...Object.values(design.floorStone),
    ...[...Object.values(design.wallFinish ?? {}), design.outerFinish, design.counterFinish].filter((f): f is StoneRef => !!f && f.kind !== 'paint'),
  ], [design]);
  const textureOf = useStoneTextures(allRefs, t, readOnly);
  const lastPos = useRef(0);
  const [furnOpen, setFurnOpen] = useState(false);
  /** Exterior panel open: the full elevation (all storeys, full walls, roof). */
  const [extOpen, setExtOpen] = useState(false);
  /** Library card armed for tap-to-place (catalog id, or photoKey of a photo-made object). */
  const [armed, setArmed] = useState<string | null>(null);
  const [selObj, setSelObj] = useState<string | null>(null);
  /** Turn of the piece about to be placed (R / Shift+R); null = its vastu-best turn. */
  const [ghostRot, setGhostRot] = useState<number | null>(null);
  /** The placed object being moved / turned (drawn by the live layer meanwhile), and a press on a piece or ring. */
  const [moveId, setMoveId] = useState<string | null>(null);
  const [grabbing, setGrabbing] = useState(false);
  /** Name on the chip that follows the pointer while a library card is dragged. */
  const [cardDrag, setCardDrag] = useState<string | null>(null);
  const cardMoved = useRef(false);
  const avatar = useRef<HTMLDivElement>(null);
  /** The arrange bar's anchor (moved over the selected piece every frame). */
  const barRef = useRef<HTMLDivElement>(null);
  const tap = useRef<{ x: number; y: number } | null>(null);
  const hoverRaf = useRef(0);
  /** Walk mode: true while a piece is dragged, so the drag does not turn the view. */
  const lookHold = useRef(false);
  const [picker] = useState(() => new FloorPicker());
  const [live] = useState(() => liveStore());
  /** When the last drag ended: the click that follows a release must not count as a floor tap (it would deselect). */
  const dragEnd = useRef(-1e9);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [texturing, setTexturing] = useState<string | null>(null);
  // Photos of objects made in this session (not saved), so their real textures can be made without asking again.
  const photos = useRef(new Map<string, string>());
  const customs = useMemo(() => (design.customs ?? []) as { id: string; kind: FurnitureKind; model: CustomModel }[], [design]);
  /**
   * Real textures for a made object: the image model draws a swatch of its main materials (largest first, up to 3)
   * from the photo; the swatches go on the object in the list and on every copy already placed.
   */
  const makeTextures = async (id: string, f?: File) => {
    const c = customs.find(x => x.id === id);
    if (!c) return;
    setTexturing(id);
    try {
      let photo = photos.current.get(id);
      if (f) { const url = URL.createObjectURL(f); photo = await thumbnailOf(url, 1280).finally(() => URL.revokeObjectURL(url)); photos.current.set(id, photo); }
      if (!photo) return;
      const area = new Map<string, number>();
      for (const p of c.model.parts) if (p.material) area.set(p.material, (area.get(p.material) ?? 0) + p.size[0] * p.size[1] + p.size[1] * p.size[2] + p.size[0] * p.size[2]);
      const materials = [...area.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([m]) => m);
      if (!materials.length) { notifications.show({ message: t('webVastu.ed.texNoMaterials') }); return; }
      const colors = materials.map(m => (c.model.parts.find(p => p.material === m) ?? c.model.parts[0]).color);
      const res = await VastuService.makeTextures(projectId, base64Of(photo), materials, colors);
      const model = { ...c.model, textures: res.textures };
      patch(cur => {
        const d = cur.design ?? { floorStone: {}, defaultStone: null };
        return { design: {
          ...d,
          customs: (d.customs ?? []).map(x => (x.id === id ? { ...x, model } : x)),
          objects: (d.objects ?? []).map(o => (o.id.startsWith(`${id}-`) ? { ...o, custom: model } : o)),
        } };
      });
      notifications.show({ color: 'teal', message: t('webVastu.ed.texMade', { n: res.textures.length }) });
    } catch (e) {
      notifications.show({ color: 'red', message: (e as Error).message || t('webVastu.ed.aiFailed') });
    } finally {
      setTexturing(null);
    }
  };

  // "Make it like this photo": a house front photo → AI facade spec → frames, louvers, glass, stone… on this house;
  // the photo's roof, gate, boundary and railings go to the exterior, its plaster colour to the outer walls.
  const [facadeBusy, setFacadeBusy] = useState(false);
  /** Hour of the day (local solar time) and season for the sun; "real look" post-processing; real surroundings. */
  const [hour, setHour] = useState(10);
  const [season, setSeason] = useState<'today' | 'summer' | 'winter'>('today');
  const [today] = useState(() => dayOfYear(new Date()));
  const [quality, setQuality] = useState(true);
  const [hoodOn, setHoodOn] = useState(true);
  /** Vastu zones laid on the floor of the storey you look at. */
  const [zonesOn, setZonesOn] = useState(false);
  const zoneDir = useCallback((b: number) => sceneDir(b, s), [s]);
  /** Bumped by the "view from the street" button. */
  const [streetShot, setStreetShot] = useState(0);
  /** Walk mode: jump into a room (Go to room). */
  const [jump, setJump] = useState<{ x: number; z: number; w: number; d: number; n: number } | null>(null);
  // The Vastu AI agent can ask the 3D view to show the street, the zones, day or night, or walk into a room;
  // a command sent while this view was still mounting waits in take3d().
  useEffect(() => {
    const run = (what: View3D | null) => {
      if (!what) return;
      if (typeof what === 'object') {
        const st = model?.storeys.find(x => x.slabs.some(sl => sl.roomId === what.room)), sl = st?.slabs.find(x => x.roomId === what.room);
        if (!st || !sl) return;
        setPick(null); setStorey(st.index); setMode('walk');
        setJump(j => ({ x: sl.x, z: sl.z, w: sl.w, d: sl.d, n: (j?.n ?? 0) + 1 }));
      } else if (what === 'street') { setMode('orbit'); setExtOpen(true); setFurnOpen(false); setPick(null); setStreetShot(n => n + 1); }
      else if (what === 'zones') { setMode('orbit'); setZonesOn(true); }
      else if (what === 'night') setHour(20);
      else if (what === 'day') setHour(10);
    };
    const on = () => run(take3d());
    const early = setTimeout(on, 0);
    window.addEventListener('vastu:3d', on);
    return () => { clearTimeout(early); window.removeEventListener('vastu:3d', on); };
  }, [model]);
  const fromFacadePhoto = async (f: File) => {
    setFacadeBusy(true);
    try {
      const url = URL.createObjectURL(f);
      const jpeg = await thumbnailOf(url, 1600).finally(() => URL.revokeObjectURL(url));
      const { facade } = await VastuService.readFacade(base64Of(jpeg));
      patch(cur => ({ design: designWithFacade(cur.design ?? { floorStone: {}, defaultStone: null }, facade) }));
      notifications.show({ color: 'teal', message: facade.description || t('webVastu.ed.facadeDone') });
    } catch (e) {
      notifications.show({ color: 'red', message: (e as Error).message || t('webVastu.ed.aiFailed') });
    } finally {
      setFacadeBusy(false);
    }
  };

  // A furniture photo → the AI rebuilds the object from parts → kept in the project and ready to place.
  const fromPhoto = async (f: File) => {
    setPhotoBusy(true);
    try {
      const url = URL.createObjectURL(f);
      const jpeg = await thumbnailOf(url, 1280).finally(() => URL.revokeObjectURL(url));
      const o = await VastuService.readObject(base64Of(jpeg));
      const entry = { id: `photo-${customs.length + 1}-${o.kind}`, kind: o.kind as FurnitureKind, model: { label: o.label, size: o.size, wall: o.wall, parts: o.parts } as CustomModel };
      photos.current.set(entry.id, jpeg);
      patch(cur => { const d = cur.design ?? { floorStone: {}, defaultStone: null }; return { design: { ...d, customs: [...(d.customs ?? []), entry] } }; });
      setSelObj(null); setFurnOpen(true); setArmed(photoKey(entry.id));
      notifications.show({ color: 'teal', message: t('webVastu.ed.furnBuilt', { what: o.label, n: o.parts.length }) });
    } catch (e) {
      notifications.show({ color: 'red', message: (e as Error).message || t('webVastu.ed.aiFailed') });
    } finally {
      setPhotoBusy(false);
    }
  };
  const objects = useMemo(() => (design.objects ?? []) as FurnitureItem[], [design]);
  const setObjects = (fn: (items: FurnitureItem[]) => FurnitureItem[]) => patch(cur => {
    const d = cur.design ?? { floorStone: {}, defaultStone: null };
    return { design: { ...d, objects: fn((d.objects ?? []) as FurnitureItem[]) } };
  });
  const [locked, setLocked] = useState(false);
  useEffect(() => {
    const onLock = () => setLocked(!!document.pointerLockElement);
    document.addEventListener('pointerlockchange', onLock);
    return () => document.removeEventListener('pointerlockchange', onLock);
  }, []);

  useEffect(() => {
    const onFs = () => setFull(document.fullscreenElement === box.current);
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  // Keys while arranging (both views): R = turn 90°, Shift+R = 15° (the piece about to be placed, or the selected one),
  // Delete = remove the selected piece, Ctrl+D = copy it, Esc = drop what is armed / selected.
  useEffect(() => {
    if (!model || readOnly) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest?.('input, textarea, select, [contenteditable]')) return;
      if (e.key === 'Escape') { setArmed(null); setSelObj(null); setGhostRot(null); live.set(null); return; }
      if (e.key === 'r' || e.key === 'R') {
        const by = e.shiftKey ? 15 : 90;
        const kind = !armed ? null : armed.startsWith('photo:') ? customs.find(c => photoKey(c.id) === armed)?.kind ?? null : catalogItem(armed)?.kind ?? null;
        if (kind) { e.preventDefault(); setGhostRot(g => ((g ?? bestRotation(kind, s)) + by) % 360); return; }
        if (selObj) { e.preventDefault(); setObjects(items => items.map(o => (o.id === selObj ? turnItem(o, model, by, s) : o))); }
        return;
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && selObj) {
        e.preventDefault();
        setObjects(items => items.filter(o => o.id !== selObj));
        setSelObj(null);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && (e.key === 'd' || e.key === 'D') && selObj) {
        const o = objects.find(x => x.id === selObj), copy = o && duplicateItem(o, model, s, objects, nextId(objects, baseOf(o)));
        if (!copy) return;
        e.preventDefault();
        setObjects(items => [...items, copy]);
        setSelObj(copy.id);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // setObjects / s are read fresh on every key press through this render's closure
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model, readOnly, armed, selObj, customs, objects, s.rot, s.decl]);

  if (!model) return <div className="vastu-plan-empty"><Text c="dimmed">{t('webVastu.ed.threeNeedsDesign')}</Text></div>;

  // Storeys above the one you look at are hidden (dollhouse view, and no ceiling in your way when walking).
  const elev = mode === 'orbit' && extOpen, ext = exteriorOf(design);
  const shown = elev ? model.storeys : model.storeys.slice(0, storey + 1);
  // The real sun for the plot's latitude, the chosen season and hour (scene direction; y up).
  const sunDay = season === 'summer' ? 172 : season === 'winter' ? 355 : today;
  const sunAt = sunPosition(s.center?.lat ?? 26, sunDay, hour), day = daylight(sunAt.altitude), night = day < 0.05;
  const sunFlat = sceneDir(sunAt.azimuth - (+s.decl || 0), s), sunAlt = Math.max(sunAt.altitude, 2) * Math.PI / 180;
  const sunDir = new THREE.Vector3(sunFlat.x * Math.cos(sunAlt), Math.sin(sunAlt), sunFlat.z * Math.cos(sunAlt));
  const here = pos && mode === 'walk' ? slabAt(model.storeys[storey], pos.x, pos.z) : null;
  const hereRoom = here?.roomId ? r?.rooms.find(rm => rm.id === here.roomId) ?? null : null;
  // Scene heading is measured from the plan's up side, whose true bearing is `rot`.
  const headingCompass = pos ? (((pos.heading + s.rot - (+s.decl || 0)) % 360) + 360) % 360 : 0;
  const setStone = (roomId: string | null, ref: StoneRef) => patch(cur => {
    const d = cur.design ?? { floorStone: {}, defaultStone: null };
    return { design: roomId ? { ...d, floorStone: { ...d.floorStone, [roomId]: ref } } : { floorStone: {}, defaultStone: ref } };
  });
  const setFinish = (side: WallSide | 'all', f: Finish) => patch(cur => {
    const d = cur.design ?? { floorStone: {}, defaultStone: null };
    if (side === 'all') {
      const all: Record<string, Finish> = {};
      for (const st of model.storeys) for (const sl of st.slabs) if (sl.roomId && !sl.outside) all[sl.roomId] = f;
      return { design: { ...d, wallFinish: all } };
    }
    if (side.outside) return { design: { ...d, outerFinish: f } };
    return side.roomId ? { design: { ...d, wallFinish: { ...(d.wallFinish ?? {}), [side.roomId]: f } } } : null;
  });
  const setLaying = (roomId: string, l: FloorLaying | null) => patch(cur => {
    const d = cur.design ?? { floorStone: {}, defaultStone: null }, all = { ...(d.floorLaying ?? {}) };
    if (l) all[roomId] = l; else delete all[roomId];
    return { design: { ...d, floorLaying: all } };
  });
  const setOpenings = (roomId: string, side: RoomSide, list: OpeningSpec[] | null) => patch(cur => {
    const d = cur.design ?? { floorStone: {}, defaultStone: null }, all = { ...(d.openings ?? {}) }, k = openingKey(storey, roomId, side);
    if (list) all[k] = list; else delete all[k];
    return { design: { ...d, openings: all } };
  });
  const setCounter = (f: Finish) => f.kind !== 'paint' && patch(cur => ({ design: { ...(cur.design ?? { floorStone: {}, defaultStone: null }), counterFinish: f } }));
  const surfaceName = (side: WallSide) => side.outside ? t('webVastu.ed.finishOuterName')
    : model.storeys.flatMap(st => st.slabs).find(sl => sl.roomId === side.roomId)?.name ?? t('webVastu.ed.finishOpen');
  const counterTop = design.counterFinish ? { tex: textureOf(design.counterFinish), repeatM: stoneLook(design.counterFinish).repeatM } : null;
  /** What the camera sees, in words, for the photo-real render: where you stand, finishes and furniture. */
  const viewNotes = () => {
    const name = (f: Finish | null | undefined) => (!f ? '' : f.kind === 'paint' ? `${f.name || f.color} paint` : f.name);
    const rooms = model.storeys[storey].slabs.filter(sl => sl.roomId && !sl.outside).map(sl => `${sl.name}: ${stoneOf(sl.roomId).name} floor${design.wallFinish?.[sl.roomId!] ? `, ${name(design.wallFinish[sl.roomId!])} walls` : ''}`);
    const things = [...new Set(objects.filter(o => o.storey === storey).map(o => itemLabel(o)))];
    return [hereRoom ? `Inside the ${hereRoom.label}.` : mode === 'orbit' ? 'Cut-away view from above.' : '', rooms.join('; '),
      design.outerFinish ? `Outer walls: ${name(design.outerFinish)}.` : '', design.counterFinish ? `Kitchen counter: ${design.counterFinish.name}.` : '',
      things.length ? `Furniture: ${things.join(', ')}.` : ''].filter(Boolean).join(' ').slice(0, 780);
  };
  const pickSlab = pick ? model.storeys[storey].slabs.find(sl => sl.roomId === pick) ?? null : null;
  const checks = objects.filter(o => o.storey === storey).map(item => ({ item, check: checkFurniture(item, model, s) }));
  const selected = selObj ? checks.find(c => c.item.id === selObj) ?? null : null;
  const obstacles = furnitureObstacles(objects, storey);
  // A floor tap in the outside view: drop the selection, else (library closed) pick the room for its floor stone.
  // Placing an armed piece is handled by the tap on the canvas (onCanvasUp), in both views.
  const onFloor = (roomId: string | null, _p: THREE.Vector3, at = 0) => {
    if (readOnly || at - dragEnd.current < 300 || armed) return;
    if (selObj) { setSelObj(null); return; }
    if (furnOpen) return;
    if (roomId) { setPick(roomId); setSurface(null); }
  };

  // ---------- interior studio: drop, move, turn ----------
  const floorY = model.storeys[storey].y + SLAB_M;
  const tone = (it: FurnitureItem) => (furnitureClash(it, objects) ? 0xe03131 : ({ good: 0x2f9e44, ok: 0xf08c00, bad: 0xe03131 } as const)[checkFurniture(it, model, s).fx]);
  /** A library card (or photo-made object) placed at a floor point on the storey you look at. */
  const placeKey = (key: string, x: number, z: number, id?: string): FurnitureItem | null => {
    const rot = ghostRot ?? undefined;
    if (key.startsWith('photo:')) {
      const c = customs.find(x2 => photoKey(x2.id) === key);
      return c ? placeFurniture(c.kind, model, storey, x, z, s, rot, id ?? c.id, 'near', c.model) : null;
    }
    const c = catalogItem(key);
    return c ? placeItem(c, model, storey, x, z, s, rot, id) : null;
  };
  const keyName = (key: string) => (key.startsWith('photo:') ? customs.find(c => photoKey(c.id) === key)?.model.label : catalogItem(key)?.name) ?? '';
  /** The drop ghost under a screen point (red when it clashes, else its vastu colour). */
  const ghostAt = (key: string, cx: number, cy: number) => {
    const p = picker.scene(cx, cy, floorY, houseRef.current), it = p && placeKey(key, p.x, p.z, 'ghost');
    live.set(it ? { it, color: tone(it), piece: false } : null);
  };
  const dropKey = (key: string, cx: number, cy: number) => {
    const p = picker.scene(cx, cy, floorY, houseRef.current);
    const base = key.startsWith('photo:') ? key.slice(6) : key;
    const it = p && placeKey(key, p.x, p.z, nextId(objects, base));
    live.set(null);
    if (!it) { notifications.show({ message: t('webVastu.lib.noRoom') }); return; }
    setObjects(items => [...items, it]);
    setSelObj(it.id); setArmed(null); setGhostRot(null); setPick(null); setSurface(null);
  };
  const arm = (key: string | null) => {
    if (cardMoved.current) { cardMoved.current = false; return; } // the click that ends a card drag
    setArmed(key); setSelObj(null); setGhostRot(null); live.set(null);
  };
  /** A library card pressed: once the pointer moves it is dragged; released over the 3D view it is placed there. */
  const onCardDown = (key: string, e: ReactPointerEvent<HTMLElement>) => {
    if (e.button !== 0 || readOnly) return;
    const sx = e.clientX, sy = e.clientY;
    let lx = sx, ly = sy, raf = 0;
    cardMoved.current = false;
    const frame = () => {
      raf = 0;
      if (avatar.current) avatar.current.style.transform = `translate(${lx + 14}px, ${ly + 12}px)`;
      if (picker.over(lx, ly)) ghostAt(key, lx, ly); else live.set(null);
    };
    const move = (ev: PointerEvent) => {
      lx = ev.clientX; ly = ev.clientY;
      if (!cardMoved.current) {
        if (Math.hypot(lx - sx, ly - sy) < 6) return;
        cardMoved.current = true; setCardDrag(keyName(key)); setSelObj(null);
      }
      if (!raf) raf = requestAnimationFrame(frame);
    };
    const end = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', end); window.removeEventListener('pointercancel', end);
      if (raf) cancelAnimationFrame(raf);
      if (!cardMoved.current) return;
      setCardDrag(null); live.set(null);
      if (ev.type === 'pointerup' && picker.over(ev.clientX, ev.clientY) && !(ev.target as HTMLElement)?.closest?.('.vastu-lib, .vastu-3d-top')) dropKey(key, ev.clientX, ev.clientY);
      // a release off the card fires no click on it: clear the flag after this event
      setTimeout(() => { cardMoved.current = false; }, 0);
    };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', end); window.addEventListener('pointercancel', end);
  };
  // Pointer over the 3D canvas itself (not the panels on it): the armed piece's ghost follows a mouse; a tap places it.
  const onCanvas = (e: ReactPointerEvent<HTMLDivElement>) => (e.target as HTMLElement).tagName === 'CANVAS';
  const onCanvasMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!armed || cardDrag || e.pointerType !== 'mouse' || !onCanvas(e)) return;
    const cx = e.clientX, cy = e.clientY, key = armed;
    cancelAnimationFrame(hoverRaf.current);
    hoverRaf.current = requestAnimationFrame(() => ghostAt(key, cx, cy));
  };
  const onCanvasUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const t0 = tap.current;
    tap.current = null;
    if (!armed || !t0 || !onCanvas(e) || Math.hypot(e.clientX - t0.x, e.clientY - t0.y) > 8) return;
    dropKey(armed, e.clientX, e.clientY);
  };
  /**
   * Press on a placed piece (either view): select it; dragging moves it over the floor (snapping to walls, red when it
   * clashes), committed once on release so one undo puts it back.
   */
  const grab = (o: FurnitureItem) => (e: ThreeEvent<PointerEvent>) => {
    if (readOnly || armed || e.button !== 0 || tour) return;
    e.stopPropagation();
    const ne = e.nativeEvent, at = picker.floor(ne.clientX, ne.clientY, floorY);
    const dx = at ? o.x - at.x : 0, dz = at ? o.z - at.z : 0;
    lookHold.current = true;
    setSelObj(o.id); setPick(null); setSurface(null); setGrabbing(true);
    track(ne, o.id, (lx, ly) => {
      const q = picker.floor(lx, ly, floorY);
      return q ? moveItem(o, model, q.x + dx, q.z + dz, s) : null;
    });
  };
  /** Press on the rotate ring's knob: the piece turns to face the pointer (15° steps). */
  const grabRing = (o: FurnitureItem) => (e: ThreeEvent<PointerEvent>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    lookHold.current = true;
    setGrabbing(true);
    track(e.nativeEvent, o.id, (lx, ly) => {
      const q = picker.floor(lx, ly, floorY);
      return q ? turnItem(o, model, facingTo(o, q.x, q.z) - o.rot, s) : null;
    });
  };
  /** Follow the pointer from a press until release: `at` gives the piece for a point; the last one is saved. */
  const track = (start: PointerEvent, id: string, at: (x: number, y: number) => FurnitureItem | null) => {
    let lx = start.clientX, ly = start.clientY, raf = 0, moved = false, last: FurnitureItem | null = null;
    const frame = () => {
      raf = 0;
      const it = at(lx, ly);
      if (it) { last = it; live.set({ it, color: tone(it), piece: true }); }
    };
    const move = (ev: PointerEvent) => {
      lx = ev.clientX; ly = ev.clientY;
      if (!moved) {
        if (Math.hypot(lx - start.clientX, ly - start.clientY) < 5) return;
        moved = true; setMoveId(id);
      }
      if (!raf) raf = requestAnimationFrame(frame);
    };
    const end = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', end); window.removeEventListener('pointercancel', end);
      if (raf) cancelAnimationFrame(raf);
      lookHold.current = false;
      setGrabbing(false); setMoveId(null); live.set(null);
      const fin = last;
      if (moved && fin) setObjects(items => items.map(x => (x.id === fin.id ? fin : x)));
      if (moved) dragEnd.current = ev.timeStamp;
    };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', end); window.addEventListener('pointercancel', end);
  };
  const edit = (id: string, fn: (o: FurnitureItem) => FurnitureItem | null) => setObjects(items => items.map(o => (o.id === id ? fn(o) ?? o : o)));
  const selDef = selected ? furnitureDef(selected.item) : null;
  const showBar = !!(selected && selDef && !moveId && !grabbing && !tour && !readOnly);
  /** Room for "suits this room": the selected piece's room, else the room you stand in. */
  const libRoom = selected?.check.room ?? here ?? null;
  const pieceOf = (st: Storey3D, it: FurnitureItem) => (
    <Piece it={it} y={st.y + SLAB_M} top={counterTop} upper={!(mode === 'orbit' && st.index === storey && !elev && !exporting && !tour)} real={mode === 'walk' && st.index === storey} />
  );

  return (
    <div ref={box} className="vastu-3d" data-lib={furnOpen || undefined} onPointerDown={e => { tap.current = onCanvas(e) ? { x: e.clientX, y: e.clientY } : null; }} onPointerUp={onCanvasUp}
      onPointerMove={onCanvasMove} onPointerLeave={() => { if (armed && !cardDrag) live.set(null); }}>
      <Canvas shadows dpr={[1, 1.75]} gl={{ preserveDrawingBuffer: true }} camera={{ position: [model.W * 0.9, Math.max(model.W, model.D) * 0.9, model.D * 1.1], fov: 55, near: 0.05, far: 500 }}
        onPointerMissed={e => { setPick(null); if (!armed && e.timeStamp - dragEnd.current > 300) setSelObj(null); }}>
        <PickerBridge picker={picker} />
        <Suspense fallback={null}>
          <Atmosphere sun={sunDir} day={day} quality={quality} reach={Math.hypot(model.W, model.D) / 2 + 4} inside={mode === 'walk'} />
          {hoodOn && s.center && (
            <Neighbourhood center={s.center} rot={s.rot} plan={{ W: model.W, D: model.D }} plot={s.plotPts} night={night}
              access={roadAccess}
              onFronts={setRoadFronts}
              onGrid={setGrid}
              saved={design.surroundings ?? null} aiAvailable={aiAvailable && !readOnly}
              onSaved={surroundings => patch(cur => ({ design: { ...(cur.design ?? { floorStone: {}, defaultStone: null }), surroundings } }))} />
          )}
          {!(hoodOn && s.center) && (
            <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.01, 0]} receiveShadow>
              <planeGeometry args={[200, 200]} />
              <meshStandardMaterial color={COL.grass} roughness={1} />
            </mesh>
          )}
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, 0]} receiveShadow>
            <planeGeometry args={[model.W, model.D]} />
            <meshStandardMaterial color={0xffffff} map={plotGrass} roughness={1} />
          </mesh>
          {/* page-overlay labels would show through walls, so only in the outside view */}
          {mode === 'orbit' && (['N', 'E', 'S', 'W'] as const).map((d, i) => {
            const v = sceneDir(i * 90, s).multiplyScalar(Math.max(model.W, model.D) / 2 + 3);
            return <Html key={d} position={[v.x, 0.05, v.z]} center className={`vastu-3d-dir${d === 'N' ? ' n' : ''}`}>{d}</Html>;
          })}
          <PanoramaShot shot={pano} onShot={savePano} />
          <group ref={houseRef}>
          {shown.map(st => (
            <group key={st.index}>
              {st.slabs.filter(sl => st.index === 0 || !sl.outside).map((sl, i) => {
                const ref = stoneOf(sl.roomId);
                const lay = sl.roomId && !sl.outside && sl.type !== 'open' ? design.floorLaying?.[sl.roomId] : undefined;
                return (
                  <group key={i}>
                    <Slab sl={sl} y={st.y} tex={textureOf(ref)} look={stoneLook(ref)} selected={mode === 'orbit' && pick != null && sl.roomId === pick} onPick={mode === 'orbit' && st.index === storey && !sl.outside ? (p, at) => onFloor(sl.roomId, p, at) : undefined} />
                    {sl.roomId && !sl.outside && sl.type !== 'open' && <LayingOverlay sl={sl} y={st.y + SLAB_M} laying={lay ?? null} tex={textureOf(ref)} look={stoneLook(ref)} selected={mode === 'orbit' && pick != null && sl.roomId === pick} />}
                  </group>
                );
              })}
              <Walls st={st} y={st.y} night={night} cut={mode === 'orbit' && st.index === storey && !elev && !exporting && !tour ? 1.1 : null} design={design} textureOf={textureOf}
                onFace={!readOnly && mode === 'orbit' && !furnOpen && st.index === storey ? side => { if (side.outside || side.roomId) { setPick(null); setSurface({ kind: 'wall', side }); } } : undefined} />
              {st.slabs.filter(sl => sl.type === 'staircase' && !sl.outside).map((sl, i) => (
                <Stairs key={`stair${i}`} sl={sl} y={st.y + SLAB_M} above={st.index < model.storeys.length - 1} tex={textureOf(stoneOf(sl.roomId))} repeatM={stoneLook(stoneOf(sl.roomId)).repeatM} />
              ))}
              {objects.filter(o => o.storey === st.index && o.id !== moveId).map(o => (
                <Piece key={o.id} it={o} y={st.y + SLAB_M} top={counterTop} upper={!(mode === 'orbit' && st.index === storey && !elev && !exporting && !tour)}
                  real={mode === 'walk' && st.index === storey}
                  onGrab={!readOnly && st.index === storey ? grab(o) : undefined} />
              ))}
              {st.index === storey && <LiveLayer store={live} y={st.y + SLAB_M} piece={it => pieceOf(st, it)} />}
              {st.index === storey && selected && !moveId && !tour && (
                <>
                  <Outline it={selected.item} y={st.y + SLAB_M} />
                  {!readOnly && selDef && !selDef.wall && <RotateRing it={selected.item} y={st.y + SLAB_M} onGrab={grabRing(selected.item)} />}
                </>
              )}
            </group>
          ))}
          {showBar && selected && selDef && <ScreenAnchor anchorRef={barRef} x={selected.item.x} y={floorY + selDef.lift + Math.max(selDef.h, 0.3) + 0.15} z={selected.item.z} />}
          {zonesOn && mode === 'orbit' && <VastuZones3D dir={zoneDir} box={model.storeys[storey].box} y={model.storeys[storey].y + SLAB_M + 0.02} />}
          <Exterior model={model} ext={ext} upTo={shown.length} roof={elev} night={night} />
          {night && <FacadeUplights model={model} />}
          <Details model={model} upTo={shown.length} cutStorey={mode === 'orbit' && !elev && !exporting && !tour ? storey : null} cut={1.1} />
          {design.facade && shown.length === model.storeys.length && <Facade model={model} spec={design.facade} />}
          </group>
          {/* inside, the environment map does the bounce light; a flat ambient would grey out the lamps' pools */}
          <ambientLight intensity={mode === 'walk' ? (night ? 0.03 : 0.12) : 0.15 * (night ? 0.4 : 1)} />
          {/* ceiling downlights that really light the rooms of the storey you walk on (nearest rooms first) */}
          {(mode === 'walk' || night) && <InteriorLights st={model.storeys[storey]} day={day} />}
          {mode === 'walk' && <Ceilings st={model.storeys[storey]} design={design} night={night} />}
          {mode === 'walk' && <Interiors3D model={model} st={model.storeys[storey]} design={design} objects={objects} textureOf={textureOf} night={night} />}
          <RoomDesign3D st={model.storeys[storey]} design={design} textureOf={textureOf} night={night} walk={mode === 'walk'} onPick={rdOpen && !readOnly ? setRdPick : undefined} />
          {mode === 'walk' && (
            <mesh position={[model.storeys[storey].box.x, model.storeys[storey].y + SLAB_M + WALL_H + 0.05, model.storeys[storey].box.z]} castShadow receiveShadow>
              <boxGeometry args={[model.storeys[storey].box.w, 0.1, model.storeys[storey].box.d]} />
              <meshStandardMaterial color={COL.ceiling} side={THREE.DoubleSide} />
            </mesh>
          )}
          {mode === 'orbit'
            ? <><OrbitStart model={model} storey={storey} /><StreetView model={model} shot={elev ? streetShot : 0} /><FlyAround model={model} run={tour} onDone={endTour} /><OrbitControls makeDefault enabled={!grabbing && !tour} target={streetShot && elev ? [0, model.storeys.length * STOREY_M * 0.42, 0] : [0, storey * STOREY_M + 1, 0]} maxPolarAngle={Math.PI / 2.05} minDistance={3} maxDistance={120} /></>
            : <><Walker model={model} storey={storey} setStorey={setStorey} obstacles={obstacles} hold={lookHold} onMove={(x, z, heading) => { const now = performance.now(); if (now - lastPos.current > 120) { lastPos.current = now; setPos({ x, z, heading }); } }} />{/* after the Walker: its start-at-the-door runs first, a jump wins */}<JumpTo jump={jump} y={model.storeys[storey].y} /></>}
        </Suspense>
      </Canvas>

      {/* HUD */}
      <Group className="vastu-3d-top" justify="space-between" align="flex-start" wrap="wrap" gap={6}>
        <Group gap={8} wrap="nowrap">
          {/* Interior = the outside view with the furniture library open (it stays open when you walk in) */}
          <SegmentedControl size="xs" value={mode === 'walk' ? 'walk' : furnOpen ? 'design' : 'orbit'}
            onChange={v => {
              setPick(null); setSurface(null);
              if (v === 'walk') { setMode('walk'); return; }
              setMode('orbit'); setFurnOpen(v === 'design');
              if (v === 'design') setExtOpen(false); else { setArmed(null); live.set(null); }
            }}
            data={[{ value: 'orbit', label: t('webVastu.ed.threeOrbit') }, ...(readOnly ? [] : [{ value: 'design', label: t('webVastu.lib.mode') }]), { value: 'walk', label: t('webVastu.ed.threeWalk') }]} />
          {model.storeys.length > 1 && (
            <SegmentedControl size="xs" value={String(storey)} onChange={v => setStorey(+v)} data={model.storeys.map(st => ({ value: String(st.index), label: st.name }))} />
          )}
        </Group>
        <Group gap={6} wrap="wrap" justify="flex-end" style={{ flex: 1 }}>
          {mode === 'walk' && !readOnly && <Button size="xs" variant={furnOpen ? 'filled' : 'default'} leftSection={<IconArmchair size={14} />} onClick={() => { setFurnOpen(o => !o); setArmed(null); live.set(null); }}>{t('webVastu.lib.open')}</Button>}
          {!readOnly && <Button size="xs" variant={rdOpen ? 'filled' : 'default'} leftSection={<IconBrush size={14} />} onClick={() => { setRdOpen(o => !o); setFurnOpen(false); setExtOpen(false); setPick(null); setSurface(null); }}>{t('webVastu.rd.title')}</Button>}
          {mode === 'orbit' && !readOnly && <Button size="xs" variant={extOpen ? 'filled' : 'default'} leftSection={<IconHome size={14} />} onClick={() => { setExtOpen(o => !o); setFurnOpen(false); setPick(null); setSurface(null); }}>{t('webVastu.ed.extTitle')}</Button>}
          {mode === 'orbit' && <Button size="xs" variant={zonesOn ? 'filled' : 'default'} leftSection={<IconCompass size={14} />} onClick={() => setZonesOn(o => !o)}>{t('webVastu.ed.zones3d')}</Button>}
          {mode === 'orbit' && <Button size="xs" variant="default" leftSection={<IconWalk size={14} />} onClick={() => setMode('walk')}>{t('webVastu.ed.threeWalkIn')}</Button>}
          <Popover position="bottom-end" shadow="md" width={260}>
            <Popover.Target>
              <Button size="xs" variant="default" leftSection={night ? <IconMoon size={14} /> : <IconSun size={14} />}>{`${String(Math.floor(hour)).padStart(2, '0')}:${hour % 1 ? '30' : '00'}`}</Button>
            </Popover.Target>
            <Popover.Dropdown>
              <Stack gap={10}>
                <Text size="xs" fw={600}>{t('webVastu.ed.timeTitle')}</Text>
                <Slider min={5} max={23} step={0.5} value={hour} onChange={setHour} label={v => `${String(Math.floor(v)).padStart(2, '0')}:${v % 1 ? '30' : '00'}`}
                  marks={[{ value: 6, label: '6' }, { value: 12, label: '12' }, { value: 18, label: '18' }, { value: 22, label: '22' }]} mb="md" />
                <SegmentedControl size="xs" fullWidth value={season} onChange={v => setSeason(v as typeof season)}
                  data={[{ value: 'today', label: t('webVastu.ed.timeToday') }, { value: 'summer', label: t('webVastu.ed.timeSummer') }, { value: 'winter', label: t('webVastu.ed.timeWinter') }]} />
                <Text size="xs" c="dimmed">{t('webVastu.ed.timeSun', { az: Math.round(sunAt.azimuth), alt: Math.round(sunAt.altitude) })}</Text>
                <Switch size="xs" checked={quality} onChange={e => setQuality(e.currentTarget.checked)} label={t('webVastu.ed.realLook')} />
                <Switch size="xs" checked={hoodOn} onChange={e => setHoodOn(e.currentTarget.checked)} label={t('webVastu.ed.surroundings')} disabled={!s.center} />
              </Stack>
            </Popover.Dropdown>
          </Popover>
          {aiAvailable && !readOnly && <RoomStone />}
          {mode === 'orbit' && (
            <Tooltip label={t('webVastu.ed.tourHint')}>
              <Button size="xs" variant="default" leftSection={<IconVideo size={14} />} loading={!!tour} onClick={startTour}>{t('webVastu.ed.tourBtn')}</Button>
            </Tooltip>
          )}
          <Tooltip label={t('webVastu.ed.panoHint')}>
            <Button size="xs" variant="default" leftSection={<IconPanoramaHorizontal size={14} />} onClick={() => setPano(n => n + 1)}>360°</Button>
          </Tooltip>
          <Tooltip label={t('webVastu.ed.glbHint')}>
            <Button size="xs" variant="default" leftSection={<IconCube size={14} />} loading={exporting} onClick={() => setExporting(true)}>{t('webVastu.ed.glbBtn')}</Button>
          </Tooltip>
          {aiAvailable && <RenderPhoto projectId={projectId} canvas={() => box.current?.querySelector('canvas') ?? null} notes={viewNotes} />}
          <Tooltip label={full ? t('webVastu.ed.threeExitFull') : t('webVastu.ed.threeFull')}>
            <ActionIcon variant="default" onClick={() => (full ? document.exitFullscreen() : box.current?.requestFullscreen())}>{full ? <IconMinimize size={16} /> : <IconMaximize size={16} />}</ActionIcon>
          </Tooltip>
        </Group>
      </Group>

      {mode === 'walk' && (
        <>
          <div className="vastu-3d-cross" />
          {!locked && !furnOpen && (
            <Button id="vastu-walk-lock" className="vastu-3d-lock" size="sm" variant="white" leftSection={<IconMouse size={16} />}
              onClick={() => { const c = box.current?.querySelector('canvas'); const p = c?.requestPointerLock() as Promise<void> | undefined; p?.catch?.(() => {}); }}>
              {t('webVastu.ed.threeLock')}
            </Button>
          )}
          <Paper className="vastu-3d-hud" p="xs" radius="md">
            <Stack gap={2}>
              <Group justify="space-between" gap={6} wrap="nowrap">
                <Text fw={700} size="sm">{hereRoom?.label ?? here?.name ?? t('webVastu.ed.threeOutside')}</Text>
                {r?.score != null && <Badge size="xs" variant="light" color={r.score >= 75 ? 'teal' : r.score >= 50 ? 'yellow' : 'red'}>{t('webVastu.list.score', { n: r.score })}</Badge>}
              </Group>
              {hereRoom && <Group gap={6}><Text size="xs">{hereRoom.z} zone</Text>{hereRoom.fx && <Badge size="xs" color={hereRoom.fx === 'good' ? 'teal' : hereRoom.fx === 'ok' ? 'yellow' : 'red'}>{hereRoom.verdict}</Badge>}</Group>}
              {hereRoom && hereRoom.fx !== 'good' && hereRoom.ideal && <Text size="xs">{t('webVastu.ed.threeBetter', { zones: hereRoom.ideal })}</Text>}
              {hereRoom?.centre && <Text size="xs" c="orange">{t('webVastu.ed.threeBrahma')}</Text>}
              <Text size="xs" c="dimmed">{t('webVastu.ed.threeFacing', { dir: zone16(headingCompass) })}</Text>
              {here?.type === 'staircase' && <Text size="xs" fw={600}>{t('webVastu.ed.threeStairs')}</Text>}
              <Select size="xs" mt={4} placeholder={t('webVastu.ed.goRoom')} value={null} comboboxProps={{ zIndex: 16777400 }}
                data={model.storeys[storey].slabs.filter(sl => sl.roomId && !sl.outside).map(sl => ({ value: sl.roomId!, label: sl.name }))}
                onChange={id => { const sl = model.storeys[storey].slabs.find(x => x.roomId === id); if (sl) setJump(j => ({ x: sl.x, z: sl.z, w: sl.w, d: sl.d, n: (j?.n ?? 0) + 1 })); }} />
            </Stack>
          </Paper>
          {!furnOpen && <MiniMap st={model.storeys[storey]} model={model} pos={pos} />}
          {!furnOpen && <Text className="vastu-3d-help" size="xs">{t('webVastu.ed.threeHelp')}</Text>}
        </>
      )}
      {plotFix && onSquarePlot && !readOnly && mode === 'orbit' && (
        <Paper className="vastu-3d-roadwarn" shadow="md" radius="md" p="xs" style={offRoad && hoodOn ? { top: 196 } : undefined}>
          <Stack gap={4}>
            <Text size="xs" fw={600}>{plotFix.off >= 3 ? t('webVastu.ed.plotOff', { deg: plotFix.off }) : t('webVastu.ed.plotSkew', { deg: plotFix.skew })}</Text>
            <Group gap={6}><Button size="compact-xs" onClick={() => onSquarePlot(plotFix.bearing)}>{t('webVastu.ed.plotSquare')}</Button></Group>
          </Stack>
        </Paper>
      )}
      {offRoad && hoodOn && !readOnly && (
        <Paper className="vastu-3d-roadwarn" shadow="md" radius="md" p="xs">
          <Stack gap={4}>
            <Text size="xs" fw={600}>{t('webVastu.ed.roadOff', { road: zone16(offRoad.bearing), front: zone16(doorBearing!) })}</Text>
            <Group gap={6}>
              {onTurnFront && <Button size="compact-xs" onClick={() => onTurnFront(offRoad.bearing)}>{t('webVastu.ed.roadTurn', { road: zone16(offRoad.bearing) })}</Button>}
              <Button size="compact-xs" variant="default" onClick={() => { setExtOpen(true); setFurnOpen(false); setPick(null); }}>{t('webVastu.ed.roadSet')}</Button>
            </Group>
          </Stack>
        </Paper>
      )}
      {mode === 'orbit' && !pick && !furnOpen && <Text className="vastu-3d-help" size="xs">{t(readOnly ? 'webVastu.share.orbitHelp' : 'webVastu.ed.threeOrbitHelp')}</Text>}

      {furnOpen && !readOnly && !tour && (
        <LibraryPanel
          armed={armed}
          onArm={arm}
          onCardDown={onCardDown}
          room={libRoom ? { type: libRoom.type, name: libRoom.name } : null}
          customs={customs}
          onFurnishAll={() => setObjects(items => [...items, ...furnishHouse(model, s, items)])}
          onPhoto={f => void fromPhoto(f)}
          photoBusy={photoBusy}
          aiAvailable={aiAvailable}
          hasPhoto={id => photos.current.has(id)}
          texturing={texturing}
          onTextures={(id, f) => void makeTextures(id, f)}
          onClose={() => { setFurnOpen(false); setArmed(null); live.set(null); }}
        />
      )}
      {cardDrag && <div ref={avatar} className="vastu-lib-avatar">{cardDrag}</div>}
      {showBar && selected && selDef && (
        <div ref={barRef} className="vastu-arrange-anchor">
          <ArrangeBar
            name={itemLabel(selected.item)}
            check={selected.check}
            tint={selected.item.tint ?? null}
            lift={liftable(selected.item) ? selDef.lift : null}
            options={selected.item.custom ? [] : replacements(itemOf(selected.item))}
            onTurn={by => edit(selected.item.id, o => turnItem(o, model, by, s))}
            onLift={by => edit(selected.item.id, o => liftItem(o, by))}
            onCopy={() => {
              const copy = duplicateItem(selected.item, model, s, objects, nextId(objects, baseOf(selected.item)));
              if (copy) { setObjects(items => [...items, copy]); setSelObj(copy.id); }
            }}
            onTint={c => edit(selected.item.id, o => ({ ...o, tint: c }))}
            onReplace={c => edit(selected.item.id, o => swapItem(o, c, model, s))}
            onDelete={() => { setObjects(items => items.filter(o => o.id !== selected.item.id)); setSelObj(null); }}
            onDone={() => setSelObj(null)}
            onCounter={mode === 'orbit' && (selected.item.kind === 'counter' || selected.item.kind === 'stove') ? () => { setFurnOpen(false); setSelObj(null); setSurface({ kind: 'counter' }); } : undefined}
          />
        </div>
      )}
      {mode === 'orbit' && extOpen && !furnOpen && !pick && !surface && (
        <ExteriorPanel
          value={ext}
          poolFits={!!poolSpot(model)}
          onChange={ex => patch(cur => ({ design: { ...(cur.design ?? { floorStone: {}, defaultStone: null }), exterior: ex } }))}
          onClose={() => setExtOpen(false)}
          onPhoto={aiAvailable ? f => void fromFacadePhoto(f) : undefined}
          photoBusy={facadeBusy}
          facade={design.facade ?? null}
          onClearFacade={() => patch(cur => ({ design: { ...(cur.design ?? { floorStone: {}, defaultStone: null }), facade: null } }))}
          road={roadSet}
          onRoad={road => patch(cur => ({ design: { ...(cur.design ?? { floorStone: {}, defaultStone: null }), road } }))}
          onStyle={st => patch(cur => ({ design: { ...(cur.design ?? { floorStone: {}, defaultStone: null }), facade: facadeStyle(st, model.storeys.length) } }))}
          storeys={model.storeys.length}
          onStoreys={onHouseStoreys}
          onStreetView={() => setStreetShot(n => n + 1)}
        />
      )}
      {mode === 'orbit' && !furnOpen && pick && pickSlab && (() => {
        const header = (
          <SegmentedControl size="xs" fullWidth value={pickWhat} onChange={v => setPickWhat(v as typeof pickWhat)}
            data={[{ value: 'floor', label: t('webVastu.ed.pickFloor') }, { value: 'walls', label: t('webVastu.ed.pickWalls') }, { value: 'outside', label: t('webVastu.ed.pickOutside') }, { value: 'openings', label: t('webVastu.ed.pickOpenings') }]} />
        );
        if (pickWhat === 'openings') return (
          <OpeningsPanel key={`open-${storey}-${pick}`} header={header} roomName={pickSlab.name} upDeg={-model.northDeg}
            sides={roomOpenings(s, storey, pick)} onChange={(side, list) => setOpenings(pick, side, list)} onClose={() => setPick(null)} />
        );
        // Vastu: the zone's element suggests the stone colours (earth SW → yellow / beige, water NE → white / blue…).
        const zr = r?.rooms.find(rm => rm.id === pick), el = zr ? ZONE_ELEMENT[zr.z] : null;
        const suggest = zr && el ? { label: t('webVastu.ed.vastuStone', { zone: zr.z, el: t(`webVastu.doc.el_${el}` as never) }), words: ELEMENT_INFO[el].colours.map(c => c[0].toUpperCase() + c.slice(1)) } : null;
        if (pickWhat === 'floor') return (
          <StonePicker key={`floor-${pick}`} suggest={suggest} header={<Stack gap={8}>{header}<LayingControls value={design.floorLaying?.[pick] ?? null} onChange={l => setLaying(pick, l)} /></Stack>} title={t('webVastu.ed.stoneFor')} roomName={pickSlab.name} current={stoneOf(pick)}
            onPick={f => f.kind !== 'paint' && setStone(pick, f)} onPickAll={f => f.kind !== 'paint' && setStone(null, f)} onClose={() => setPick(null)} />
        );
        const side: WallSide = pickWhat === 'outside' ? { roomId: null, outside: true } : { roomId: pick, outside: false };
        return (
          <StonePicker key={`${pickWhat}-${pick}`} header={header} paint
            title={side.outside ? t('webVastu.ed.finishOuter') : t('webVastu.ed.finishWalls')} roomName={surfaceName(side)}
            current={(side.outside ? design.outerFinish : design.wallFinish?.[pick]) ?? { kind: 'paint', color: side.outside ? WALL_OUTSIDE : WALL_INSIDE, name: '' }}
            onPick={f => setFinish(side, f)} onPickAll={side.outside ? undefined : f => setFinish('all', f)} allLabel={t('webVastu.ed.finishWallsAll')}
            onClose={() => setPick(null)} />
        );
      })()}
      {mode === 'orbit' && !furnOpen && !pick && surface?.kind === 'wall' && (
        <StonePicker
          key={`wall-${surface.side.outside ? 'out' : surface.side.roomId}`}
          paint
          title={surface.side.outside ? t('webVastu.ed.finishOuter') : t('webVastu.ed.finishWalls')}
          roomName={surfaceName(surface.side)}
          current={(surface.side.outside ? design.outerFinish : design.wallFinish?.[surface.side.roomId ?? '']) ?? { kind: 'paint', color: surface.side.outside ? WALL_OUTSIDE : WALL_INSIDE, name: '' }}
          onPick={f => setFinish(surface.side, f)}
          onPickAll={surface.side.outside ? undefined : f => setFinish('all', f)}
          allLabel={t('webVastu.ed.finishWallsAll')}
          onClose={() => setSurface(null)}
        />
      )}
      {rdOpen && !readOnly && !furnOpen && !extOpen && (
        <RoomDesignPanel model={model} storey={storey} design={design} patch={patch} pick={rdPick} onPick={setRdPick} onClose={() => setRdOpen(false)} />
      )}
      {mode === 'orbit' && surface?.kind === 'counter' && (
        <StonePicker
          key="counter"
          title={t('webVastu.ed.finishCounter')}
          roomName={t('webVastu.ed.finishCounterAll')}
          current={design.counterFinish ?? { kind: 'builtin', id: 'absolute-black', name: 'Absolute black granite' }}
          onPick={setCounter}
          onClose={() => setSurface(null)}
        />
      )}
    </div>
  );
}

/** Top-down sketch of the storey with you on it. */
function MiniMap({ st, model, pos }: { st: Storey3D; model: HouseModel; pos: { x: number; z: number; heading: number } | null }) {
  const S = 140, k = S / Math.max(model.W, model.D), X = (x: number) => S / 2 + x * k, Z = (z: number) => S / 2 + z * k;
  return (
    <svg className="vastu-3d-mini" width={S} height={S} viewBox={`0 0 ${S} ${S}`}>
      <rect x={0} y={0} width={S} height={S} rx={8} className="bg" />
      {st.slabs.map((sl, i) => <rect key={i} x={X(sl.x - sl.w / 2)} y={Z(sl.z - sl.d / 2)} width={sl.w * k} height={sl.d * k} className={sl.type === 'open' ? 'open' : 'room'} />)}
      {st.walls.map((w, i) => <line key={i} x1={X(w.x1)} y1={Z(w.z1)} x2={X(w.x2)} y2={Z(w.z2)} className="wall" />)}
      {pos && (
        <g transform={`translate(${X(pos.x)} ${Z(pos.z)}) rotate(${pos.heading})`}>
          <path d="M0 -7 L5 5 L0 2 L-5 5 Z" className="me" />
        </g>
      )}
    </svg>
  );
}
