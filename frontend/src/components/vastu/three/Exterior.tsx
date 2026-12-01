'use client';

import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { PLASTER_M, plasterTexture } from './stones';
import {
  BALCONY_RAIL_H, BOUNDARY_H, ROOF_PARAPET_H, SLAB_M, balconyRails, boundaryPieces, gateSpot, hipRoof, poolSpot, roofBox, treeSpots,
  type GateSpot, type House3D, type HouseExterior, type RailRun,
} from '../lib';

// Exterior colours (3D materials, not app UI).
const C = {
  wall: 0xd9ccb4, cap: 0xeee6d8, pillar: 0xcfc2a8, roof: 0xd8d2c6, tile: 0xb5523b, gate: 0x2e3135,
  trunk: 0x6b4a2f, leaf: 0x3f7d3a, leafLight: 0x5d9a48, shrub: 0x4f8a3c, water: 0x4fb3d9, coping: 0xe4ddd0, steel: 0xc9cdd2, glass: 0xbfe0ee,
};
const PARAPET_T = 0.15, EAVES = 0.45;

const Box = ({ p, s, c, r = 0.85, m = 0, rot, shadow = true }: { p: [number, number, number]; s: [number, number, number]; c: number; r?: number; m?: number; rot?: [number, number, number]; shadow?: boolean }) => (
  <mesh position={p} rotation={rot ?? [0, 0, 0]} castShadow={shadow} receiveShadow>
    <boxGeometry args={s} />
    <meshStandardMaterial color={c} roughness={r} metalness={m} />
  </mesh>
);

/** A plastered box: the plaster grain keeps one size whatever the box's size. */
const PlasterBox = ({ p, s, c }: { p: [number, number, number]; s: [number, number, number]; c: number }) => {
  const tex = useMemo(() => {
    const t = plasterTexture().clone();
    t.repeat.set(Math.max(s[0], s[2]) / PLASTER_M, s[1] / PLASTER_M);
    t.needsUpdate = true;
    return t;
  }, [s]);
  return (
    <mesh position={p} castShadow receiveShadow>
      <boxGeometry args={s} />
      <meshStandardMaterial color={c} map={tex} bumpMap={tex} bumpScale={0.35} roughness={0.92} />
    </mesh>
  );
};

/** Leaf masses of a tree crown: a few lumpy balls round the middle, mixed greens (seeded, so a tree stays put). */
function crownBlobs(r: number, seed: number) {
  let k = seed + 1;
  const rnd = () => { k = (k * 16807) % 2147483647; return k / 2147483647; };
  return Array.from({ length: 6 }, (_, i) => {
    const g = new THREE.IcosahedronGeometry(r * (0.45 + rnd() * 0.3), 2);
    const pos = g.attributes.position;
    for (let v = 0; v < pos.count; v++) {
      const f = 0.82 + rnd() * 0.3;
      pos.setXYZ(v, pos.getX(v) * f, pos.getY(v) * f * 0.85, pos.getZ(v) * f);
    }
    g.computeVertexNormals();
    const a = (i / 6) * Math.PI * 2 + rnd(), d = i === 0 ? 0 : r * 0.45;
    return { g, p: [Math.cos(a) * d, (rnd() - 0.3) * r * 0.5, Math.sin(a) * d] as [number, number, number], c: LEAVES[Math.floor(rnd() * LEAVES.length)] };
  });
}

/** A tree crown as overlapping leaf masses. */
function Crown({ r, seed }: { r: number; seed: number }) {
  const blobs = useMemo(() => crownBlobs(r, seed), [r, seed]);
  return <>{blobs.map((b, i) => <mesh key={i} geometry={b.g} position={b.p} castShadow receiveShadow><meshStandardMaterial color={b.c} roughness={0.9} flatShading /></mesh>)}</>;
}
const LEAVES = [0x3f7a35, 0x4f8a3c, 0x2f6a2c, 0x5d9a48, 0x467e3a];

/** Roof over the top storey: a flat slab (with a parapet) or a clay-tile hip roof. */
function Roof({ model, ext }: { model: House3D; ext: HouseExterior }) {
  const rb = useMemo(() => roofBox(model), [model]);
  const geo = useMemo(() => {
    if (!rb || ext.roof !== 'sloped') return null;
    const w = rb.w + 2 * EAVES, d = rb.d + 2 * EAVES, { positions, indices } = hipRoof(w, d, (Math.min(w, d) / 2) * 0.5);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    g.setIndex(indices);
    // Flat-shaded faces: every triangle gets its own corners, so the hips read as edges.
    const flat = g.toNonIndexed();
    flat.computeVertexNormals();
    g.dispose();
    return flat;
  }, [rb, ext.roof]);
  useEffect(() => () => geo?.dispose(), [geo]);
  if (!rb) return null;
  const top = rb.y + SLAB_M;
  return (
    <group>
      <Box p={[rb.x, rb.y + SLAB_M / 2, rb.z]} s={[rb.w, SLAB_M, rb.d]} c={C.roof} />
      {ext.roof === 'flat' && ext.parapet && (<>
        <Box p={[rb.x, top + ROOF_PARAPET_H / 2, rb.z - rb.d / 2 + PARAPET_T / 2]} s={[rb.w, ROOF_PARAPET_H, PARAPET_T]} c={C.wall} />
        <Box p={[rb.x, top + ROOF_PARAPET_H / 2, rb.z + rb.d / 2 - PARAPET_T / 2]} s={[rb.w, ROOF_PARAPET_H, PARAPET_T]} c={C.wall} />
        <Box p={[rb.x - rb.w / 2 + PARAPET_T / 2, top + ROOF_PARAPET_H / 2, rb.z]} s={[PARAPET_T, ROOF_PARAPET_H, rb.d - 2 * PARAPET_T]} c={C.wall} />
        <Box p={[rb.x + rb.w / 2 - PARAPET_T / 2, top + ROOF_PARAPET_H / 2, rb.z]} s={[PARAPET_T, ROOF_PARAPET_H, rb.d - 2 * PARAPET_T]} c={C.wall} />
      </>)}
      {geo && (
        <mesh geometry={geo} position={[rb.x, top, rb.z]} castShadow receiveShadow>
          <meshStandardMaterial color={C.tile} roughness={0.75} side={THREE.DoubleSide} />
        </mesh>
      )}
    </group>
  );
}

/** Metal gate: a pillar each side and two leaves of vertical bars, closed. */
function Gate({ g, night }: { g: GateSpot; night: boolean }) {
  const leaf = g.width / 2 - 0.04, bars = Math.max(2, Math.floor(leaf / 0.12)), H = 1.4;
  // Built along local x, then turned so it runs along the plot edge.
  return (
    <group position={[g.x, 0, g.z]} rotation={[0, g.alongX ? 0 : Math.PI / 2, 0]}>
      {[-1, 1].map(s => (
        <group key={s}>
          <Box p={[s * (g.width / 2 + 0.2), (BOUNDARY_H + 0.3) / 2, 0]} s={[0.4, BOUNDARY_H + 0.3, 0.4]} c={C.pillar} />
          {/* Gate lamp on each pillar: a frosted globe that glows warm at night. */}
          <mesh position={[s * (g.width / 2 + 0.2), BOUNDARY_H + 0.5, 0]}>
            <sphereGeometry args={[0.16, 16, 12]} />
            <meshStandardMaterial color={0xfff4e0} roughness={0.3} emissive={0xffc77a} emissiveIntensity={night ? 4 : 0} />
          </mesh>
          {night && <pointLight position={[s * (g.width / 2 + 0.2), BOUNDARY_H + 0.5, 0.3]} color={0xffc77a} intensity={6} distance={7} decay={1.8} />}
          <group position={[s * (leaf / 2 + 0.02), 0, 0]}>
            <Box p={[0, 0.12, 0]} s={[leaf, 0.05, 0.05]} c={C.gate} r={0.4} m={0.7} />
            <Box p={[0, H, 0]} s={[leaf, 0.05, 0.05]} c={C.gate} r={0.4} m={0.7} />
            {Array.from({ length: bars }, (_, i) => (
              <Box key={i} p={[-leaf / 2 + (i + 0.5) * (leaf / bars), (H + 0.12) / 2, 0]} s={[0.025, H - 0.12, 0.025]} c={C.gate} r={0.4} m={0.7} shadow={false} />
            ))}
          </group>
        </group>
      ))}
    </group>
  );
}

/** A railing run along a balcony edge: glass panels or steel bars, 1 m high. */
function Rail({ run, kind }: { run: RailRun; kind: 'glass' | 'steel' }) {
  const L = Math.hypot(run.x2 - run.x1, run.z2 - run.z1), ang = Math.atan2(-(run.z2 - run.z1), run.x2 - run.x1);
  const posts = Math.max(2, Math.ceil(L / (kind === 'glass' ? 1.2 : 1.0)) + 1), H = BALCONY_RAIL_H;
  return (
    <group position={[(run.x1 + run.x2) / 2, run.y, (run.z1 + run.z2) / 2]} rotation={[0, ang, 0]}>
      <Box p={[0, H, 0]} s={[L, 0.05, 0.06]} c={C.steel} r={0.3} m={0.8} />
      {Array.from({ length: posts }, (_, i) => (
        <Box key={i} p={[-L / 2 + (i * L) / (posts - 1), H / 2, 0]} s={[0.04, H, 0.04]} c={C.steel} r={0.3} m={0.8} shadow={false} />
      ))}
      {kind === 'glass'
        ? (
          <mesh position={[0, (H - 0.05) / 2 + 0.05, 0]}>
            <boxGeometry args={[L - 0.04, H - 0.1, 0.012]} />
            <meshStandardMaterial color={C.glass} transparent opacity={0.3} roughness={0.05} metalness={0.2} />
          </mesh>
        )
        : [0.35, 0.65].map(f => <Box key={f} p={[0, H * f, 0]} s={[L, 0.03, 0.03]} c={C.steel} r={0.3} m={0.8} shadow={false} />)}
    </group>
  );
}

/**
 * The outside of the house: roof (`roof` = shown, the full elevation view), boundary wall and gate, garden trees,
 * pool and balcony railings of the storeys below `upTo`.
 */
export function Exterior({ model, ext, upTo, roof, night = false }: { model: House3D; ext: HouseExterior; upTo: number; roof: boolean; night?: boolean }) {
  const gate = useMemo(() => (ext.boundary && ext.gate ? gateSpot(model) : null), [model, ext.boundary, ext.gate]);
  const walls = useMemo(() => (ext.boundary ? boundaryPieces(model, gate) : []), [model, ext.boundary, gate]);
  const pool = useMemo(() => (ext.pool ? poolSpot(model) : null), [model, ext.pool]);
  const trees = useMemo(() => (ext.garden ? treeSpots(model, pool) : []), [model, ext.garden, pool]);
  const rails = useMemo(() => balconyRails(model), [model]);
  return (
    <group>
      {roof && <Roof model={model} ext={ext} />}
      {walls.map((b, i) => (
        <group key={`w${i}`}>
          <PlasterBox p={[b.x, BOUNDARY_H / 2, b.z]} s={[b.w, BOUNDARY_H, b.d]} c={C.wall} />
          <Box p={[b.x, BOUNDARY_H + 0.03, b.z]} s={[b.w + (b.w > b.d ? 0 : 0.06), 0.06, b.d + (b.d > b.w ? 0 : 0.06)]} c={C.cap} shadow={false} />
          {/* Pillars every ~3 m with a cap, as on Indian compound walls. */}
          {Array.from({ length: Math.floor(Math.max(b.w, b.d) / 3) + 1 }, (_, k) => {
            const along = b.w > b.d, L = Math.max(b.w, b.d), count = Math.floor(L / 3) + 1, t = count > 1 ? -L / 2 + (L * k) / (count - 1) : 0;
            const px = along ? b.x + t : b.x, pz = along ? b.z : b.z + t;
            return (
              <group key={k}>
                <PlasterBox p={[px, (BOUNDARY_H + 0.15) / 2, pz]} s={[0.32, BOUNDARY_H + 0.15, 0.32]} c={C.pillar} />
                <Box p={[px, BOUNDARY_H + 0.2, pz]} s={[0.4, 0.08, 0.4]} c={C.cap} shadow={false} />
              </group>
            );
          })}
        </group>
      ))}
      {gate && <Gate g={gate} night={night} />}
      {trees.map((t, i) => t.kind === 'tree'
        ? (
          <group key={`t${i}`} position={[t.x, 0, t.z]}>
            <mesh position={[0, 0.8 + t.size * 0.4, 0]} castShadow>
              <cylinderGeometry args={[0.1, 0.14, 1.6 + t.size * 0.8, 8]} />
              <meshStandardMaterial color={C.trunk} roughness={0.9} />
            </mesh>
            <group position={[0, 2.2 + t.size * 0.8, 0]}>
              <Crown r={0.9 + t.size * 0.4} seed={i * 7919} />
            </group>
          </group>
        )
        : (
          <mesh key={`t${i}`} position={[t.x, 0.35 + t.size * 0.1, t.z]} scale={[1, 0.8, 1]} castShadow>
            <sphereGeometry args={[0.45 + t.size * 0.15, 10, 8]} />
            <meshStandardMaterial color={C.shrub} roughness={0.95} />
          </mesh>
        ))}
      {pool && (
        <group>
          <mesh position={[pool.x, 0.02, pool.z]} receiveShadow>
            <boxGeometry args={[pool.w, 0.04, pool.d]} />
            <meshStandardMaterial color={C.water} transparent opacity={0.85} roughness={0.08} metalness={0.1} />
          </mesh>
          <Box p={[pool.x, 0.05, pool.z - pool.d / 2 - 0.15]} s={[pool.w + 0.6, 0.1, 0.3]} c={C.coping} shadow={false} />
          <Box p={[pool.x, 0.05, pool.z + pool.d / 2 + 0.15]} s={[pool.w + 0.6, 0.1, 0.3]} c={C.coping} shadow={false} />
          <Box p={[pool.x - pool.w / 2 - 0.15, 0.05, pool.z]} s={[0.3, 0.1, pool.d]} c={C.coping} shadow={false} />
          <Box p={[pool.x + pool.w / 2 + 0.15, 0.05, pool.z]} s={[0.3, 0.1, pool.d]} c={C.coping} shadow={false} />
        </group>
      )}
      {ext.balconyRail !== 'none' && rails.filter(r => r.storey < upTo).map((r, i) => <Rail key={`r${i}`} run={r} kind={ext.balconyRail as 'glass' | 'steel'} />)}
    </group>
  );
}
