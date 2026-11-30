'use client';

import { useMemo } from 'react';
import * as THREE from 'three';
import { Html } from '@react-three/drei';
import { Z16, ZONE_ELEMENT, type Element } from '../lib';

// Element tints of the zone overlay (3D materials, not app UI).
const TINT: Record<Element, number> = { water: 0x3b82f6, air: 0x22c55e, fire: 0xef4444, earth: 0xeab308, space: 0xa855f7 };

type Props = {
  /** Scene direction of a compass bearing (degrees from true north). */
  dir: (bearing: number) => THREE.Vector3;
  /** Built area of the storey (centre and size, metres): the zones spread from its centre. */
  box: { x: number; z: number; w: number; d: number };
  /** Height to lay the overlay at (just above the floor). */
  y: number;
};

/**
 * The 16 vastu zones laid on the floor of the storey: a wedge per zone tinted by its element (water N / NE,
 * air E / NW, fire SE / S, earth SW, space W), clipped to the built area, with its name at the edge; the
 * Brahmasthan (centre ninth) glows.
 */
export function VastuZones3D({ dir, box, y }: Props) {
  const wedges = useMemo(() => {
    const hx = box.w / 2, hz = box.d / 2;
    // Distance from the centre to the built area's edge along a direction.
    const reach = (v: THREE.Vector3) => Math.min(Math.abs(v.x) > 1e-6 ? hx / Math.abs(v.x) : Infinity, Math.abs(v.z) > 1e-6 ? hz / Math.abs(v.z) : Infinity);
    return Z16.map((z, i) => {
      const pts: number[] = [];
      const steps = 6, from = i * 22.5 - 11.25;
      for (let k = 0; k < steps; k++) {
        const a = dir(from + (22.5 * k) / steps), b = dir(from + (22.5 * (k + 1)) / steps);
        pts.push(0, 0, 0, a.x * reach(a), 0, a.z * reach(a), b.x * reach(b), 0, b.z * reach(b));
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
      g.computeVertexNormals();
      const mid = dir(i * 22.5), r = reach(mid) * 0.78;
      return { z, g, color: TINT[ZONE_ELEMENT[z]], label: [mid.x * r, mid.z * r] as [number, number], main: i % 2 === 0 };
    });
  }, [dir, box.w, box.d]);

  return (
    <group position={[box.x, y, box.z]}>
      {wedges.map(w => (
        <group key={w.z}>
          <mesh geometry={w.g} renderOrder={2}>
            <meshBasicMaterial color={w.color} transparent opacity={w.main ? 0.45 : 0.32} toneMapped={false} side={THREE.DoubleSide} depthWrite={false} />
          </mesh>
          <Html position={[w.label[0], 0.05, w.label[1]]} center className={`vastu-3d-zone${w.main ? ' main' : ''}`}>{w.z}</Html>
        </group>
      ))}
      {/* Brahmasthan: the centre ninth, kept open and light. */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.01, 0]} renderOrder={3}>
        <planeGeometry args={[box.w / 3, box.d / 3]} />
        <meshStandardMaterial color={0xfff1c1} emissive={0xffc94a} emissiveIntensity={0.9} transparent opacity={0.55} depthWrite={false} />
      </mesh>
    </group>
  );
}
