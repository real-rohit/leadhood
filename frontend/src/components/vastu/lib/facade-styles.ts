// Ready elevation styles (Leadhood only): whole front designs a customer can try in one tap, made of the same parts
// the "make it like a photo" read gives (lib/facade.ts), so no AI call is needed. Floors follow the house.

import type { FacadeSpec } from './facade';

export const FACADE_STYLES = ['modern', 'contemporary', 'villa', 'stone', 'classic', 'minimal'] as const;
export type FacadeStyle = (typeof FACADE_STYLES)[number];

/** 3D material colour as #rrggbb (FacadeSpec stores colours as strings). */
const hex = (n: number) => `#${n.toString(16).padStart(6, '0')}`;

const every = <T,>(floors: number, f: (i: number) => T | null): T[] => Array.from({ length: floors }, (_, i) => f(i)).filter((x): x is T => x != null);

/** The front design of a style for a house of `floors` storeys. */
export function facadeStyle(style: FacadeStyle, floors: number): FacadeSpec {
  const n = Math.max(1, Math.min(6, Math.round(floors)));
  const base: FacadeSpec = {
    floors: n, roof: 'flat', parapet: true, plaster: hex(0xf2efe9), accent: hex(0x2f3236), wood: hex(0x8a5a33),
    cladding: { stone: 'none', where: 'none' }, frames: [], balconies: [], louvers: [], overhangs: [], towers: [], stonePanels: [],
    planters: false, lights: false, glazing: 'normal', gate: 'grill', boundary: 'wall', paving: 'stone', externalStair: false, description: '',
  };
  switch (style) {
    case 'modern': return {
      ...base, description: 'Modern: white box with a dark frame on the upper floor, wood-lined roof overhang, large glass, louvered gate.',
      frames: every(n, i => (i >= 1 ? { floor: i, depth: 0.6, width: 0.7 } : null)),
      overhangs: [{ floor: n - 1, depth: 0.9, soffit: 'wood' }], glazing: 'large', gate: 'louver', boundary: 'louver', lights: true,
      balconies: every(n, i => (i >= 1 ? { floor: i, depth: 1.1, railing: 'glass' } : null)),
    };
    case 'contemporary': return {
      ...base, plaster: hex(0xece6dc), accent: hex(0x3a3a3a), description: 'Contemporary: sandstone-clad ground floor, wooden louvers on one side, stone panels, planters and wall lights.',
      cladding: { stone: 'sandstone', where: 'ground_front' },
      louvers: [{ side: 'right', from: Math.min(1, n - 1), to: n - 1, width: 1.4 }],
      stonePanels: every(n, i => (i >= 1 ? { floor: i, side: 'left', width: 1.8, stone: 'granite_grey' } : null)),
      planters: true, lights: true, gate: 'louver',
    };
    case 'villa': return {
      ...base, plaster: hex(0xf6f3ee), accent: hex(0x24272b), description: 'Luxury villa: tall dark tower on the left, frames round every floor, deep wooden overhang, glass balconies.',
      towers: [{ side: 'left', from: 0, to: n - 1, width: 1.6, color: hex(0x2b2e33) }],
      frames: every(n, i => ({ floor: i, depth: 0.5, width: 0.45 })),
      overhangs: [{ floor: n - 1, depth: 1.2, soffit: 'wood' }],
      balconies: every(n, i => (i >= 1 ? { floor: i, depth: 1.3, railing: 'glass' } : null)),
      glazing: 'large', planters: true, lights: true, gate: 'solid', boundary: 'louver',
    };
    case 'stone': return {
      ...base, plaster: hex(0xe9e2d6), accent: hex(0x4a4038), description: 'Stone front: full-height grey granite cladding, a wooden louver strip and planters.',
      cladding: { stone: 'granite_grey', where: 'full_front' },
      louvers: [{ side: 'left', from: 0, to: n - 1, width: 0.9 }], planters: true, lights: true, gate: 'louver',
    };
    case 'classic': return {
      ...base, plaster: hex(0xefe1c6), accent: hex(0x7a2f2a), wood: hex(0x5a3a22), description: 'Classic Indian: warm cream plaster, maroon accents, marble on the ground front, steel balconies.',
      cladding: { stone: 'marble_beige', where: 'ground_front' },
      balconies: every(n, i => (i >= 1 ? { floor: i, depth: 1, railing: 'steel' } : null)),
      overhangs: every(n, i => ({ floor: i, depth: 0.6, soffit: 'plain' })), gate: 'grill',
    };
    case 'minimal': return {
      ...base, plaster: hex(0xffffff), accent: hex(0x1f2023), description: 'Minimal: pure white, black window frames, one deep frame on the top floor, slate panel by the door.',
      frames: [{ floor: n - 1, depth: 0.8, width: 0.35 }],
      stonePanels: [{ floor: 0, side: 'center', width: 1.6, stone: 'slate' }], gate: 'solid',
    };
  }
}
