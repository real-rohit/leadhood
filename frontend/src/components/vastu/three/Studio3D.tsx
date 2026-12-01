'use client';

import { Suspense, useEffect, useMemo, useSyncExternalStore, type ReactNode, type RefObject } from 'react';
import * as THREE from 'three';
import { useFrame, useThree, type RootState, type ThreeEvent } from '@react-three/fiber';
import { useGLTF } from '@react-three/drei';
import { FURNITURE, WALL_H, furnitureDef, type FurnitureItem } from '../lib';
import { REAL_MODELS, realModelUrl, type RealModelId } from '../lib/furnitureModels';
import { itemOf } from '../lib/studio';
import { FurnitureMesh } from './Furniture3D';
import { realModelsAllowed } from './RealFurniture';

// Interior Design studio in the 3D view: library pieces drawn from their real model, the drop ghost, the selection
// outline and rotate ring, a tiny store for what is being dragged (only the live layer re-renders while the pointer
// moves) and a floor picker that turns a screen point into a spot on the storey's floor without allocating.

const D2R = Math.PI / 180;
// Selection and ghost colours (3D materials, not app UI).
const COL = { select: 0xf08c2e, ring: 0xffffff, fallback: 0xd8d2c8 };
const NO_RAY = () => null;
const NOOP = () => {};
/** A click on a piece is its own: it must not fall through to the floor under it (which would deselect). */
const OWN_CLICK = (e: ThreeEvent<MouseEvent>) => e.stopPropagation();
// Shared unit geometries, scaled per piece (no geometry per object or per frame).
const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);
const UNIT_EDGES = new THREE.EdgesGeometry(UNIT_BOX);
const ARROW = new THREE.ConeGeometry(0.12, 0.28, 3);
const KNOB = new THREE.SphereGeometry(0.11, 20, 12);

/** Model frame turn: `rot` is measured from the plan's up side (-z); models face +z. */
const yawOf = (rot: number) => (180 - rot) * D2R;

/** The real model of a library piece, scaled to its saved size; `tint` recolours it (a copy of its materials). */
function RealPiece({ id, size, tint }: { id: RealModelId; size: { w: number; d: number; h: number }; tint: number | null }) {
  const m = REAL_MODELS[id];
  const { scene } = useGLTF(realModelUrl(id));
  const { obj, owned } = useMemo(() => {
    const c = scene.clone(true), made: THREE.Material[] = [];
    c.traverse(o => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.castShadow = true; mesh.receiveShadow = true;
      if (tint == null) return;
      const tinted = (mt: THREE.Material) => {
        const k = mt.clone() as THREE.MeshStandardMaterial;
        k.color?.setHex(tint);
        made.push(k);
        return k;
      };
      mesh.material = Array.isArray(mesh.material) ? mesh.material.map(tinted) : tinted(mesh.material);
    });
    return { obj: c, owned: made };
  }, [scene, tint]);
  useEffect(() => () => owned.forEach(mt => mt.dispose()), [owned]);
  return (
    <group scale={[size.w / m.w, size.h / m.h, size.d / m.d]}>
      <primitive object={obj} rotation={[0, m.yaw * D2R, 0]} dispose={null} />
    </group>
  );
}

/** A plain box of the piece's size while its model loads. */
function LoadingBox({ size }: { size: { w: number; d: number; h: number } }) {
  return (
    <mesh geometry={UNIT_BOX} position={[0, size.h / 2, 0]} scale={[size.w, size.h, size.d]} raycast={NO_RAY}>
      <meshStandardMaterial color={COL.fallback} transparent opacity={0.5} />
    </mesh>
  );
}

type Grab = (e: ThreeEvent<PointerEvent>) => void;

/**
 * Any placed object: a library piece with a real model (loaded only when placed, on a capable GPU), else the
 * built-in / photo-made model of Furniture3D raised to the object's own lift.
 */
export function Piece({ it, y, top, upper, real, onGrab }: {
  it: FurnitureItem; y: number; top?: { tex: THREE.Texture; repeatM: number } | null; upper: boolean; real: boolean; onGrab?: Grab;
}) {
  const gl = useThree(st => st.gl);
  const c = it.item ? itemOf(it) : null, def = furnitureDef(it);
  if (c?.model && !it.custom && realModelsAllowed(gl)) {
    const size = { w: def.w, d: def.d, h: def.h };
    return (
      <group position={[it.x, y + def.lift, it.z]} rotation={[0, yawOf(it.rot), 0]} onPointerDown={onGrab} onClick={onGrab ? OWN_CLICK : undefined}>
        <Suspense fallback={<LoadingBox size={size} />}>
          <RealPiece id={c.model} size={size} tint={it.tint ?? null} />
        </Suspense>
      </group>
    );
  }
  // Furniture3D lifts by its kind (or a photo model's wall); add the hand-set lift on top.
  const own = it.custom ? (it.custom.wall ? 1.0 : 0) : FURNITURE[it.kind]?.lift ?? 0;
  return (
    <FurnitureMesh it={it} y={y + def.lift - own} selected={false} tint={it.tint ?? undefined} top={top} upper={upper} real={real} onGrab={onGrab} onClick={onGrab ? NOOP : undefined} />
  );
}

/** Outline of the selected object and a soft plate under it. */
export function Outline({ it, y }: { it: FurnitureItem; y: number }) {
  const d = furnitureDef(it), pad = 0.04;
  return (
    <group position={[it.x, y, it.z]} rotation={[0, yawOf(it.rot), 0]}>
      <lineSegments geometry={UNIT_EDGES} position={[0, d.lift + d.h / 2, 0]} scale={[d.w + pad, d.h + pad, d.d + pad]} raycast={NO_RAY}>
        <lineBasicMaterial color={COL.select} depthTest={false} transparent opacity={0.95} />
      </lineSegments>
      <mesh geometry={UNIT_BOX} position={[0, 0.006, 0]} scale={[d.w + 0.2, 0.004, d.d + 0.2]} raycast={NO_RAY}>
        <meshBasicMaterial color={COL.select} transparent opacity={0.28} depthWrite={false} />
      </mesh>
    </group>
  );
}

/** Where a piece will go: a see-through box of its size with an arrow at its front, coloured by `color`. */
export function Ghost({ it, y, color }: { it: FurnitureItem; y: number; color: number }) {
  const d = furnitureDef(it);
  return (
    <group position={[it.x, y, it.z]} rotation={[0, yawOf(it.rot), 0]}>
      <mesh geometry={UNIT_BOX} position={[0, d.lift + d.h / 2, 0]} scale={[d.w, Math.max(d.h, 0.02), d.d]} raycast={NO_RAY}>
        <meshBasicMaterial color={color} transparent opacity={0.28} depthWrite={false} />
      </mesh>
      <lineSegments geometry={UNIT_EDGES} position={[0, d.lift + d.h / 2, 0]} scale={[d.w, Math.max(d.h, 0.02), d.d]} raycast={NO_RAY}>
        <lineBasicMaterial color={color} />
      </lineSegments>
      <mesh geometry={ARROW} position={[0, 0.02, d.d / 2 + 0.18]} rotation={[Math.PI / 2, 0, 0]} raycast={NO_RAY}>
        <meshBasicMaterial color={color} />
      </mesh>
    </group>
  );
}

/** A ring on the floor round the selected object with a knob at its front: drag the knob to turn it. */
export function RotateRing({ it, y, onGrab }: { it: FurnitureItem; y: number; onGrab: Grab }) {
  const d = furnitureDef(it), r = Math.hypot(d.w, d.d) / 2 + 0.25;
  const ring = useMemo(() => new THREE.RingGeometry(r - 0.018, r + 0.018, 64), [r]);
  useEffect(() => () => ring.dispose(), [ring]);
  const a = it.rot * D2R; // front direction on the plan: (sin, -cos)
  return (
    <group position={[it.x, y + 0.015, it.z]}>
      <mesh geometry={ring} rotation={[-Math.PI / 2, 0, 0]} raycast={NO_RAY}>
        <meshBasicMaterial color={COL.ring} transparent opacity={0.7} depthWrite={false} />
      </mesh>
      <mesh geometry={KNOB} position={[Math.sin(a) * r, 0.1, -Math.cos(a) * r]} onPointerDown={onGrab}
        onPointerOver={() => { document.body.style.cursor = 'grab'; }} onPointerOut={() => { document.body.style.cursor = ''; }}>
        <meshBasicMaterial color={COL.select} />
      </mesh>
    </group>
  );
}

// ---------- live drag state ----------

/** What follows the pointer: a piece being dropped or moved, and the ghost's colour. */
export type Live = { it: FurnitureItem; color: number; piece: boolean } | null;

export interface LiveStore { get: () => Live; set: (v: Live) => void; sub: (f: () => void) => () => void }

export function liveStore(): LiveStore {
  let v: Live = null;
  const subs = new Set<() => void>();
  return {
    get: () => v,
    set: n => { if (n === v) return; v = n; subs.forEach(f => f()); },
    sub: f => { subs.add(f); return () => { subs.delete(f); }; },
  };
}

/** Draws only the live ghost (and the moving piece), so the house does not re-render while dragging. */
export function LiveLayer({ store, y, piece }: { store: LiveStore; y: number; piece: (it: FurnitureItem) => ReactNode }) {
  const live = useSyncExternalStore(store.sub, store.get, store.get);
  if (!live) return null;
  return (
    <>
      {live.piece && piece(live.it)}
      <Ghost it={live.it} y={y} color={live.color} />
    </>
  );
}

// ---------- screen point → floor ----------

/**
 * Screen point → spot on the floor at height `y`, through the R3F camera. `scene` raycasts the house first: a hit
 * on a wall is pulled back towards the camera (the piece goes against that wall), a hit on furniture uses the spot
 * under it. Results come back in one reused vector — read x / z at once.
 */
export class FloorPicker {
  private get: (() => RootState) | null = null;
  private ray = new THREE.Raycaster();
  private ndc = new THREE.Vector2();
  private plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private out = new THREE.Vector3();
  private n = new THREE.Vector3();
  private hits: THREE.Intersection[] = [];

  attach(get: (() => RootState) | null) { this.get = get; }

  /** Is the point over the 3D canvas? */
  over(cx: number, cy: number): boolean {
    const r = this.get?.().gl.domElement.getBoundingClientRect();
    return !!r && cx >= r.left && cx <= r.right && cy >= r.top && cy <= r.bottom;
  }

  private aim(cx: number, cy: number): boolean {
    const st = this.get?.();
    if (!st) return false;
    const r = st.gl.domElement.getBoundingClientRect();
    if (!r.width || !r.height) return false;
    this.ndc.set(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
    this.ray.setFromCamera(this.ndc, st.camera);
    return true;
  }

  floor(cx: number, cy: number, y: number): THREE.Vector3 | null {
    if (!this.aim(cx, cy)) return null;
    this.plane.constant = -y;
    return this.ray.ray.intersectPlane(this.plane, this.out);
  }

  scene(cx: number, cy: number, y: number, root: THREE.Object3D | null): THREE.Vector3 | null {
    if (!this.aim(cx, cy)) return null;
    if (root) {
      this.hits.length = 0;
      this.ray.intersectObject(root, true, this.hits);
      for (const h of this.hits) {
        if (h.point.y < y - 0.05 || h.point.y > y + WALL_H + 0.1 || !h.face) continue;
        this.n.copy(h.face.normal).transformDirection(h.object.matrixWorld);
        this.out.copy(h.point);
        if (Math.abs(this.n.y) < 0.5) {
          // a wall: step back towards the camera so the spot is inside the room in front of it
          const d = this.ray.ray.direction, k = Math.hypot(d.x, d.z) || 1;
          this.out.x -= (d.x / k) * 0.15; this.out.z -= (d.z / k) * 0.15;
        }
        this.out.y = y;
        return this.out;
      }
    }
    this.plane.constant = -y;
    return this.ray.ray.intersectPlane(this.plane, this.out);
  }
}

/** Hands the R3F state to a FloorPicker (mounted inside the Canvas). */
export function PickerBridge({ picker }: { picker: FloorPicker }) {
  const get = useThree(st => st.get);
  useEffect(() => { picker.attach(get); return () => picker.attach(null); }, [get, picker]);
  return null;
}

/**
 * Keeps a page element (outside the canvas) over a 3D point: projected every frame and written straight to its
 * style, so the floating bar follows the camera without re-rendering anything. Hidden when the point is behind you.
 */
export function ScreenAnchor({ anchorRef, x, y, z }: { anchorRef: RefObject<HTMLElement | null>; x: number; y: number; z: number }) {
  const v = useMemo(() => new THREE.Vector3(), []);
  useFrame(st => {
    const node = anchorRef.current;
    if (!node) return;
    v.set(x, y, z).project(st.camera);
    const off = v.z > 1 || Math.abs(v.x) > 1.2 || Math.abs(v.y) > 1.2;
    node.style.visibility = off ? 'hidden' : 'visible';
    if (!off) node.style.transform = `translate(${((v.x + 1) / 2) * st.size.width}px, ${((1 - v.y) / 2) * st.size.height}px)`;
  });
  return null;
}
