// "Make it like this photo": the facade spec AI reads from a photo of a house front (POST /vastu/read-facade), and
// the 3D parts it becomes on the house model (Leadhood only). Pure data in metres; three/Facade.tsx draws it.
// Front = the side the main door faces (else the road side, +z). "Left" / "right" are as seen from the street.

import { SLAB_M, WALL_H, type House3D } from './house3d';

export const FACADE_STONES = ['granite_dark', 'granite_grey', 'marble_white', 'marble_beige', 'sandstone', 'slate', 'none'] as const;
export type FacadeStone = (typeof FACADE_STONES)[number];

/** Same shape as the backend's cleaned answer (backend/src/modules/vastu/vastu-facade.ts `FacadeSpec`). */
export interface FacadeSpec {
  floors: number;
  roof: 'flat' | 'sloped';
  parapet: boolean;
  plaster: string;
  accent: string;
  wood: string;
  cladding: { stone: FacadeStone; where: 'ground_front' | 'pillar' | 'full_front' | 'none' };
  frames: { floor: number; depth: number; width: number }[];
  balconies: { floor: number; depth: number; railing: 'glass' | 'steel' | 'none' }[];
  louvers: { side: 'left' | 'right'; from: number; to: number; width: number }[];
  overhangs: { floor: number; depth: number; soffit: 'wood' | 'plain' }[];
  towers: { side: 'left' | 'right'; from: number; to: number; width: number; color: string }[];
  stonePanels: { floor: number; side: 'left' | 'right' | 'center'; width: number; stone: FacadeStone }[];
  planters: boolean;
  lights: boolean;
  glazing: 'large' | 'normal';
  gate: 'louver' | 'solid' | 'grill' | 'none';
  boundary: 'louver' | 'wall' | 'none';
  paving: 'stone' | 'grass';
  externalStair: boolean;
  description: string;
}

export type FacadeMaterial = 'plaster' | 'accent' | 'wood' | 'glass' | 'frame' | 'stone' | 'paving' | 'plant' | 'pot' | 'light' | 'tower';

/** One box of the facade: centre and size in scene metres, its material, and (stone) which stone. */
export interface FacadePart {
  m: FacadeMaterial;
  x: number;
  y: number;
  z: number;
  w: number;
  h: number;
  d: number;
  stone?: FacadeStone;
  /** Tower / custom colour (#rrggbb). */
  color?: string;
}

/** Built-in stone for each facade stone (three/stones.ts BUILTIN_STONES ids); sandstone has its own colour. */
export const FACADE_STONE_BUILTIN: Record<FacadeStone, string | null> = {
  granite_dark: 'absolute-black', granite_grey: 'grey-granite', marble_white: 'statuario', marble_beige: 'botticino', sandstone: 'botticino', slate: 'kota', none: null,
};

/**
 * The facade's 3D parts on this house. Frames, balconies, overhangs, glazing and stone panels sit on the front of
 * each storey's built area; louvers and towers run up one side; the front yard gets paving. Storeys the house does
 * not have are skipped.
 */
export function facadeParts(m: House3D, f: FacadeSpec): FacadePart[] {
  const out: FacadePart[] = [];
  const n = m.door ? { x: Math.round(m.door.nx), z: Math.round(m.door.nz) } : { x: 0, z: 1 };
  // Seen from the street (looking at the front), the right-hand side is (nz, -nx).
  const right = { x: n.z, z: -n.x };
  const alongX = n.z !== 0; // the front runs along x
  const top = m.storeys.length - 1;

  /** A box at lateral offset u (to the viewer's right), outward offset v, centre height y; sizes lateral / height / outward. */
  const box = (fr: { cx: number; cz: number }, u: number, v: number, y: number, sw: number, h: number, sd: number, mat: FacadeMaterial, extra: Partial<FacadePart> = {}) => {
    out.push({
      m: mat, x: fr.cx + right.x * u + n.x * v, y, z: fr.cz + right.z * u + n.z * v,
      w: alongX ? sw : sd, h, d: alongX ? sd : sw, ...extra,
    });
  };
  /** The front face of a storey's built area: its centre and width. */
  const frontOf = (i: number) => {
    const b = m.storeys[i].box;
    return { cx: b.x + n.x * b.w / 2, cz: b.z + n.z * b.d / 2, W: alongX ? b.w : b.d };
  };
  const floorY = (i: number) => m.storeys[i].y + SLAB_M;
  const sideU = (W: number, side: 'left' | 'right', width: number) => (side === 'right' ? 1 : -1) * (W / 2 - width / 2);
  const has = (i: number) => i >= 0 && i <= top;

  // Towers and louvers take a strip of the front; frames and glazing keep clear of it.
  const reserved = (i: number) => {
    let left = 0, right_ = 0;
    for (const t of [...f.towers, ...f.louvers]) if (i >= t.from && i <= t.to) { if (t.side === 'left') left = Math.max(left, t.width); else right_ = Math.max(right_, t.width); }
    return { left, right: right_ };
  };

  // Towers: a solid block in a contrasting colour, a little proud of the wall, up to just above the top it reaches.
  for (const t of f.towers) {
    const a = Math.max(0, t.from), b = Math.min(top, t.to);
    if (a > b) continue;
    const fr = frontOf(a), y0 = a === 0 ? 0 : floorY(a), y1 = floorY(b) + WALL_H + (b === top ? 0.9 : 0.3);
    box(fr, sideU(fr.W, t.side, t.width), 0.25, (y0 + y1) / 2, t.width, y1 - y0, 0.5 + 0.25, 'tower', { color: t.color });
  }

  // Louvers: vertical fins every 16 cm on a frame, standing 35 cm in front of the wall.
  for (const l of f.louvers) {
    const a = Math.max(0, l.from), b = Math.min(top, l.to);
    if (a > b) continue;
    const fr = frontOf(a), y0 = a === 0 ? 0.3 : floorY(a) - 0.2, y1 = floorY(b) + WALL_H + (b === top ? 0.9 : 0.2), H = y1 - y0;
    const u0 = sideU(fr.W, l.side, l.width), count = Math.max(3, Math.floor(l.width / 0.16));
    for (let k = 0; k < count; k++) box(fr, u0 - l.width / 2 + (k + 0.5) * (l.width / count), 0.35, y0 + H / 2, 0.05, H, 0.14, 'accent');
    box(fr, u0, 0.35, y1 + 0.04, l.width, 0.08, 0.2, 'accent');
    box(fr, u0, 0.35, y0 - 0.04, l.width, 0.08, 0.2, 'accent');
  }

  // Projecting box frames around a storey (slab under, slab over, two side walls).
  for (const fm of f.frames) {
    if (!has(fm.floor)) continue;
    const fr = frontOf(fm.floor), r = reserved(fm.floor), avail = fr.W - r.left - r.right;
    const Wf = Math.max(1.5, Math.min(avail, fr.W * fm.width)), uc = (r.left - r.right) / 2, t = 0.3, D = fm.depth, y0 = floorY(fm.floor);
    box(fr, uc, D / 2, y0 - t / 2, Wf, t, D, 'plaster');
    box(fr, uc, D / 2, y0 + WALL_H + t / 2, Wf, t, D, 'plaster');
    for (const s of [-1, 1]) box(fr, uc + s * (Wf / 2 - t / 2), D / 2, y0 + WALL_H / 2, t, WALL_H, D, 'plaster');
  }

  // Balconies: a slab out front with a glass or steel railing (a frame's own slab counts as the floor).
  for (const bc of f.balconies) {
    if (!has(bc.floor) || bc.floor === 0) continue;
    const fr = frontOf(bc.floor), r = reserved(bc.floor), uc = (r.left - r.right) / 2, Wb = Math.max(1.5, fr.W - r.left - r.right - 0.6), D = bc.depth, y0 = floorY(bc.floor);
    if (!f.frames.some(fm => fm.floor === bc.floor)) box(fr, uc, D / 2, y0 - 0.09, Wb, 0.18, D, 'plaster');
    if (bc.railing === 'glass') {
      box(fr, uc, D - 0.06, y0 + 0.5, Wb - 0.1, 1.0, 0.025, 'glass');
      box(fr, uc, D - 0.06, y0 + 1.02, Wb - 0.1, 0.04, 0.06, 'accent');
    } else if (bc.railing === 'steel') {
      const posts = Math.min(40, Math.max(4, Math.round(Wb / 0.12)));
      for (let k = 0; k <= posts; k++) box(fr, uc - Wb / 2 + 0.05 + k * (Wb - 0.1) / posts, D - 0.06, y0 + 0.5, 0.025, 1.0, 0.025, 'accent');
      box(fr, uc, D - 0.06, y0 + 1.02, Wb - 0.1, 0.05, 0.06, 'accent');
    }
    if (f.planters) {
      box(fr, uc, D - 0.3, y0 + 0.22, Wb * 0.7, 0.44, 0.35, 'pot');
      box(fr, uc, D - 0.3, y0 + 0.55, Wb * 0.68, 0.3, 0.4, 'plant');
    }
  }

  // Overhangs: the roof slab of a storey running out over the front, wooden underneath if so.
  for (const oh of f.overhangs) {
    if (!has(oh.floor)) continue;
    const fr = frontOf(oh.floor), D = oh.depth, yS = floorY(oh.floor) + WALL_H + 0.15;
    box(fr, 0, D / 2 - 0.15, yS, fr.W + 0.6, 0.3, D + 0.3, 'plaster');
    if (oh.soffit === 'wood') box(fr, 0, D / 2 - 0.15, yS - 0.165, fr.W + 0.55, 0.03, D + 0.25, 'wood');
    if (f.lights) for (const u of [-fr.W / 3, 0, fr.W / 3]) box(fr, u, D * 0.6, yS - 0.19, 0.12, 0.02, 0.12, 'light');
  }

  // Stone: the ground front, the whole front, or panels on a floor.
  const stoneFace = (i: number, u: number, width: number, stone: FacadeStone) => {
    const fr = frontOf(i), y0 = i === 0 ? 0 : floorY(i);
    box(fr, u, 0.03, y0 + (floorY(i) + WALL_H - y0) / 2, width, floorY(i) + WALL_H - y0, 0.04, 'stone', { stone });
  };
  if (f.cladding.stone !== 'none' && f.cladding.where !== 'none' && f.cladding.where !== 'pillar') {
    for (let i = 0; i <= (f.cladding.where === 'full_front' ? top : 0); i++) {
      const fr = frontOf(i), r = reserved(i);
      stoneFace(i, (r.left - r.right) / 2, fr.W - r.left - r.right, f.cladding.stone);
    }
  }
  for (const sp of f.stonePanels) {
    if (!has(sp.floor) || sp.stone === 'none') continue;
    const fr = frontOf(sp.floor), r = reserved(sp.floor), w = Math.min(sp.width, fr.W - r.left - r.right);
    const u = sp.side === 'center' ? (r.left - r.right) / 2 : sp.side === 'right' ? fr.W / 2 - r.right - w / 2 : -fr.W / 2 + r.left + w / 2;
    box(fr, u, 0.05, floorY(sp.floor) + WALL_H / 2, w, WALL_H, 0.05, 'stone', { stone: sp.stone });
  }

  // Big glass: a framed floor-to-ceiling window on each storey's front, clear of louvers and towers.
  if (f.glazing === 'large') {
    for (let i = 0; i <= top; i++) {
      const fr = frontOf(i), r = reserved(i), avail = fr.W - r.left - r.right, gw = Math.min(4.2, avail * 0.5), y0 = floorY(i);
      const u = (r.left - r.right) / 2 + (i === 0 && m.door ? avail * 0.2 : 0), gh = WALL_H - 0.45;
      box(fr, u, 0.08, y0 + 0.2 + gh / 2, gw, gh, 0.03, 'glass');
      box(fr, u, 0.09, y0 + 0.2 + gh, gw + 0.1, 0.06, 0.06, 'frame');
      box(fr, u, 0.09, y0 + 0.2, gw + 0.1, 0.06, 0.06, 'frame');
      for (const s of [-1, 0, 1]) box(fr, u + s * gw / 2, 0.09, y0 + 0.2 + gh / 2, 0.06, gh, 0.06, 'frame');
    }
  }

  // Front yard paving, from the house front to the plot edge.
  if (f.paving === 'stone') {
    const fr = frontOf(0), plotHalf = alongX ? m.D / 2 : m.W / 2, frontAt = alongX ? fr.cz * n.z : fr.cx * n.x, depth = plotHalf - frontAt;
    if (depth > 0.3) box(fr, 0, depth / 2, 0.015, alongX ? m.W : m.D, 0.03, depth, 'paving');
  }
  return out;
}

/** Storeys the photo's house has that this model lacks (0 = same). */
export const missingStoreys = (m: House3D, f: FacadeSpec) => Math.max(0, f.floors - m.storeys.length);
