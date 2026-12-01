'use client';

import { useMemo } from 'react';
import * as THREE from 'three';
import { useGLTF } from '@react-three/drei';
import { REAL_MODELS, REAL_SETS, partPosition, partScale, realModelUrl, type RealPart } from '../lib/furnitureModels';
import type { FurnitureKind } from '../lib';

// Real (NVIDIA) furniture in the 3D walk: GLB models from lib/furnitureModels.ts, loaded only for the storey you walk
// on, scaled into the kind's footprint. Render inside <Suspense> with the built-in model as the fallback.

const D2R = Math.PI / 180;

let allowed: boolean | null = null;
/**
 * Real models only on a capable GPU: WebGL2 with big textures; on touch devices also enough cores and memory.
 * Weak phones keep the light procedural models.
 */
export function realModelsAllowed(gl: THREE.WebGLRenderer): boolean {
  if (allowed == null) {
    const nav = typeof navigator !== 'undefined' ? (navigator as Navigator & { deviceMemory?: number }) : null;
    const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
    const cores = nav?.hardwareConcurrency ?? 4, memory = nav?.deviceMemory ?? 4;
    allowed = gl.capabilities.isWebGL2 && gl.capabilities.maxTextureSize >= 4096 && (!coarse || (cores >= 6 && memory >= 4));
  }
  return allowed;
}

/** Does this kind have a real model set? */
export const hasRealSet = (kind: FurnitureKind) => !!REAL_SETS[kind];

/** What the built-in model should still draw next to the real set ('all', 'upper' only, or nothing). */
export const realKeep = (kind: FurnitureKind) => REAL_SETS[kind]?.keep ?? null;

/** Start loading every model of these kinds (the storey you are about to walk). */
export function preloadReal(kinds: Iterable<FurnitureKind>) {
  const ids = new Set<string>();
  for (const k of kinds) for (const p of REAL_SETS[k]?.parts ?? []) ids.add(p.model);
  for (const id of ids) useGLTF.preload(realModelUrl(id as RealPart['model']));
}

function Part({ part, lift }: { part: RealPart; lift: number }) {
  const m = REAL_MODELS[part.model];
  const { scene } = useGLTF(realModelUrl(part.model));
  // A copy per placed object (materials and geometry stay shared with the cache).
  const obj = useMemo(() => {
    const c = scene.clone(true);
    c.traverse(o => { if ((o as THREE.Mesh).isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    return c;
  }, [scene]);
  const [x, y, z] = partPosition(part);
  return (
    <group position={[x, y - lift, z]} rotation={[0, (part.rot ?? 0) * D2R, 0]} scale={partScale(part)}>
      <primitive object={obj} rotation={[0, m.yaw * D2R, 0]} dispose={null} />
    </group>
  );
}

/** The real models of a kind, in its frame (front +z); `lift` = how high the frame already sits (wall items). */
export function RealSetModel({ kind, lift }: { kind: FurnitureKind; lift: number }) {
  const set = REAL_SETS[kind];
  if (!set) return null;
  preloadReal([kind]); // every part starts loading at once, not one after another as each suspends
  return set.parts.map((p, i) => <Part key={i} part={p} lift={lift} />);
}
