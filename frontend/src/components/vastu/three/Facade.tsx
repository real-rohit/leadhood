'use client';

import { useMemo } from 'react';
import * as THREE from 'three';
import { FACADE_STONE_BUILTIN, facadeParts, type FacadeSpec, type House3D, type StoneRef } from '../lib';
import { PANEL_H, PANEL_W, PLASTER_M, builtinTexture, panelTexture, plasterTexture, stoneLook } from './stones';

const COLOR = { glass: 0x2a3a46, frame: 0x22252a, paving: 0x6d7074, plant: 0x3f7d3a, pot: 0x5a5d61, light: 0xfff2c8 };

/**
 * The front design from a photo ("make it like this photo") on the 3D house: projecting frames, balconies with
 * railings, louvers, towers, overhangs with wooden soffits, stone cladding, big glass and front paving.
 */
export function Facade({ model, spec }: { model: House3D; spec: FacadeSpec }) {
  const parts = useMemo(() => facadeParts(model, spec), [model, spec]);
  const mats = useMemo(() => {
    const made = new Map<string, THREE.Material>();
    const get = (k: string, make: () => THREE.Material) => { if (!made.has(k)) made.set(k, make()); return made.get(k)!; };
    const tiled = (id: string, w: number, h: number, rough: number) => {
      const t = builtinTexture(id).clone();
      const look = stoneLook({ kind: 'builtin', id, name: '' } as StoneRef);
      t.repeat.set(Math.max(w, 0.2) / look.repeatM, Math.max(h, 0.2) / look.repeatM);
      t.needsUpdate = true;
      return new THREE.MeshStandardMaterial({ map: t, roughness: rough });
    };
    return parts.map(p => {
      switch (p.m) {
        case 'plaster': {
          // the plaster grain keeps its size: sizes rounded to 25 cm, the larger face sets the repeat
          const a = Math.round(Math.max(p.w, p.d) * 4) / 4, b = Math.round(p.h * 4) / 4;
          return get(`plaster${a}x${b}`, () => {
            const t = plasterTexture().clone();
            t.repeat.set(Math.max(a, 0.25) / PLASTER_M, Math.max(b, 0.25) / PLASTER_M); t.needsUpdate = true;
            return new THREE.MeshStandardMaterial({ color: spec.plaster, map: t, bumpMap: t, bumpScale: 0.35, roughness: 0.88 });
          });
        }
        case 'accent': return get('accent', () => new THREE.MeshStandardMaterial({ color: spec.accent, roughness: 0.4, metalness: 0.5 }));
        case 'tower': {
          const a = Math.round(Math.max(p.w, p.d) * 2) / 2, b = Math.round(p.h * 2) / 2;
          return get(`tower${p.color}${a}x${b}`, () => {
            const t = panelTexture().clone();
            t.repeat.set(Math.max(a, 0.5) / PANEL_W, Math.max(b, 0.5) / PANEL_H); t.needsUpdate = true;
            return new THREE.MeshStandardMaterial({ color: p.color ?? spec.accent, map: t, roughness: 0.45, metalness: 0.25 });
          });
        }
        case 'wood': return get(`wood${p.w.toFixed(1)}`, () => { const m = tiled('wood', p.w, p.d, 0.55) as THREE.MeshStandardMaterial; m.color = new THREE.Color(spec.wood); return m; });
        case 'glass': return get('glass', () => new THREE.MeshStandardMaterial({ color: COLOR.glass, roughness: 0.05, metalness: 0.6, transparent: true, opacity: 0.55 }));
        case 'frame': return get('frame', () => new THREE.MeshStandardMaterial({ color: COLOR.frame, roughness: 0.4, metalness: 0.4 }));
        case 'paving': return get(`paving${p.w.toFixed(0)}`, () => tiled('kota', p.w, p.d, 0.8));
        case 'plant': return get('plant', () => new THREE.MeshStandardMaterial({ color: COLOR.plant, roughness: 0.9 }));
        case 'pot': return get('pot', () => new THREE.MeshStandardMaterial({ color: COLOR.pot, roughness: 0.7 }));
        case 'light': return get('light', () => new THREE.MeshStandardMaterial({ color: COLOR.light, emissive: COLOR.light, emissiveIntensity: 2 }));
        case 'stone': {
          const id = (p.stone && FACADE_STONE_BUILTIN[p.stone]) || 'botticino';
          const sand = p.stone === 'sandstone';
          return get(`stone${p.stone}${p.w.toFixed(1)}x${p.h.toFixed(1)}`, () => {
            const m = tiled(id, p.w, p.h, 0.6) as THREE.MeshStandardMaterial;
            if (sand) m.color = new THREE.Color(0xd9c29a);
            return m;
          });
        }
      }
    });
  }, [parts, spec.plaster, spec.accent, spec.wood]);
  return (
    <group>
      {parts.map((p, i) => (
        <mesh key={i} position={[p.x, p.y, p.z]} material={mats[i]} castShadow={p.m !== 'glass' && p.m !== 'light'} receiveShadow>
          <boxGeometry args={[p.w, p.h, p.d]} />
        </mesh>
      ))}
    </group>
  );
}
