// Builder / architect tools (Leadhood only): area statement, bye-law compliance, BOQ and cost estimate, and 2D
// elevation / section drawings, all worked out from the 3D house model (lib/house3d.ts). Pure maths; lengths in
// feet unless a name says otherwise (the model itself is in metres).

import { setbacks } from './builder';
import { exteriorOf, plotFrontSide, ROOF_PARAPET_H, type PlotSide } from './exterior';
import { FT } from './geo';
import { SLAB_M, STOREY_M, WALL_H, type House3D, type Slab3D, type Storey3D, type Wall3D } from './house3d';
import { ENG_RATE_DEFAULTS, type EngCostKey, type EngRates } from './engineering';
import { STRUCT_DEFAULTS, structure, type Structure } from './structure';
import { PATTERN_WASTAGE } from './tiles';
import type { HouseExterior, RoomType, Setbacks, VastuState } from './types';

const SQFT = FT * FT;
const EPS = 1e-3;
/** Wall thickness used for carpet area: 9" outer walls, 4.5" inner walls (feet). */
export const OUTER_WALL_FT = 0.75;
export const INNER_WALL_FT = 0.375;
/** One car space (ECS): 2.5 m × 5 m. */
export const CAR_SPACE_SQFT = (2.5 * 5) / SQFT;
/** Name used for rooms without a chosen stone when the design has no default either (the 3D view's default). */
export const DEFAULT_STONE_NAME = 'Statuario white marble';

/** Round to 2 decimals. */
export const r2 = (x: number): number => Math.round(x * 100) / 100;

// ---------- area statement ----------

export interface RoomArea {
  roomId: string | null;
  name: string;
  type: RoomType | 'open';
  /** Room rectangle (centre lines of the walls), feet. */
  w: number;
  d: number;
  /** Inside the walls, feet. */
  carpetW: number;
  carpetD: number;
  carpetSqft: number;
  /** Parking / lawn outside the house walls (not built-up, not carpet). */
  outside: boolean;
}

export interface StoreyArea {
  index: number;
  name: string;
  /** Outline of the built area (walls included). */
  builtUpSqft: number;
  carpetSqft: number;
  rooms: RoomArea[];
}

export interface AreaStatement {
  plotSqft: number;
  /** 'shape' = area of the drawn plot polygon, 'size' = plan width × depth. */
  plotSource: 'shape' | 'size';
  storeys: StoreyArea[];
  totalBuiltUp: number;
  totalCarpet: number;
  /** Ground floor built-up = the house's footprint. */
  footprintSqft: number;
  /** Plot minus footprint. */
  openSqft: number;
  coveragePct: number;
  /** Floor area ratio (FSI) = total built-up / plot. */
  far: number;
  /** Storeys × 10 ft + parapet. */
  heightFt: number;
  parkingSpaces: number;
}

const edges = (b: { x: number; z: number; w: number; d: number }) => ({ x0: b.x - b.w / 2, x1: b.x + b.w / 2, z0: b.z - b.d / 2, z1: b.z + b.d / 2 });

/** Carpet size of one slab: half of each bounding wall taken off (outline walls 9", inner walls 4.5"). */
function carpetOf(sl: Slab3D, st: Storey3D): { w: number; d: number } {
  const w = sl.w / FT, d = sl.d / FT;
  if (sl.outside) return { w, d };
  const b = edges(st.box), e = edges(sl);
  // A balcony's outline side is a railing, not a wall.
  const half = (onOutline: boolean) => (onOutline ? (sl.type === 'balcony' ? 0 : OUTER_WALL_FT / 2) : INNER_WALL_FT / 2);
  const cw = w - half(Math.abs(e.x0 - b.x0) < EPS) - half(Math.abs(e.x1 - b.x1) < EPS);
  const cd = d - half(Math.abs(e.z0 - b.z0) < EPS) - half(Math.abs(e.z1 - b.z1) < EPS);
  return { w: Math.max(0, cw), d: Math.max(0, cd) };
}

/** Plot area in sq ft: the drawn plot polygon when there is one, else the plan's width × depth. */
export function plotAreaSqft(s: Pick<VastuState, 'shape' | 'W' | 'D' | 'unit' | 'genCtx'>): { sqft: number; source: 'shape' | 'size' } {
  if (s.shape?.sqft) return { sqft: s.shape.sqft, source: 'shape' };
  if (s.genCtx) return { sqft: s.genCtx.W * s.genCtx.D, source: 'size' };
  const k = s.unit === 'm' ? 1 / FT : 1;
  return { sqft: (s.W || 0) * k * (s.D || 0) * k, source: 'size' };
}

/** Car spaces in the parking slabs of the ground floor (2.5 m × 5 m each). */
export function parkingSpaces(m: House3D): number {
  return (m.storeys[0]?.slabs ?? [])
    .filter(sl => sl.type === 'parking')
    .reduce((n, sl) => n + Math.floor((sl.w * sl.d) / SQFT / CAR_SPACE_SQFT + 1e-6), 0);
}

/** Height of the house above ground, feet: storeys × 10 ft plus the parapet (flat roof) or the roof rise (sloped). */
export function houseHeightFt(m: House3D, ext: HouseExterior): number {
  const base = (m.storeys.length * STOREY_M) / FT;
  if (ext.roof === 'flat') return base + (ext.parapet ? ROOF_PARAPET_H / FT : 0);
  const top = m.storeys[m.storeys.length - 1];
  return base + (top ? roofRise(top.box.w, top.box.d) / FT : 0);
}

/** Rise of the hip roof (metres), as the 3D view draws it. */
const roofRise = (w: number, d: number) => (Math.min(w, d) / 2) * 0.5;

export function areaStatement(m: House3D, s: Pick<VastuState, 'shape' | 'W' | 'D' | 'unit' | 'genCtx' | 'design'>): AreaStatement {
  const plot = plotAreaSqft(s);
  const storeys: StoreyArea[] = m.storeys.map(st => {
    const rooms: RoomArea[] = st.slabs.map(sl => {
      const c = carpetOf(sl, st);
      return { roomId: sl.roomId, name: sl.name, type: sl.type, w: sl.w / FT, d: sl.d / FT, carpetW: c.w, carpetD: c.d, carpetSqft: sl.outside ? 0 : c.w * c.d, outside: sl.outside };
    });
    return { index: st.index, name: st.name, builtUpSqft: (st.box.w * st.box.d) / SQFT, carpetSqft: rooms.reduce((a, r) => a + r.carpetSqft, 0), rooms };
  });
  const totalBuiltUp = storeys.reduce((a, x) => a + x.builtUpSqft, 0);
  const footprintSqft = storeys[0]?.builtUpSqft ?? 0;
  const P = plot.sqft || 0;
  return {
    plotSqft: P, plotSource: plot.source, storeys, totalBuiltUp,
    totalCarpet: storeys.reduce((a, x) => a + x.carpetSqft, 0),
    footprintSqft, openSqft: Math.max(0, P - footprintSqft),
    coveragePct: P ? (footprintSqft / P) * 100 : 0,
    far: P ? totalBuiltUp / P : 0,
    heightFt: houseHeightFt(m, exteriorOf(s.design)),
    parkingSpaces: parkingSpaces(m),
  };
}

// ---------- bye-laws and compliance ----------

/** Local bye-law limits the user can edit. */
export interface ByeLaws {
  /** Max ground coverage, % of the plot. */
  coverage: number;
  /** Max floor area ratio (FSI). */
  far: number;
  /** Min setbacks, feet. */
  setbacks: Setbacks;
  /** Max building height, feet. */
  maxHeightFt: number;
  /** Min car spaces. */
  parking: number;
}

/** Defaults: coverage 60 %, FAR 1.75, setbacks from the house config, 15 m (≈ 49 ft) height, 1 car space. */
export function defaultByeLaws(s: Pick<VastuState, 'house'>): ByeLaws {
  return { coverage: 60, far: 1.75, setbacks: setbacks(s.house), maxHeightFt: 49, parking: 1 };
}

/**
 * Setbacks the house actually keeps (feet): the ground floor's distance from each plot edge. Front = the side the
 * main door faces; left / right as seen standing on the road looking at the house.
 */
export function actualSetbacks(m: House3D): Setbacks {
  const g = m.storeys[0];
  if (!g) return { front: 0, back: 0, left: 0, right: 0 };
  // Every storey counts (an upper floor may overhang the ground floor).
  const e = m.storeys.map(st => edges(st.box));
  const x0 = Math.min(...e.map(b => b.x0)), x1 = Math.max(...e.map(b => b.x1)), z0 = Math.min(...e.map(b => b.z0)), z1 = Math.max(...e.map(b => b.z1));
  const gap: Record<PlotSide, number> = {
    top: (z0 + m.D / 2) / FT, bottom: (m.D / 2 - z1) / FT, left: (x0 + m.W / 2) / FT, right: (m.W / 2 - x1) / FT,
  };
  const f = plotFrontSide(m);
  const opp: Record<PlotSide, PlotSide> = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' };
  // Viewer on the road facing the house: their left hand.
  const leftOf: Record<PlotSide, PlotSide> = { bottom: 'left', top: 'right', right: 'bottom', left: 'top' };
  const l = leftOf[f];
  return { front: Math.max(0, gap[f]), back: Math.max(0, gap[opp[f]]), left: Math.max(0, gap[l]), right: Math.max(0, gap[opp[l]]) };
}

export type CheckKey = 'coverage' | 'far' | 'front' | 'back' | 'left' | 'right' | 'height' | 'parking';
export interface Check {
  key: CheckKey;
  actual: number;
  limit: number;
  /** 'max' = actual must not exceed the limit; 'min' = actual must reach it. */
  kind: 'max' | 'min';
  pass: boolean;
}

/** Pass / fail of the house against the bye-laws (tiny rounding slack: 0.01). */
export function compliance(a: AreaStatement, actual: Setbacks, law: ByeLaws): Check[] {
  const max = (key: CheckKey, v: number, lim: number): Check => ({ key, actual: v, limit: lim, kind: 'max', pass: v <= lim + 0.01 });
  const min = (key: CheckKey, v: number, lim: number): Check => ({ key, actual: v, limit: lim, kind: 'min', pass: v + 0.01 >= lim });
  return [
    max('coverage', a.coveragePct, law.coverage),
    max('far', a.far, law.far),
    min('front', actual.front, law.setbacks.front),
    min('back', actual.back, law.setbacks.back),
    min('left', actual.left, law.setbacks.left),
    min('right', actual.right, law.setbacks.right),
    max('height', a.heightFt, law.maxHeightFt),
    min('parking', a.parkingSpaces, law.parking),
  ];
}

// ---------- BOQ ----------

export interface BoqOptions {
  /** Steel thumb rule, kg per sq ft of built-up area. */
  steelKgPerSqft: number;
  /** Flooring wastage, %. */
  wastagePct: number;
  /** Safe bearing capacity of the soil for the footings, kN/m². */
  sbcKnM2: number;
}

export const BOQ_DEFAULTS: BoqOptions = { steelKgPerSqft: 4, wastagePct: 7, sbcKnM2: STRUCT_DEFAULTS.sbcKnM2 };
/** Bricks per m³ of brickwork (with mortar joints). */
export const BRICKS_PER_M3 = 500;
const CEMENT_BAG_M3 = 0.05 / 1.44; // 50 kg bag at 1440 kg/m³
/** Dry mortar per m³ of brickwork (wet 0.23 m³ × 1.3), mix 1:6. */
const MORTAR_DRY = 0.3, MORTAR_MIX = 6;
/** Plaster 12 mm, dry volume factor 1.27 (+ wastage → 1.33), mix 1:6. */
const PLASTER_T = 0.012, PLASTER_DRY = 1.33, PLASTER_MIX = 6;
/** Concrete M20 (1 : 1.5 : 3), dry volume factor 1.54. */
const CONCRETE_DRY = 1.54, C_PARTS = 1 + 1.5 + 3;
/** PCC bed under footings, 1 : 4 : 8. */
const PCC_PARTS = 1 + 4 + 8;
/** Parapet wall: 4.5" brick. */
const PARAPET_T = 0.115;

export interface FlooringGroup {
  /** Stone name; '' = open / passage areas (no stone in the 3D view). */
  stone: string;
  sqft: number;
  /** With wastage. */
  orderSqft: number;
  rooms: string[];
}

export interface OpeningGroup {
  kind: 'door' | 'main' | 'window';
  /** Feet. */
  w: number;
  h: number;
  count: number;
}

export interface SlabQty {
  storey: number;
  name: string;
  areaSqft: number;
  m3: number;
}

export interface Boq {
  /** Brick walls (net of openings) + parapet, m³. */
  wallM3: number;
  parapetM3: number;
  bricks: number;
  /** Cement bags / sand m³ for the brickwork mortar. */
  mortarCement: number;
  mortarSand: number;
  /** Plaster areas, sq ft (inside faces, outside faces). */
  plasterIntSqft: number;
  plasterExtSqft: number;
  plasterCement: number;
  plasterSand: number;
  /** Paint: inside walls + ceilings, outside walls. */
  paintIntSqft: number;
  paintExtSqft: number;
  slabs: SlabQty[];
  /** RCC frame (columns, beams, plinth beams, footings) from lib/structure.ts. */
  frame: Structure;
  /** All RCC: slabs + frame, m³ (M20). */
  concreteM3: number;
  /** PCC under footings, m³ (1:4:8); its cement / sand / aggregate are in the concrete totals. */
  pccM3: number;
  concreteCement: number;
  concreteSand: number;
  concreteAgg: number;
  steelKg: number;
  flooring: FlooringGroup[];
  skirtingRft: number;
  openings: OpeningGroup[];
}

/** Floor stone shown on a room in 3D: its own stone, else the house default, else the 3D view's default. */
export function stoneNameOf(design: VastuState['design'], roomId: string | null): string {
  return (roomId && design?.floorStone?.[roomId]?.name) || design?.defaultStone?.name || DEFAULT_STONE_NAME;
}

const wallLen = (w: Wall3D) => Math.hypot(w.x2 - w.x1, w.z2 - w.z1);
const holeArea = (w: Wall3D) => w.openings.reduce((a, o) => a + o.width * (Math.min(o.top, WALL_H) - Math.max(0, o.bottom)), 0);

/** Point of an opening's centre on the ground plane (metres). */
function openingPoint(w: Wall3D, at: number): { x: number; z: number } {
  const L = wallLen(w) || 1;
  return { x: w.x1 + ((w.x2 - w.x1) * at) / L, z: w.z1 + ((w.z2 - w.z1) * at) / L };
}

/** Door width (feet) in the edges of a slab: doors whose centre lies on its outline. */
function doorWidthOn(sl: Slab3D, st: Storey3D): number {
  const e = edges(sl), tol = 0.05;
  let ft = 0;
  for (const w of st.walls) for (const o of w.openings) {
    if (o.bottom > 0) continue;
    const p = openingPoint(w, o.at);
    const inside = p.x >= e.x0 - tol && p.x <= e.x1 + tol && p.z >= e.z0 - tol && p.z <= e.z1 + tol;
    const onEdge = Math.min(Math.abs(p.x - e.x0), Math.abs(p.x - e.x1), Math.abs(p.z - e.z0), Math.abs(p.z - e.z1)) < tol;
    if (inside && onEdge) ft += o.width / FT;
  }
  return ft;
}

export function boq(m: House3D, a: AreaStatement, design: VastuState['design'], opt: BoqOptions = BOQ_DEFAULTS): Boq {
  let wallM3 = 0, intM2 = 0, extM2 = 0, ceilSqft = 0, skirting = 0;
  const openings = new Map<string, OpeningGroup>();
  const floors = new Map<string, FlooringGroup>(), extraSqft = new Map<string, number>();
  for (const st of m.storeys) {
    for (const w of st.walls) {
      const L = wallLen(w), face = L * WALL_H - holeArea(w);
      wallM3 += face * w.thick;
      if (w.outer) { intM2 += face; extM2 += face; } else intM2 += 2 * face;
      for (const o of w.openings) {
        const k = `${o.kind}|${o.width.toFixed(3)}|${(o.top - o.bottom).toFixed(3)}`;
        const g = openings.get(k) ?? { kind: o.kind, w: o.width / FT, h: (o.top - o.bottom) / FT, count: 0 };
        g.count++;
        openings.set(k, g);
      }
    }
    const sa = a.storeys.find(x => x.index === st.index);
    st.slabs.forEach((sl, i) => {
      const ra = sa?.rooms[i];
      if (!ra || sl.outside) return;
      ceilSqft += ra.carpetSqft;
      skirting += Math.max(0, 2 * (ra.carpetW + ra.carpetD) - doorWidthOn(sl, st));
      const stone = sl.type === 'open' ? '' : stoneNameOf(design, sl.roomId);
      const g = floors.get(stone) ?? { stone, sqft: 0, orderSqft: 0, rooms: [] };
      g.sqft += ra.carpetSqft;
      // Diagonal / herringbone laying cuts more stone: its extra wastage, room by room.
      const lay = sl.roomId ? design?.floorLaying?.[sl.roomId] : undefined;
      if (lay) extraSqft.set(stone, (extraSqft.get(stone) ?? 0) + ra.carpetSqft * PATTERN_WASTAGE[lay.pattern] / 100);
      g.rooms.push(m.storeys.length > 1 ? `${sl.name} (${st.name})` : sl.name);
      floors.set(stone, g);
    });
  }
  // Parapet round a flat roof: 4.5" brick, ROOF_PARAPET_H high.
  const ext = exteriorOf(design), top = m.storeys[m.storeys.length - 1];
  const parapetM3 = ext.roof === 'flat' && ext.parapet && top ? 2 * (top.box.w + top.box.d) * ROOF_PARAPET_H * PARAPET_T : 0;
  if (parapetM3) { const f = 2 * (top.box.w + top.box.d) * ROOF_PARAPET_H; intM2 += f; extM2 += f; }
  const brickM3 = wallM3 + parapetM3;
  const mortarDry = brickM3 * MORTAR_DRY;
  const plasterDry = (intM2 + extM2) * PLASTER_T * PLASTER_DRY;
  const slabs: SlabQty[] = m.storeys.map(st => ({ storey: st.index, name: st.name, areaSqft: (st.box.w * st.box.d) / SQFT, m3: st.box.w * st.box.d * SLAB_M }));
  const frame = structure(m, { sbcKnM2: opt.sbcKnM2 });
  const concreteM3 = slabs.reduce((s, x) => s + x.m3, 0) + frame.totals.frameM3, cDry = concreteM3 * CONCRETE_DRY;
  const pccM3 = frame.totals.pccM3, pDry = pccM3 * CONCRETE_DRY;
  const w = 1 + opt.wastagePct / 100;
  return {
    wallM3, parapetM3, bricks: Math.ceil(brickM3 * BRICKS_PER_M3),
    mortarCement: mortarDry / (1 + MORTAR_MIX) / CEMENT_BAG_M3, mortarSand: (mortarDry * MORTAR_MIX) / (1 + MORTAR_MIX),
    plasterIntSqft: intM2 / SQFT, plasterExtSqft: extM2 / SQFT,
    plasterCement: plasterDry / (1 + PLASTER_MIX) / CEMENT_BAG_M3, plasterSand: (plasterDry * PLASTER_MIX) / (1 + PLASTER_MIX),
    paintIntSqft: intM2 / SQFT + ceilSqft, paintExtSqft: extM2 / SQFT,
    slabs, frame, concreteM3, pccM3,
    concreteCement: (cDry / C_PARTS + pDry / PCC_PARTS) / CEMENT_BAG_M3,
    concreteSand: (cDry * 1.5) / C_PARTS + (pDry * 4) / PCC_PARTS, concreteAgg: (cDry * 3) / C_PARTS + (pDry * 8) / PCC_PARTS,
    steelKg: a.totalBuiltUp * opt.steelKgPerSqft,
    flooring: [...floors.values()].map(g => ({ ...g, orderSqft: Math.ceil(g.sqft * w + (extraSqft.get(g.stone) ?? 0)) })).sort((p, q) => (p.stone === '' ? 1 : q.stone === '' ? -1 : q.sqft - p.sqft)),
    skirtingRft: skirting,
    openings: [...openings.values()].sort((p, q) => p.kind.localeCompare(q.kind) || q.w - p.w),
  };
}

// ---------- cost ----------

/**
 * Unit rates in ₹ (editable). `stone` = per sq ft by stone name; others fall back to `stoneDefault`. The engineering
 * rates (electrical, plumbing, false ceiling, furniture: lib/engineering.ts) are part of it.
 */
export interface Rates extends EngRates {
  brick: number;
  cement: number;
  sand: number;
  aggregate: number;
  steel: number;
  plaster: number;
  paint: number;
  stone: Record<string, number>;
  stoneDefault: number;
  skirting: number;
  door: number;
  mainDoor: number;
  window: number;
  /** Civil labour per sq ft built-up. */
  labour: number;
}

export const RATE_DEFAULTS: Rates = {
  brick: 9, cement: 400, sand: 2000, aggregate: 1800, steel: 70, plaster: 30, paint: 25,
  stone: {}, stoneDefault: 120, skirting: 60, door: 12000, mainDoor: 35000, window: 8000, labour: 350,
  ...ENG_RATE_DEFAULTS,
};

export type CostKey = 'brick' | 'cement' | 'sand' | 'aggregate' | 'steel' | 'plaster' | 'paint' | 'stone' | 'skirting' | 'door' | 'mainDoor' | 'window' | 'labour' | EngCostKey;
export interface CostLine {
  key: CostKey;
  /** Stone name for 'stone' lines. */
  stone?: string;
  /** Furniture kind for 'furniture' lines. */
  item?: string;
  qty: number;
  unit: 'nos' | 'bag' | 'm3' | 'kg' | 'sqft' | 'rft' | 'm' | 'litre';
  rate: number;
  amount: number;
}

export function costLines(b: Boq, a: AreaStatement, r: Rates): CostLine[] {
  const L = (key: CostKey, qty: number, unit: CostLine['unit'], rate: number, stone?: string): CostLine =>
    ({ key, qty, unit, rate, amount: qty * rate, ...(stone != null ? { stone } : {}) });
  const n = (k: OpeningGroup['kind']) => b.openings.filter(o => o.kind === k).reduce((s, o) => s + o.count, 0);
  const cement = Math.ceil(b.mortarCement + b.plasterCement + b.concreteCement);
  return [
    L('brick', b.bricks, 'nos', r.brick),
    L('cement', cement, 'bag', r.cement),
    L('sand', b.mortarSand + b.plasterSand + b.concreteSand, 'm3', r.sand),
    L('aggregate', b.concreteAgg, 'm3', r.aggregate),
    L('steel', b.steelKg, 'kg', r.steel),
    L('plaster', b.plasterIntSqft + b.plasterExtSqft, 'sqft', r.plaster),
    L('paint', b.paintIntSqft + b.paintExtSqft, 'sqft', r.paint),
    ...b.flooring.filter(f => f.stone).map(f => L('stone', f.orderSqft, 'sqft', r.stone[f.stone] ?? r.stoneDefault, f.stone)),
    L('skirting', b.skirtingRft, 'rft', r.skirting),
    L('door', n('door'), 'nos', r.door),
    L('mainDoor', n('main'), 'nos', r.mainDoor),
    L('window', n('window'), 'nos', r.window),
    L('labour', a.totalBuiltUp, 'sqft', r.labour),
  ];
}

/** Cost heads a builder talks in: frame and masonry, finishes, doors and windows, electrical, plumbing, interiors. */
export type CostGroup = 'structure' | 'finish' | 'joinery' | 'elec' | 'plumb' | 'interior';
export const COST_GROUPS: CostGroup[] = ['structure', 'finish', 'joinery', 'elec', 'plumb', 'interior'];
const GROUP_OF: Partial<Record<CostKey, CostGroup>> = {
  brick: 'structure', cement: 'structure', sand: 'structure', aggregate: 'structure', steel: 'structure', labour: 'structure',
  plaster: 'finish', paint: 'finish', stone: 'finish', skirting: 'finish',
  door: 'joinery', mainDoor: 'joinery', window: 'joinery',
  elecPoint: 'elec', mcb: 'elec', rccb: 'elec', earthing: 'elec', mainCable: 'elec', lightFixture: 'elec', fan: 'elec', exhaust: 'elec',
  toiletPlumbing: 'plumb', kitchenPlumbing: 'plumb', wc: 'plumb', basin: 'plumb', shower: 'plumb', sink: 'plumb', geyser: 'plumb', tap: 'plumb',
  ohTank: 'plumb', sump: 'plumb', septic: 'plumb',
};

/** Amount per cost head, in COST_GROUPS order, heads with nothing left out. */
export function costByGroup(lines: CostLine[]): { group: CostGroup; amount: number }[] {
  const sum = new Map<CostGroup, number>();
  for (const l of lines) { const g = GROUP_OF[l.key] ?? 'interior'; sum.set(g, (sum.get(g) ?? 0) + l.amount); }
  return COST_GROUPS.map(group => ({ group, amount: sum.get(group) ?? 0 })).filter(x => x.amount > 0);
}

export function costTotal(lines: CostLine[], a: AreaStatement): { total: number; perSqft: number } {
  const total = lines.reduce((s, l) => s + l.amount, 0);
  return { total, perSqft: a.totalBuiltUp ? total / a.totalBuiltUp : 0 };
}

/** Rows → CSV text (RFC 4180 quoting, CRLF). A leading BOM so Excel reads ₹ and Hindi correctly. */
export function toCsv(rows: (string | number)[][]): string {
  const cell = (v: string | number) => {
    const s = typeof v === 'number' ? (Number.isFinite(v) ? String(Math.round(v * 100) / 100) : '') : v;
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return '﻿' + rows.map(r => r.map(cell).join(',')).join('\r\n') + '\r\n';
}

// ---------- 2D drawings ----------

/** Plan point (metres, scene frame) → drawing feet, origin at the plot's top-left, y down. */
export const planFt = (m: House3D, x: number, z: number): { x: number; y: number } => ({ x: (x + m.W / 2) / FT, y: (z + m.D / 2) / FT });

/** Nearest candidate within `tol` of p, else p. */
export function snapPoint<P extends { x: number; y: number }>(p: P, candidates: { x: number; y: number }[], tol: number): { x: number; y: number } {
  let best: { x: number; y: number } | null = null, bd = tol;
  for (const c of candidates) { const d = Math.hypot(c.x - p.x, c.y - p.y); if (d <= bd) { bd = d; best = c; } }
  return best ? { x: best.x, y: best.y } : { x: p.x, y: p.y };
}

/** Corners of every room and of the built area of a storey (drawing feet) — ruler snap targets. */
export function snapTargets(m: House3D, st: Storey3D): { x: number; y: number }[] {
  const out: { x: number; y: number }[] = [];
  for (const b of [st.box, ...st.slabs]) {
    const e = edges(b);
    for (const [x, z] of [[e.x0, e.z0], [e.x1, e.z0], [e.x1, e.z1], [e.x0, e.z1]] as const) out.push(planFt(m, x, z));
  }
  return out;
}

export type DrawKind = 'wall' | 'slab' | 'door' | 'window' | 'parapet' | 'roof' | 'ground' | 'cut';
export interface DrawRect { u: number; y: number; w: number; h: number; kind: DrawKind }
export interface DrawPoly { pts: [number, number][]; kind: DrawKind }
export interface Drawing {
  /** Horizontal extent (feet) and height above ground (feet); y is up. */
  u0: number;
  u1: number;
  top: number;
  rects: DrawRect[];
  polys: DrawPoly[];
  /** Height marks: y (feet) and which level. */
  levels: { y: number; label: string }[];
  /** Room names (section). */
  labels: { u: number; y: number; text: string }[];
}

/** Horizontal axis of the front view: distance (feet) to the viewer's right, standing on the road facing the house. */
function frontAxis(side: PlotSide) {
  return (x: number, z: number) => (side === 'bottom' ? x : side === 'top' ? -x : side === 'right' ? -z : z) / FT;
}
/** Depth axis for the section: distance (feet) from the front, growing towards the back. */
function depthAxis(side: PlotSide) {
  return (x: number, z: number) => (side === 'bottom' ? -z : side === 'top' ? z : side === 'right' ? -x : x) / FT;
}
const range = (b: { x: number; z: number; w: number; d: number }, ax: (x: number, z: number) => number) => {
  const e = edges(b), a = ax(e.x0, e.z0), c = ax(e.x1, e.z1);
  return [Math.min(a, c), Math.max(a, c)] as const;
};

function levelsOf(m: House3D, ext: HouseExterior): { y: number; label: string }[] {
  const out = m.storeys.map(st => ({ y: st.y / FT, label: st.name }));
  const roof = (m.storeys.length * STOREY_M) / FT;
  out.push({ y: roof, label: 'roof' });
  if (ext.roof === 'flat' && ext.parapet) out.push({ y: roof + ROOF_PARAPET_H / FT, label: 'parapet' });
  return out;
}

function roofShape(m: House3D, ext: HouseExterior, ax: (x: number, z: number) => number, across: (x: number, z: number) => number, rects: DrawRect[], polys: DrawPoly[]) {
  const top = m.storeys[m.storeys.length - 1];
  if (!top) return;
  const [u0, u1] = range(top.box, ax), roof = (m.storeys.length * STOREY_M) / FT;
  if (ext.roof === 'flat') {
    if (ext.parapet) rects.push({ u: u0, y: roof, w: u1 - u0, h: ROOF_PARAPET_H / FT, kind: 'parapet' });
    return;
  }
  // Hip roof seen side-on: a trapezoid whose top is the ridge (ridge along the longer side).
  const [v0, v1] = range(top.box, across), w = u1 - u0, d = v1 - v0, rise = roofRise(w * FT, d * FT) / FT;
  const r = w > d ? (w - d) / 2 : 0, mid = (u0 + u1) / 2;
  polys.push({ kind: 'roof', pts: [[u0, roof], [mid - r, roof + rise], [mid + r, roof + rise], [u1, roof]] });
}

/** Front elevation: storeys, slab bands, the doors and windows of the front walls, parapet / roof, levels. */
export function elevation(m: House3D, ext: HouseExterior): Drawing {
  const side = plotFrontSide(m), ax = frontAxis(side), dp = depthAxis(side);
  const rects: DrawRect[] = [], polys: DrawPoly[] = [];
  let lo = Infinity, hi = -Infinity;
  for (const st of m.storeys) {
    const [u0, u1] = range(st.box, ax), y0 = st.y / FT;
    lo = Math.min(lo, u0); hi = Math.max(hi, u1);
    rects.push({ u: u0, y: y0, w: u1 - u0, h: WALL_H / FT, kind: 'wall' });
    rects.push({ u: u0, y: y0 + WALL_H / FT, w: u1 - u0, h: (STOREY_M - WALL_H) / FT, kind: 'slab' });
    // Front walls = outer walls on the storey outline's front line.
    const [front] = range(st.box, dp);
    for (const w of st.walls) {
      if (!w.outer || Math.abs(dp(w.x1, w.z1) - front) > 0.05 || Math.abs(dp(w.x2, w.z2) - front) > 0.05) continue;
      for (const o of w.openings) {
        const p = openingPoint(w, o.at), c = ax(p.x, p.z), wf = o.width / FT;
        rects.push({ u: c - wf / 2, y: y0 + o.bottom / FT, w: wf, h: (o.top - o.bottom) / FT, kind: o.kind === 'window' ? 'window' : 'door' });
      }
    }
  }
  roofShape(m, ext, ax, dp, rects, polys);
  const levels = levelsOf(m, ext);
  const top = Math.max(...levels.map(l => l.y), ...polys.flatMap(p => p.pts.map(q => q[1])));
  rects.unshift({ u: lo - 4, y: -0.5, w: hi - lo + 8, h: 0.5, kind: 'ground' });
  return { u0: lo, u1: hi, top, rects, polys, levels, labels: [] };
}

/**
 * Section through the middle of the house, front to back (front on the left): floor / roof slabs, the walls the
 * cut crosses (door gaps where a doorway is on the cut), room names, parapet / roof, levels.
 */
export function section(m: House3D, ext: HouseExterior): Drawing {
  const side = plotFrontSide(m), ax = frontAxis(side), dp = depthAxis(side);
  const g = m.storeys[0];
  const rects: DrawRect[] = [], polys: DrawPoly[] = [], labels: Drawing['labels'] = [];
  if (!g) return { u0: 0, u1: 0, top: 0, rects, polys, levels: [], labels };
  const [a0, a1] = range(g.box, ax), cut = (a0 + a1) / 2;
  let lo = Infinity, hi = -Infinity;
  for (const st of m.storeys) {
    const [v0, v1] = range(st.box, dp), y0 = st.y / FT;
    lo = Math.min(lo, v0); hi = Math.max(hi, v1);
    rects.push({ u: v0, y: y0 + WALL_H / FT, w: v1 - v0, h: (STOREY_M - WALL_H) / FT, kind: 'slab' });
    for (const w of st.walls) {
      const p0 = ax(w.x1, w.z1), p1 = ax(w.x2, w.z2);
      // Walls across the cut: they run along the front axis and span the cut line.
      if (Math.abs(dp(w.x1, w.z1) - dp(w.x2, w.z2)) > 0.01 || cut < Math.min(p0, p1) - 0.01 || cut > Math.max(p0, p1) + 0.01) continue;
      const v = dp(w.x1, w.z1), t = w.thick / FT, along = Math.abs(cut - p0) * FT;
      const hole = w.openings.find(o => Math.abs(along - o.at) < o.width / 2);
      if (!hole) rects.push({ u: v - t / 2, y: y0, w: t, h: WALL_H / FT, kind: 'cut' });
      else {
        if (hole.bottom > 0) rects.push({ u: v - t / 2, y: y0, w: t, h: hole.bottom / FT, kind: 'cut' });
        rects.push({ u: v - t / 2, y: y0 + hole.top / FT, w: t, h: (WALL_H - hole.top) / FT, kind: 'cut' });
      }
    }
    for (const sl of st.slabs) {
      if (sl.outside) continue;
      const [s0, s1] = range(sl, ax);
      if (cut < s0 || cut > s1) continue;
      const [v0s, v1s] = range(sl, dp);
      labels.push({ u: (v0s + v1s) / 2, y: y0 + 4, text: sl.name });
    }
  }
  const top = m.storeys[m.storeys.length - 1];
  if (ext.roof === 'flat') {
    // Parapet in section: the two cut ends of the roof.
    if (ext.parapet && top) {
      const [v0, v1] = range(top.box, dp), roof = (m.storeys.length * STOREY_M) / FT, h = ROOF_PARAPET_H / FT, t = PARAPET_T / FT;
      rects.push({ u: v0, y: roof, w: t, h, kind: 'cut' }, { u: v1 - t, y: roof, w: t, h, kind: 'cut' });
    }
  } else roofShape(m, ext, dp, ax, rects, polys);
  const levels = levelsOf(m, ext);
  const topY = Math.max(...levels.map(l => l.y), ...polys.flatMap(p => p.pts.map(q => q[1])));
  rects.unshift({ u: lo - 4, y: -0.5, w: hi - lo + 8, h: 0.5, kind: 'ground' });
  return { u0: lo, u1: hi, top: topY, rects, polys, levels, labels };
}
