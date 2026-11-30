'use client';

import { useMemo } from 'react';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { archDetails, porchOf, type DetailBox, type DetailKind, type House3D } from '../lib';
import { builtinTexture } from './stones';

// Building materials (3D, not app UI): white putty bands, grey RCC, sandstone plinth, black aluminium, granite sills.
const MAT: Record<DetailKind, () => THREE.Material> = {
  pillar: () => new THREE.MeshStandardMaterial({ color: 0xf2eee6, roughness: 0.85 }),
  band: () => new THREE.MeshStandardMaterial({ color: 0xfbf9f4, roughness: 0.7 }),
  chajja: () => new THREE.MeshStandardMaterial({ color: 0xf4f1ea, roughness: 0.8 }),
  plinth: () => {
    const t = builtinTexture('kota').clone();
    t.repeat.set(2, 0.4); t.needsUpdate = true;
    return new THREE.MeshStandardMaterial({ map: t, color: 0xb8ad98, roughness: 0.75 });
  },
  frame: () => new THREE.MeshStandardMaterial({ color: 0x2a2b2e, roughness: 0.35, metalness: 0.6 }),
  sill: () => new THREE.MeshStandardMaterial({ color: 0x1c1c1f, roughness: 0.15, metalness: 0.1 }),
  doorframe: () => new THREE.MeshStandardMaterial({ color: 0xd9c9a8, roughness: 0.5 }),
  skirting: () => new THREE.MeshStandardMaterial({ color: 0x3b3835, roughness: 0.3 }),
  innerframe: () => {
    const t = builtinTexture('wood').clone();
    t.repeat.set(0.3, 1); t.needsUpdate = true;
    return new THREE.MeshStandardMaterial({ map: t, color: 0xb98a5c, roughness: 0.5 });
  },
  innerdoor: () => {
    const t = builtinTexture('wood').clone();
    t.repeat.set(0.5, 1.1); t.needsUpdate = true;
    return new THREE.MeshStandardMaterial({ map: t, color: 0xd9b48a, roughness: 0.45 });
  },
  door: () => {
    const t = builtinTexture('wood').clone();
    t.repeat.set(0.6, 1.2); t.needsUpdate = true;
    return new THREE.MeshStandardMaterial({ map: t, color: 0x9a6a3e, roughness: 0.45 });
  },
};

function merged(items: DetailBox[]): THREE.BufferGeometry | null {
  if (!items.length) return null;
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  return mergeGeometries(items.map(b => {
    const g = new THREE.BoxGeometry(b.w, b.h, b.d);
    q.setFromAxisAngle(up, b.rotY);
    m.compose(new THREE.Vector3(b.x, b.y, b.z), q, new THREE.Vector3(1, 1, 1));
    return g.applyMatrix4(m);
  }), false);
}

/**
 * Night: warm uplights at the foot of the ground-floor pillars on the front (the main door's side), washing the
 * facade with light as on a lit-up house. At most six, nearest the door.
 */
export function FacadeUplights({ model }: { model: House3D }) {
  const lights = useMemo(() => {
    const d = model.door;
    if (!d) return [];
    return archDetails(model)
      .filter(b => b.kind === 'pillar' && b.storey === 0)
      .map(b => ({ b, along: (b.x - d.x) * d.nx + (b.z - d.z) * d.nz, dist: Math.hypot(b.x - d.x, b.z - d.z) }))
      .filter(p => p.along > -0.6)
      .sort((p, q) => p.dist - q.dist)
      .slice(0, 6)
      .map(({ b }) => {
        // The spot's target must be in the scene for its aim to follow it.
        const target = new THREE.Object3D();
        target.position.set(b.x, 4, b.z);
        return { x: b.x + d.nx * 0.45, z: b.z + d.nz * 0.45, target };
      });
  }, [model]);
  return (
    <>
      {lights.map((l, i) => (
        <group key={i}>
          <primitive object={l.target} />
          <spotLight position={[l.x, 0.15, l.z]} target={l.target} angle={0.5} penumbra={0.8} intensity={30} distance={9} decay={1.6} color={0xffc98a} />
          <mesh position={[l.x, 0.06, l.z]}><cylinderGeometry args={[0.07, 0.08, 0.12, 12]} /><meshStandardMaterial color={0x222222} emissive={0xffc98a} emissiveIntensity={2} /></mesh>
        </group>
      ))}
    </>
  );
}

/**
 * Pillars, plinth, floor bands, sunshades, window frames and sills, the main door's frame and wooden door — on the
 * storeys shown. On the storey cut open in the outside view only what is below the cut is drawn.
 */
export function Details({ model, upTo, cutStorey, cut }: { model: House3D; upTo: number; cutStorey: number | null; cut: number | null }) {
  const all = useMemo(() => archDetails(model), [model]);
  const groups = useMemo(() => {
    const shown = all.filter(b => b.storey < upTo).flatMap(b => {
      if (cutStorey == null || cut == null || b.storey !== cutStorey) return [b];
      // Open inner doors would stand up like wall stubs in the cut-away view: only shown at full height.
      if (b.base >= cut || b.kind === 'innerdoor') return [];
      // Pillars and jambs are cut to the cut height, like the walls.
      const top = b.base + b.h;
      if (top <= cut) return [b];
      const h = cut - Math.max(0, b.base);
      return h > 0.05 ? [{ ...b, h, y: b.y - (b.h - h) / 2 }] : [];
    });
    const by = new Map<DetailKind, DetailBox[]>();
    for (const b of shown) by.set(b.kind, [...(by.get(b.kind) ?? []), b]);
    return [...by.entries()].map(([kind, items]) => ({ kind, geo: merged(items), mat: MAT[kind]() }));
  }, [all, upTo, cutStorey, cut]);
  const porch = useMemo(() => porchOf(model), [model]);
  return (
    <group>
      {groups.map(g => g.geo && <mesh key={g.kind} geometry={g.geo} material={g.mat} castShadow receiveShadow />)}
      {porch && cutStorey !== 0 && upTo > 0 && <Portico p={porch} />}
    </group>
  );
}

/** Entrance portico: canopy slab with a band, two round columns with base and capital, granite steps. */
function Portico({ p }: { p: NonNullable<ReturnType<typeof porchOf>> }) {
  const H = p.h;
  return (
    <group>
      <mesh position={[p.x, H + 0.09, p.z]} rotation={[0, p.rotY, 0]} castShadow receiveShadow>
        <boxGeometry args={[p.w, 0.18, p.d]} />
        <meshStandardMaterial color={0xf6f3ec} roughness={0.75} />
      </mesh>
      <mesh position={[p.x + p.nx * 0.02, H + 0.27, p.z + p.nz * 0.02]} rotation={[0, p.rotY, 0]} castShadow>
        <boxGeometry args={[p.w + 0.1, 0.18, p.d + 0.06]} />
        <meshStandardMaterial color={0xe8dcc6} roughness={0.6} />
      </mesh>
      {p.columns.map((c, i) => (
        <group key={i} position={[c.x, 0, c.z]}>
          <mesh position={[0, 0.12, 0]} castShadow receiveShadow><boxGeometry args={[0.42, 0.24, 0.42]} /><meshStandardMaterial color={0xe2d6bf} roughness={0.6} /></mesh>
          <mesh position={[0, H / 2 + 0.12, 0]} castShadow receiveShadow><cylinderGeometry args={[0.13, 0.15, H - 0.24, 24]} /><meshStandardMaterial color={0xf3efe7} roughness={0.5} /></mesh>
          <mesh position={[0, H - 0.06, 0]} castShadow><boxGeometry args={[0.38, 0.12, 0.38]} /><meshStandardMaterial color={0xe2d6bf} roughness={0.6} /></mesh>
        </group>
      ))}
      {p.steps.map((s, i) => (
        <mesh key={i} position={[s.x, s.h / 2, s.z]} rotation={[0, p.rotY, 0]} castShadow receiveShadow>
          <boxGeometry args={[s.w, s.h, s.d]} />
          <meshStandardMaterial color={0x2b2b2e} roughness={0.25} />
        </mesh>
      ))}
    </group>
  );
}
