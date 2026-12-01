/**
 * "Make it like this photo": Gemini reads a photo of a house front (elevation) into a facade spec the 3D view
 * builds with parametric parts (projecting box frames, balconies, louvers, overhangs, cladding, glazing, gate,
 * boundary, paving). Prompt and schema live on the server; the answer is clamped by `cleanFacade`.
 */

export const FACADE_STONES = ['granite_dark', 'granite_grey', 'marble_white', 'marble_beige', 'sandstone', 'slate', 'none'] as const;

const N = { type: 'NUMBER' };
const I = { type: 'INTEGER' };
const S = { type: 'STRING' };
const B = { type: 'BOOLEAN' };

export const FACADE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    floors: I,
    roof: { type: 'STRING', enum: ['flat', 'sloped'] },
    parapet: B,
    plaster_color: S,
    accent_color: S,
    wood_color: S,
    cladding_stone: { type: 'STRING', enum: [...FACADE_STONES] },
    cladding_where: { type: 'STRING', enum: ['ground_front', 'pillar', 'full_front', 'none'] },
    frames: { type: 'ARRAY', items: { type: 'OBJECT', properties: { floor: I, depth_m: N, width_ratio: N }, required: ['floor', 'depth_m', 'width_ratio'] } },
    balconies: { type: 'ARRAY', items: { type: 'OBJECT', properties: { floor: I, depth_m: N, railing: { type: 'STRING', enum: ['glass', 'steel', 'none'] } }, required: ['floor', 'depth_m', 'railing'] } },
    louvers: { type: 'ARRAY', items: { type: 'OBJECT', properties: { side: { type: 'STRING', enum: ['left', 'right'] }, from_floor: I, to_floor: I, width_m: N }, required: ['side', 'from_floor', 'to_floor', 'width_m'] } },
    overhangs: { type: 'ARRAY', items: { type: 'OBJECT', properties: { floor: I, depth_m: N, soffit: { type: 'STRING', enum: ['wood', 'plain'] } }, required: ['floor', 'depth_m', 'soffit'] } },
    towers: { type: 'ARRAY', items: { type: 'OBJECT', properties: { side: { type: 'STRING', enum: ['left', 'right'] }, from_floor: I, to_floor: I, width_m: N, color: S }, required: ['side', 'from_floor', 'to_floor', 'width_m', 'color'] } },
    stone_panels: { type: 'ARRAY', items: { type: 'OBJECT', properties: { floor: I, side: { type: 'STRING', enum: ['left', 'right', 'center'] }, width_m: N, stone: { type: 'STRING', enum: [...FACADE_STONES] } }, required: ['floor', 'side', 'width_m', 'stone'] } },
    planters: B,
    lights: B,
    glazing: { type: 'STRING', enum: ['large', 'normal'] },
    gate: { type: 'STRING', enum: ['louver', 'solid', 'grill', 'none'] },
    boundary: { type: 'STRING', enum: ['louver', 'wall', 'none'] },
    paving: { type: 'STRING', enum: ['stone', 'grass'] },
    external_stair: B,
    description: S,
  },
  required: ['floors', 'roof', 'parapet', 'plaster_color', 'accent_color', 'cladding_stone', 'cladding_where', 'frames', 'balconies', 'louvers', 'overhangs', 'towers', 'stone_panels', 'planters', 'lights', 'glazing', 'gate', 'boundary', 'paving', 'external_stair', 'description'],
};

export const FACADE_PROMPT = `This photo shows the front of a house (its elevation). Describe its design so it can be rebuilt in 3D. Return JSON only.
Floors are numbered from the ground: 0 = ground floor, 1 = first floor, 2 = second floor…
- floors: how many storeys the house has (count the ground floor; do not count a small stair / water-tank room on the roof).
- roof: "flat" or "sloped"; parapet: true if the roof edge has a solid low wall.
- plaster_color: main wall colour (#rrggbb). accent_color: colour of metal louvers, gates, frames (#rrggbb). wood_color: colour of wooden soffits / doors if any (#rrggbb, else "").
- cladding_stone + cladding_where: stone / tile cladding on the front (dark granite, grey granite, white or beige marble, sandstone, slate) and where it is (ground_front = the ground floor front wall, pillar = a column or gate pillar, full_front = the whole front), or none.
- frames: thick projecting box frames (a C-shaped or rectangular frame of slab + side walls that sticks out of the front and wraps a floor), with the floor they wrap, how far they stick out (depth_m, 0.5–2.5) and the share of the front width they cover (width_ratio 0.3–1).
- balconies: open balconies with the floor, depth_m (0.6–2.5) and railing type.
- louvers: panels of vertical fins / slats on the front, with side (left or right of the front as seen in the photo), the floors they span and width_m (0.5–4).
- overhangs: roof slabs / pergolas that stick out over a floor, with depth_m (0.3–2.5) and soffit (wood if the underside is wooden).
- towers: tall solid blocks / fin walls on the front in a contrasting colour (often grey or dark) running up one side, with side, floors spanned, width_m (0.3–3) and color (#rrggbb).
- stone_panels: rectangles of stone / brick / tile cladding on a floor's front wall, with floor, side (left, right or center of the front), width_m (0.5–5) and stone.
- planters: true if there are planter boxes with plants on balconies or ledges. lights: true if warm wall / ceiling lights are visible on the front.
- glazing: "large" if the front has big floor-to-ceiling glass, else "normal".
- gate: louver (vertical slats), solid, grill or none; boundary: louver, wall or none; paving: stone if the front yard is paved, grass if it is a lawn.
- external_stair: true if a staircase is visible outside the house.
- description: one sentence about the style (e.g. "Modern G+2 with a white cantilever frame, glass balcony and grey louvers").`;

export type FacadeSpec = {
  floors: number;
  roof: 'flat' | 'sloped';
  parapet: boolean;
  plaster: string;
  accent: string;
  wood: string;
  cladding: { stone: (typeof FACADE_STONES)[number]; where: 'ground_front' | 'pillar' | 'full_front' | 'none' };
  frames: { floor: number; depth: number; width: number }[];
  balconies: { floor: number; depth: number; railing: 'glass' | 'steel' | 'none' }[];
  louvers: { side: 'left' | 'right'; from: number; to: number; width: number }[];
  overhangs: { floor: number; depth: number; soffit: 'wood' | 'plain' }[];
  towers: { side: 'left' | 'right'; from: number; to: number; width: number; color: string }[];
  stonePanels: { floor: number; side: 'left' | 'right' | 'center'; width: number; stone: (typeof FACADE_STONES)[number] }[];
  planters: boolean;
  lights: boolean;
  glazing: 'large' | 'normal';
  gate: 'louver' | 'solid' | 'grill' | 'none';
  boundary: 'louver' | 'wall' | 'none';
  paving: 'stone' | 'grass';
  externalStair: boolean;
  description: string;
};

const num = (v: unknown, lo: number, hi: number, d: number) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
const int = (v: unknown, lo: number, hi: number, d: number) => Math.round(num(v, lo, hi, d));
const hex = (v: unknown, d: string) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v.trim()) ? v.trim().toLowerCase() : d);
const pick = <T extends string>(v: unknown, list: readonly T[], d: T): T => (list.includes(v as T) ? (v as T) : d);
const arr = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter(x => x && typeof x === 'object').slice(0, 8) : []);

/** Gemini's answer made safe: numbers clamped, floors within the house, colours #rrggbb, enums checked. */
export function cleanFacade(d: Record<string, unknown>): FacadeSpec {
  const floors = int(d.floors, 1, 5, 2), top = floors - 1;
  const fl = (v: unknown) => int(v, 0, top, 0);
  return {
    floors,
    roof: pick(d.roof, ['flat', 'sloped'] as const, 'flat'),
    parapet: d.parapet !== false,
    plaster: hex(d.plaster_color, '#f2f0eb'),
    accent: hex(d.accent_color, '#3d4148'),
    wood: hex(d.wood_color, '#7a4a2a'),
    cladding: {
      stone: pick(d.cladding_stone, FACADE_STONES, 'none'),
      where: pick(d.cladding_where, ['ground_front', 'pillar', 'full_front', 'none'] as const, 'none'),
    },
    frames: arr(d.frames).map(f => ({ floor: fl(f.floor), depth: num(f.depth_m, 0.4, 2.5, 1.2), width: num(f.width_ratio, 0.3, 1, 0.8) })),
    balconies: arr(d.balconies).map(b => ({ floor: fl(b.floor), depth: num(b.depth_m, 0.6, 2.5, 1.2), railing: pick(b.railing, ['glass', 'steel', 'none'] as const, 'glass') })),
    louvers: arr(d.louvers).map(l => {
      const a = fl(l.from_floor), b = fl(l.to_floor);
      return { side: pick(l.side, ['left', 'right'] as const, 'left'), from: Math.min(a, b), to: Math.max(a, b), width: num(l.width_m, 0.5, 4, 2) };
    }),
    overhangs: arr(d.overhangs).map(o => ({ floor: fl(o.floor), depth: num(o.depth_m, 0.3, 2.5, 1), soffit: pick(o.soffit, ['wood', 'plain'] as const, 'plain') })),
    towers: arr(d.towers).map(t => {
      const a = fl(t.from_floor), b = fl(t.to_floor);
      return { side: pick(t.side, ['left', 'right'] as const, 'right'), from: Math.min(a, b), to: Math.max(a, b), width: num(t.width_m, 0.3, 3, 1.2), color: hex(t.color, '#5b6066') };
    }),
    stonePanels: arr(d.stone_panels).map(p => ({ floor: fl(p.floor), side: pick(p.side, ['left', 'right', 'center'] as const, 'center'), width: num(p.width_m, 0.5, 5, 1.5), stone: pick(p.stone, FACADE_STONES, 'sandstone') })),
    planters: d.planters === true,
    lights: d.lights === true,
    glazing: pick(d.glazing, ['large', 'normal'] as const, 'normal'),
    gate: pick(d.gate, ['louver', 'solid', 'grill', 'none'] as const, 'solid'),
    boundary: pick(d.boundary, ['louver', 'wall', 'none'] as const, 'wall'),
    paving: pick(d.paving, ['stone', 'grass'] as const, 'grass'),
    externalStair: d.external_stair === true,
    description: typeof d.description === 'string' ? d.description.slice(0, 300) : '',
  };
}
