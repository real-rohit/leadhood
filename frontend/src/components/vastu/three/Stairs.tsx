'use client';

import { useMemo } from 'react';
import * as THREE from 'three';
import { stairPlan, type Slab3D } from '../lib';

// Stair colours (3D materials, not app UI).
const C = { body: 0xbdb6aa, steel: 0xc9cdd2, parapet: 0xe6dccb };

/**
 * The stair in a staircase room: a dog-leg (or straight) flight up to the next storey with steel railings, treads
 * in the room's floor stone; on the top storey a low parapet round the well. `y` = top of the storey's floor slab.
 */
export function Stairs({ sl, y, above, tex, repeatM }: { sl: Slab3D; y: number; above: boolean; tex: THREE.Texture | null; repeatM: number }) {
  const plan = useMemo(() => stairPlan(sl, above), [sl, above]);
  // One stone texture per tread size (all flight treads share one; the landing has its own).
  const maps = useMemo(() => {
    const made = new Map<string, THREE.Texture>();
    if (!tex) return made;
    for (const b of plan.boxes) {
      if (b.part !== 'tread') continue;
      const k = `${b.w.toFixed(3)}x${b.d.toFixed(3)}`;
      if (made.has(k)) continue;
      const t = tex.clone();
      t.repeat.set(Math.max(b.w, 0.05) / repeatM, Math.max(b.d, 0.05) / repeatM);
      t.needsUpdate = true;
      made.set(k, t);
    }
    return made;
  }, [plan, tex, repeatM]);
  return (
    <group position={[0, y, 0]}>
      {plan.boxes.map((b, i) => {
        const map = b.part === 'tread' ? maps.get(`${b.w.toFixed(3)}x${b.d.toFixed(3)}`) ?? null : null;
        const metal = b.part === 'post' || b.part === 'rail';
        return (
          <mesh key={i} position={[b.x, b.y, b.z]} rotation={b.rot ?? [0, 0, 0]} castShadow={!metal} receiveShadow>
            <boxGeometry args={[b.w, b.h, b.d]} />
            <meshStandardMaterial
              map={map}
              color={map ? 0xffffff : metal ? C.steel : b.part === 'parapet' ? C.parapet : C.body}
              roughness={metal ? 0.3 : b.part === 'tread' ? 0.35 : 0.9}
              metalness={metal ? 0.8 : 0.05}
            />
          </mesh>
        );
      })}
    </group>
  );
}
