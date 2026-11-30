// Engineering take-offs for the Builder tab (Leadhood only): electrical points and wiring, plumbing and sanitary,
// false ceilings, the furniture schedule, a construction programme with a payment schedule, and their cost lines.
// Pure thumb-rule maths on the 3D house model (lib/house3d.ts) and its area statement; Indian residential practice.
// Lengths in metres unless a name says otherwise (Rft / Sqft = feet).

import type { AreaStatement, CostLine, RoomArea, Rates } from './builder-tools';
import { FT } from './geo';
import { FURNITURE, type FurnitureKind } from './furniture';
import { STOREY_M, type House3D, type Slab3D, type Storey3D } from './house3d';
import type { CeilingKind, RoomType, VastuState } from './types';
import { houseDesignQty, type RoomDesignQty } from './roomDesign';

const SQFT = FT * FT;
const BEDROOMS: RoomType[] = ['master_bedroom', 'bedroom', 'kids_bedroom', 'guest_bedroom'];

/** A room of the model with its area-statement row. */
interface RoomRef { st: Storey3D; sl: Slab3D; ra: RoomArea }

function roomsOf(m: House3D, a: AreaStatement): RoomRef[] {
  const out: RoomRef[] = [];
  for (const st of m.storeys) {
    const sa = a.storeys.find(x => x.index === st.index);
    st.slabs.forEach((sl, i) => { const ra = sa?.rooms[i]; if (ra) out.push({ st, sl, ra }); });
  }
  return out;
}

/** Floor area used for point counts: carpet inside the house, the slab itself outside (parking). */
const roomSqft = (r: RoomRef) => (r.sl.outside ? (r.sl.w * r.sl.d) / SQFT : r.ra.carpetSqft);
const up = (x: number) => Math.ceil(x - 1e-9);
const r2 = (x: number) => Math.round(x * 100) / 100;

// ---------- electrical ----------

/** Points in a room: light, ceiling fan, exhaust fan, 6 A socket, 16 A power socket, AC, TV, data (CAT6). */
export interface Points { light: number; fan: number; exhaust: number; s6: number; s16: number; ac: number; tv: number; data: number }
const P = (light: number, fan: number, exhaust: number, s6: number, s16: number, ac: number, tv: number, data: number): Points =>
  ({ light, fan, exhaust, s6, s16, ac, tv, data });
const NO_POINTS = P(0, 0, 0, 0, 0, 0, 0, 0);

/**
 * Minimum points per room type (usual Indian builder spec). 16 A: kitchen fridge / microwave / induction, geyser in
 * each toilet, washing machine in the utility, pump at the sump, lift supply, car wash / EV in parking. AC point in
 * bedrooms, living and office; TV in living and bedrooms; data in living, master bedroom, study and office.
 */
export const ROOM_POINTS: Record<RoomType | 'open', Points> = {
  master_bedroom: P(3, 1, 0, 4, 0, 1, 1, 1),
  bedroom: P(2, 1, 0, 3, 0, 1, 1, 0),
  kids_bedroom: P(2, 1, 0, 3, 0, 1, 0, 1),
  guest_bedroom: P(2, 1, 0, 3, 0, 1, 1, 0),
  living: P(4, 2, 0, 4, 0, 1, 1, 1),
  lounge: P(3, 1, 0, 3, 0, 1, 1, 0),
  dining: P(2, 1, 0, 2, 0, 0, 0, 0),
  kitchen: P(2, 0, 1, 3, 3, 0, 0, 0),
  toilet: P(2, 0, 1, 1, 1, 0, 0, 0),
  utility: P(1, 0, 0, 1, 1, 0, 0, 0),
  study: P(2, 1, 0, 3, 0, 0, 0, 1),
  office: P(3, 1, 0, 4, 0, 1, 0, 1),
  pooja: P(1, 0, 0, 1, 0, 0, 0, 0),
  staircase: P(2, 0, 0, 0, 0, 0, 0, 0),
  store: P(1, 0, 0, 1, 0, 0, 0, 0),
  balcony: P(1, 0, 0, 1, 0, 0, 0, 0),
  servant: P(1, 1, 0, 1, 0, 0, 0, 0),
  parking: P(2, 0, 0, 1, 1, 0, 0, 0),
  lift: P(1, 0, 0, 0, 1, 0, 0, 0),
  ug_water: P(0, 0, 0, 0, 1, 0, 0, 0),
  oh_tank: NO_POINTS,
  septic: NO_POINTS,
  other: P(1, 0, 0, 1, 0, 0, 0, 0),
  open: P(1, 0, 0, 0, 0, 0, 0, 0),
};
/** One light point per 60 sq ft of floor (≈ 100 lux with LED fittings). */
export const LIGHT_SQFT = 60;
/** Passages / open areas: a light per 100 sq ft (they need less light than rooms). */
export const OPEN_SQFT = 100;
const OPEN_NAME = 'Passages and open areas';
/** One ceiling fan per 150 sq ft (a 48" fan covers ≈ 10 × 15 ft). */
export const FAN_SQFT = 150;
/** IS 732: a lighting or 6 A socket final circuit carries at most 10 points; each 16 A / AC point has its own circuit. */
export const POINTS_PER_CIRCUIT = 10;
/** Every route: up from the board into the slab and down again to the switchboard (≈ 2 × 1.5 m). */
const VERT_M = 3;
/** Run from a room's switchboard to one point: half the room's (w + d) through the ceiling + 1.5 m drop. */
const pointRun = (sl: Slab3D) => (sl.w + sl.d) / 2 + 1.5;
/** Phase + neutral + earth, all of the circuit's size. */
const CONDUCTORS = 3;
/** Wire and conduit wastage (bends, joints, offcuts): 15 %. */
export const WIRE_WASTAGE = 0.15;
/** House wire is sold in 90 m coils; CAT6 in 305 m boxes; PVC conduit in 3 m lengths. */
export const COIL_M = 90;
export const CAT6_BOX_M = 305;
export const CONDUIT_LEN_M = 3;
/** Meter board to the DB: the run to the plot edge plus 5 m (meter board, loops). */
const METER_M = 5;
/** Connected load per point, watts (LED light, fan, exhaust, 6 A, 16 A appliance, 1.5 t AC, TV). */
const LOAD_W = { light: 20, fan: 75, exhaust: 40, s6: 100, s16: 1500, ac: 1500, tv: 150 };
/** Diversity factor (not everything runs at once): demand = 60 % of the connected load. */
const DIVERSITY = 0.6;
/** Main cable: 6 mm² copper up to 5 kW demand, else 10 mm². */
const MAIN_10_KW = 5;
/** Standard DB sizes (outgoing ways); 20 % spare ways kept. */
const DB_WAYS = [4, 6, 8, 12, 16, 20, 24, 32, 40];

export interface RoomPoints extends Points {
  storey: number;
  storeyName: string;
  roomId: string | null;
  name: string;
  type: RoomType | 'open';
  /** Switchboards: one at the door, one more by the bed in bedrooms. */
  boards: number;
}

export type WireKey = 'light' | 'socket' | 'power' | 'main' | 'data';
export interface WireRun {
  key: WireKey;
  /** Conductor size, mm² (null = CAT6 / TV cable). */
  sqmm: number | null;
  /** With wastage. */
  m: number;
  /** 90 m coils (CAT6: 305 m boxes). */
  coils: number;
}

export interface Electrical {
  rooms: RoomPoints[];
  totals: Points & { boards: number };
  wires: WireRun[];
  conduitM: number;
  conduitPipes: number;
  circuits: { light: number; socket: number; power: number };
  /** One MCB per circuit + the main DP MCB / isolator. */
  mcb: number;
  /** One 30 mA RCCB for the house. */
  rccb: number;
  dbWays: number;
  earthPits: number;
  /** LED light fittings, ceiling fans, exhaust fans. */
  fixtures: { light: number; fan: number; exhaust: number };
  connectedKw: number;
  demandKw: number;
  mainSqmm: 6 | 10;
  /** Total points (light + fan + exhaust + sockets + AC + TV + data). */
  pointCount: number;
}

/** Points of one room: the type's minimum, more lights / fans in big rooms. */
export function roomElecPoints(type: RoomType | 'open', sqft: number): Points {
  const b = ROOM_POINTS[type] ?? NO_POINTS;
  return {
    ...b,
    light: b.light && type !== 'staircase' ? Math.max(b.light, up(sqft / LIGHT_SQFT)) : b.light,
    fan: b.fan ? Math.max(b.fan, Math.round(sqft / FAN_SQFT)) : 0,
  };
}

/** Where wiring starts: the DB just inside the main door (else the middle of the ground floor). */
function dbPoint(m: House3D): { x: number; z: number } {
  if (m.door) return { x: m.door.x - m.door.nx * 0.5, z: m.door.z - m.door.nz * 0.5 };
  const b = m.storeys[0]?.box;
  return b ? { x: b.x, z: b.z } : { x: 0, z: 0 };
}

/** Distance from the main door to the plot edge it faces (where the meter stands). */
function doorToEdge(m: House3D): number {
  const d = m.door;
  if (!d) return 0;
  return Math.abs(d.nz) >= Math.abs(d.nx) ? Math.max(0, d.nz > 0 ? m.D / 2 - d.z : d.z + m.D / 2) : Math.max(0, d.nx > 0 ? m.W / 2 - d.x : d.x + m.W / 2);
}

const sumPts = (rs: Points[]): Points => rs.reduce((t, r) => ({
  light: t.light + r.light, fan: t.fan + r.fan, exhaust: t.exhaust + r.exhaust, s6: t.s6 + r.s6, s16: t.s16 + r.s16, ac: t.ac + r.ac, tv: t.tv + r.tv, data: t.data + r.data,
}), { ...NO_POINTS });

export function electrical(m: House3D, a: AreaStatement): Electrical {
  const db = dbPoint(m);
  const rooms: RoomPoints[] = [];
  let lightM = 0, socketM = 0, powerM = 0, dataM = 0, conduit = 0;
  const circuits = { light: 0, socket: 0, power: 0 };
  const all = roomsOf(m, a);
  for (const st of m.storeys) {
    const here = all.filter(r => r.st === st);
    let lightPts = 0, socketPts = 0;
    // Open cells of a storey (passages, Brahmasthan) are one lit area: a light per OPEN_SQFT, one shared switchboard.
    const open = here.filter(r => r.sl.type === 'open'), openSqft = open.reduce((t, r) => t + roomSqft(r), 0);
    let openDone = false;
    for (const r of here) {
      if (r.sl.type === 'open' && openDone) continue;
      const isOpen = r.sl.type === 'open';
      if (isOpen) openDone = true;
      const p = isOpen ? { ...NO_POINTS, light: Math.max(1, up(openSqft / OPEN_SQFT)), s6: 1 } : roomElecPoints(r.sl.type, roomSqft(r));
      const lights = p.light + p.fan + p.exhaust, sockets = p.s6 + p.tv, power = p.s16 + p.ac;
      const boards = lights + sockets + power > 0 ? 1 + (BEDROOMS.includes(r.sl.type as RoomType) ? 1 : 0) : 0;
      rooms.push({ ...p, storey: st.index, storeyName: st.name, roomId: isOpen ? null : r.sl.roomId, name: isOpen ? OPEN_NAME : r.sl.name, type: r.sl.type, boards });
      lightPts += lights; socketPts += sockets; circuits.power += power;
      // Home run from the DB to the room's board, then one run per point.
      const route = Math.abs(r.sl.x - db.x) + Math.abs(r.sl.z - db.z) + st.index * STOREY_M + VERT_M, run = pointRun(r.sl);
      if (lights) { lightM += route + lights * run; conduit += route + lights * run; }
      if (sockets) { socketM += route + sockets * run; conduit += route + sockets * run; }
      // Each 16 A / AC point is a radial straight from the DB.
      powerM += power * (route + run); conduit += power * (route + run);
      dataM += (p.tv + p.data) * (route + run); conduit += (p.tv + p.data) > 0 ? route + (p.tv + p.data) * run : 0;
    }
    circuits.light += up(lightPts / POINTS_PER_CIRCUIT);
    circuits.socket += up(socketPts / POINTS_PER_CIRCUIT);
  }
  const totals = sumPts(rooms);
  const connectedKw = (totals.light * LOAD_W.light + totals.fan * LOAD_W.fan + totals.exhaust * LOAD_W.exhaust + totals.s6 * LOAD_W.s6
    + totals.s16 * LOAD_W.s16 + totals.ac * LOAD_W.ac + totals.tv * LOAD_W.tv) / 1000;
  const demandKw = connectedKw * DIVERSITY, mainSqmm: 6 | 10 = demandKw > MAIN_10_KW ? 10 : 6;
  const mainRoute = doorToEdge(m) + METER_M;
  const w = 1 + WIRE_WASTAGE;
  const wire = (key: WireKey, sqmm: number | null, route: number, conductors: number): WireRun => {
    const len = route * conductors * w;
    return { key, sqmm, m: len, coils: up(len / (sqmm == null ? CAT6_BOX_M : COIL_M)) };
  };
  const wires = [
    wire('light', 1.5, lightM, CONDUCTORS), wire('socket', 2.5, socketM, CONDUCTORS), wire('power', 4, powerM, CONDUCTORS),
    wire('main', mainSqmm, mainRoute, CONDUCTORS), wire('data', null, dataM, 1),
  ].filter(x => x.m > 0);
  const outgoing = circuits.light + circuits.socket + circuits.power;
  const conduitM = (conduit + mainRoute) * w;
  return {
    rooms, totals: { ...totals, boards: rooms.reduce((s, r) => s + r.boards, 0) }, wires, conduitM, conduitPipes: up(conduitM / CONDUIT_LEN_M), circuits,
    mcb: outgoing + 1, rccb: 1, dbWays: DB_WAYS.find(n => n >= up(outgoing * 1.2)) ?? DB_WAYS[DB_WAYS.length - 1], earthPits: 1,
    fixtures: { light: totals.light, fan: totals.fan, exhaust: totals.exhaust },
    connectedKw, demandKw, mainSqmm,
    pointCount: totals.light + totals.fan + totals.exhaust + totals.s6 + totals.s16 + totals.ac + totals.tv + totals.data,
  };
}

// ---------- plumbing and sanitary ----------

export type WetKind = 'toilet' | 'kitchen' | 'utility';
export interface WetRoom {
  storey: number;
  storeyName: string;
  roomId: string | null;
  name: string;
  kind: WetKind;
  /** CPVC hot + cold supply (room loops + riser from the overhead tank), metres. */
  cpvcM: number;
  /** UPVC 110 mm soil (WC) and 75 mm waste / vent, metres. */
  soilM: number;
  wasteM: number;
}

export type TapKey = 'basinTap' | 'healthFaucet' | 'showerMixer' | 'bibTap' | 'sinkTap' | 'angleValve' | 'floorTrap';
export type SanitaryKey = 'wc' | 'basin' | 'shower' | 'sink' | 'geyser';

export interface Plumbing {
  rooms: WetRoom[];
  /** With 10 % wastage. */
  cpvcM: number;
  soilM: number;
  wasteM: number;
  /** House drain from the stacks to the septic tank / sewer (110 mm). */
  drainM: number;
  cpvcFittings: number;
  pvcFittings: number;
  /** Inspection chambers: one per stack at ground + one at the outfall. */
  chambers: number;
  taps: Record<TapKey, number>;
  sanitary: Record<SanitaryKey, number>;
  /** Users: bedrooms × 2 + 1. */
  people: number;
  ohTankL: number;
  sumpL: number;
  disposal: 'septic' | 'sewer';
  /** Septic tank liquid volume, m³ (only when disposal = 'septic'). */
  septicM3: number;
}

/** IS 1172: 135 litres per person per day for a house with full flushing. */
export const LPCD = 135;
/** Overhead tank holds one day; the sump (underground tank) two days (supply comes on alternate days in most towns). */
export const SUMP_DAYS = 2;
const OH_SIZES = [500, 750, 1000, 1500, 2000, 3000, 5000, 7500, 10000];
/** IS 2470: about 0.225 m³ of septic tank per user (5 users: 1.5 × 0.75 × 1.0 m liquid). */
export const SEPTIC_M3_PER_USER = 0.225;
const SEPTIC_MIN_M3 = 1.125;
/** Pipe wastage 10 %; fittings: one CPVC fitting per 1.5 m, one UPVC fitting per 2 m. */
export const PIPE_WASTAGE = 0.1;
const CPVC_PER_FITTING = 1.5, PVC_PER_FITTING = 2;
/** Vent pipe above the roof, metres; WC to the shaft, metres; tank stand height, metres. */
const VENT_M = 1, WC_RUN_M = 2, TANK_STAND_M = 1;

/** Taps and valves per wet room. */
const TAPS: Record<WetKind, Partial<Record<TapKey, number>>> = {
  toilet: { basinTap: 1, healthFaucet: 1, showerMixer: 1, bibTap: 1, angleValve: 2, floorTrap: 1 },
  kitchen: { sinkTap: 1, angleValve: 2, floorTrap: 1 },
  utility: { bibTap: 2, floorTrap: 1 },
};

const wetKind = (t: RoomType | 'open'): WetKind | null => (t === 'toilet' || t === 'kitchen' || t === 'utility' ? t : null);

/** Placed furniture of a kind (design.objects). */
export function placedCount(design: VastuState['design'], kind: FurnitureKind): number {
  return (design?.objects ?? []).filter(o => o.kind === kind).length;
}

export function plumbing(m: House3D, a: AreaStatement, design: VastuState['design']): Plumbing {
  const all = roomsOf(m, a), n = m.storeys.length;
  const tankSlab = all.find(r => r.sl.type === 'oh_tank')?.sl, top = m.storeys[n - 1]?.box;
  const tank = tankSlab ? { x: tankSlab.x, z: tankSlab.z } : top ? { x: top.x, z: top.z } : { x: 0, z: 0 };
  const septic = all.find(r => r.sl.type === 'septic')?.sl;
  // Outfall: the septic tank, else the plot edge in front of the main door (sewer line in the road).
  const out = septic ? { x: septic.x, z: septic.z } : m.door ? { x: m.door.x + m.door.nx * doorToEdge(m), z: m.door.z + m.door.nz * doorToEdge(m) } : { x: 0, z: m.D / 2 };
  const rooms: WetRoom[] = [];
  const taps = { basinTap: 0, healthFaucet: 0, showerMixer: 0, bibTap: 0, sinkTap: 0, angleValve: 0, floorTrap: 0 } as Record<TapKey, number>;
  const stacks = new Map<string, { x: number; z: number }>();
  for (const r of all) {
    const kind = wetKind(r.sl.type);
    if (!kind || r.sl.outside) continue;
    const i = r.st.index, wd = r.sl.w + r.sl.d;
    // Supply: down from the tank on the roof to this floor, across to the room, then the loops inside.
    const riser = (n - i) * STOREY_M + TANK_STAND_M + Math.abs(r.sl.x - tank.x) + Math.abs(r.sl.z - tank.z);
    const loops = kind === 'toilet' ? 2 * wd : kind === 'kitchen' ? 1.5 * wd : wd; // toilet hot + cold; kitchen sink hot
    const soilM = kind === 'toilet' ? WC_RUN_M + i * STOREY_M + VENT_M : 0;
    // Waste: floor trap / basin / sink to the stack, the stack down to the ground, the toilet's vent up past the roof.
    const wasteM = wd / 2 + 2 + (kind === 'toilet' ? (n - i) * STOREY_M + VENT_M : i * STOREY_M + VENT_M);
    rooms.push({ storey: i, storeyName: r.st.name, roomId: r.sl.roomId, name: r.sl.name, kind, cpvcM: riser + loops, soilM, wasteM });
    for (const [k, v] of Object.entries(TAPS[kind])) taps[k as TapKey] += v ?? 0;
    stacks.set(`${Math.round(r.sl.x)}|${Math.round(r.sl.z)}`, { x: r.sl.x, z: r.sl.z });
  }
  const drainRaw = [...stacks.values()].reduce((s, p) => s + Math.abs(p.x - out.x) + Math.abs(p.z - out.z), 0);
  const w = 1 + PIPE_WASTAGE, sum = (k: 'cpvcM' | 'soilM' | 'wasteM') => rooms.reduce((s, r) => s + r[k], 0) * w;
  const cpvcM = sum('cpvcM'), soilM = sum('soilM'), wasteM = sum('wasteM'), drainM = drainRaw * w;
  const count = (k: WetKind) => rooms.filter(r => r.kind === k).length;
  const toilets = count('toilet');
  const people = all.filter(r => BEDROOMS.includes(r.sl.type as RoomType)).length * 2 + 1;
  const day = people * LPCD;
  const disposal = septic ? 'septic' : 'sewer';
  return {
    rooms, cpvcM, soilM, wasteM, drainM,
    cpvcFittings: up(cpvcM / CPVC_PER_FITTING), pvcFittings: up((soilM + wasteM + drainM) / PVC_PER_FITTING),
    chambers: stacks.size ? stacks.size + 1 : 0, taps,
    sanitary: {
      wc: Math.max(toilets, placedCount(design, 'wc')), basin: Math.max(toilets, placedCount(design, 'basin')),
      shower: Math.max(toilets, placedCount(design, 'shower')), sink: count('kitchen'), geyser: toilets,
    },
    people, ohTankL: OH_SIZES.find(s => s >= day) ?? up(day / 1000) * 1000, sumpL: up((day * SUMP_DAYS) / 1000) * 1000,
    disposal, septicM3: disposal === 'septic' ? Math.max(SEPTIC_MIN_M3, people * SEPTIC_M3_PER_USER) : 0,
  };
}

// ---------- false ceiling ----------

/** Suggested ceiling when the user has not picked one: cove in living / lounge / dining / master, plain in bedrooms. */
export const CEILING_SUGGEST: Partial<Record<RoomType, CeilingKind>> = {
  living: 'cove', lounge: 'cove', dining: 'cove', master_bedroom: 'cove',
  bedroom: 'plain', kids_bedroom: 'plain', guest_bedroom: 'plain',
};
/** Rooms that never get a false ceiling. */
const NO_CEILING: (RoomType | 'open')[] = ['open', 'staircase', 'parking', 'balcony', 'lift', 'ug_water', 'oh_tank', 'septic'];
/** Gypsum board wastage 10 %; coffered panels need ≈ 35 % more board (beam sides). */
export const BOARD_WASTAGE = 0.1;
const COFFER_EXTRA = 0.25;
/** Cove: a 1 ft vertical drop + return all round (board), LED strip set 1.5 ft in from each wall. */
const COVE_DROP_FT = 1, COVE_INSET_FT = 1.5;
/** GI ceiling section at 1.5 ft (457 mm) centres + intermediate channel at 4 ft (1.2 m) centres. */
const SECTION_FT = 1.5, CHANNEL_FT = 4;
/** One downlight per 25 sq ft. */
export const DOWNLIGHT_SQFT = 25;

export interface CeilingRoom {
  storey: number;
  storeyName: string;
  roomId: string;
  name: string;
  type: RoomType | 'open';
  sqft: number;
  kind: CeilingKind;
  /** No choice saved for this room: `kind` is the suggestion. */
  suggested: boolean;
  boardSqft: number;
  /** Perimeter channel round the walls, rft. */
  perimeterRft: number;
  /** Ceiling section + intermediate channel, rft. */
  sectionRft: number;
  ledRft: number;
  downlights: number;
}

export interface CeilingPlan {
  rooms: CeilingRoom[];
  /** Totals of the rooms that get a ceiling. */
  sqft: number;
  bySqft: Record<Exclude<CeilingKind, 'none'>, number>;
  boardSqft: number;
  perimeterRft: number;
  sectionRft: number;
  ledRft: number;
  downlights: number;
}

/** LED ring set `inset` feet in from the walls, rft. */
const ring = (w: number, d: number, inset: number) => 2 * (Math.max(0, w - 2 * inset) + Math.max(0, d - 2 * inset));

/**
 * Quantities of one ceiling over a carpet of w × d feet. Board: plain = the area; coffered + 25 % (beam sides);
 * cove / peripheral = + a 1 ft drop all round; layered (two POP steps) + 15 % + a 1.5 ft drop; slats = a backing
 * board under the battens; stretch = only its gypsum frame (1.5 ft all round; the membrane is priced per sq ft).
 * LED: cove / coffered / peripheral one ring 1.5 ft in, layered a second ring 3 ft in. `lights` = downlights chosen.
 */
export function ceilingQty(kind: CeilingKind, w: number, d: number, lights?: number) {
  const sqft = w * d, per = 2 * (w + d);
  if (kind === 'none' || sqft <= 0) return { boardSqft: 0, perimeterRft: 0, sectionRft: 0, ledRft: 0, downlights: 0 };
  const board = kind === 'stretch' ? per * 1.5
    : sqft * (1 + (kind === 'coffered' ? COFFER_EXTRA : kind === 'layered' ? 0.15 : 0))
      + (kind === 'cove' || kind === 'peripheral' ? per * COVE_DROP_FT : kind === 'layered' ? per * 1.5 : 0);
  const led = kind === 'plain' || kind === 'slats' || kind === 'stretch' ? 0
    : ring(w, d, COVE_INSET_FT) + (kind === 'layered' ? ring(w, d, 2 * COVE_INSET_FT) : 0);
  return {
    boardSqft: board * (1 + BOARD_WASTAGE), perimeterRft: per, sectionRft: sqft / SECTION_FT + sqft / CHANNEL_FT,
    ledRft: led, downlights: lights != null ? Math.max(0, Math.round(lights)) : up(sqft / DOWNLIGHT_SQFT),
  };
}

export function ceilingPlan(m: House3D, a: AreaStatement, design: VastuState['design']): CeilingPlan {
  const rooms: CeilingRoom[] = [];
  for (const r of roomsOf(m, a)) {
    if (!r.sl.roomId || r.sl.outside || NO_CEILING.includes(r.sl.type)) continue;
    const choice = design?.ceiling?.[r.sl.roomId], saved = choice?.kind;
    const kind = saved ?? CEILING_SUGGEST[r.sl.type as RoomType] ?? 'none';
    rooms.push({
      storey: r.st.index, storeyName: r.st.name, roomId: r.sl.roomId, name: r.sl.name, type: r.sl.type, sqft: r.ra.carpetSqft, kind, suggested: !saved,
      ...ceilingQty(kind, r.ra.carpetW, r.ra.carpetD, choice?.lights),
    });
  }
  const on = rooms.filter(r => r.kind !== 'none'), tot = (k: 'boardSqft' | 'perimeterRft' | 'sectionRft' | 'ledRft' | 'downlights' | 'sqft') => on.reduce((s, r) => s + r[k], 0);
  const by = (k: CeilingKind) => on.filter(r => r.kind === k).reduce((s, r) => s + r.sqft, 0);
  return {
    rooms, sqft: tot('sqft'), bySqft: {
      plain: by('plain'), cove: by('cove'), coffered: by('coffered'), peripheral: by('peripheral'), slats: by('slats'), layered: by('layered'), stretch: by('stretch'),
    },
    boardSqft: tot('boardSqft'), perimeterRft: tot('perimeterRft'), sectionRft: tot('sectionRft'), ledRft: tot('ledRft'), downlights: tot('downlights'),
  };
}

// ---------- furniture schedule ----------

/** Default furniture rates, ₹ per piece (mid-range, Rajasthan 2026, with fitting). */
export const FURNITURE_RATES: Record<FurnitureKind, number> = {
  bed: 35000, wardrobe: 45000, safe: 15000, mirror: 3000, sofa: 40000, tv: 45000, dining: 30000, plant: 1500,
  counter: 60000, stove: 15000, fridge: 30000, mandir: 20000, desk: 10000, washer: 25000, shoerack: 6000,
  wc: 12000, basin: 6000, shower: 8000,
};

export interface FurnitureLine {
  kind: FurnitureKind;
  label: string;
  count: number;
  /** WC / basin / shower: costed with the sanitary ware (plumbing), not here. */
  bath: boolean;
}

/** Placed furniture counted by kind (unknown kinds skipped), most first. */
export function furnitureSchedule(design: VastuState['design']): FurnitureLine[] {
  const n = new Map<FurnitureKind, number>();
  for (const o of design?.objects ?? []) if (o.kind in FURNITURE) n.set(o.kind as FurnitureKind, (n.get(o.kind as FurnitureKind) ?? 0) + 1);
  return [...n.entries()]
    .map(([kind, count]) => ({ kind, label: FURNITURE[kind].label, count, bath: FURNITURE[kind].group === 'bath' }))
    .sort((p, q) => q.count - p.count || p.label.localeCompare(q.label));
}

// ---------- all together ----------

export interface Engineering {
  elec: Electrical;
  plumb: Plumbing;
  ceiling: CeilingPlan;
  furniture: FurnitureLine[];
  /** Room Design quantities: wall finishes, floor borders, bathroom and kitchen items (lib/roomDesign.ts). */
  rooms: RoomDesignQty;
}

export function engineering(m: House3D, a: AreaStatement, design: VastuState['design']): Engineering {
  return { elec: electrical(m, a), plumb: plumbing(m, a, design), ceiling: ceilingPlan(m, a, design), furniture: furnitureSchedule(design), rooms: houseDesignQty(m, design) };
}

/** Engineering rates (₹) added to the cost estimate; merged into Rates. */
export interface EngRates {
  /** Point wiring: wire, conduit, switch, plate and labour, per point. */
  elecPoint: number;
  mcb: number;
  rccb: number;
  earthing: number;
  /** Main cable meter → DB, per metre. */
  mainCable: number;
  lightFixture: number;
  fan: number;
  exhaust: number;
  /** Pipes, fittings, chambers and labour per toilet / per kitchen or utility. */
  toiletPlumbing: number;
  kitchenPlumbing: number;
  wc: number;
  basin: number;
  shower: number;
  sink: number;
  geyser: number;
  /** Taps and valves, average per piece. */
  tap: number;
  /** Overhead tank (plastic) and sump (RCC), per litre. */
  ohTank: number;
  sump: number;
  septic: number;
  /** False ceiling, per sq ft (board + framing + labour + putty). */
  ceilPlain: number;
  ceilCove: number;
  ceilCoffered: number;
  ceilPeripheral: number;
  ceilSlats: number;
  ceilLayered: number;
  /** Stretch membrane incl. its frame, per sq ft. */
  ceilStretch: number;
  /** Room Design (lib/roomDesign.ts): wall finishes per sq ft (material + fixing), LED / border per rft, items per piece. */
  wallStone: number;
  wallpaper: number;
  wallWood: number;
  wallFluted: number;
  dado: number;
  featureLed: number;
  floorBorder: number;
  bathTile: number;
  vanity: number;
  wcWall: number;
  /** Shower glass partition, per sq ft. */
  glassPartition: number;
  tub: number;
  niche: number;
  mirrorCab: number;
  /** Modular kitchen: base and wall cabinets per rft, tall unit per piece; counter and backsplash per sq ft. */
  kitBase: number;
  kitWall: number;
  kitTall: number;
  counterStone: number;
  splash: number;
  hob: number;
  chimney: number;
  island: number;
  /** Cove LED strip with driver, per rft. */
  coveLed: number;
  downlight: number;
  /** Per furniture kind; missing kinds use FURNITURE_RATES. */
  furniture: Partial<Record<FurnitureKind, number>>;
}

export const ENG_RATE_DEFAULTS: EngRates = {
  elecPoint: 1200, mcb: 450, rccb: 3500, earthing: 6000, mainCable: 180, lightFixture: 600, fan: 2500, exhaust: 1200,
  toiletPlumbing: 25000, kitchenPlumbing: 10000, wc: 12000, basin: 6000, shower: 8000, sink: 7000, geyser: 9000, tap: 1500,
  ohTank: 8, sump: 12, septic: 45000,
  ceilPlain: 85, ceilCove: 110, ceilCoffered: 140, ceilPeripheral: 120, ceilSlats: 260, ceilLayered: 150, ceilStretch: 220, coveLed: 60, downlight: 450,
  wallStone: 260, wallpaper: 90, wallWood: 380, wallFluted: 450, dado: 220, featureLed: 80, floorBorder: 250,
  bathTile: 110, vanity: 25000, wcWall: 9000, glassPartition: 650, tub: 35000, niche: 3500, mirrorCab: 8000,
  kitBase: 3500, kitWall: 2500, kitTall: 30000, counterStone: 450, splash: 300, hob: 15000, chimney: 18000, island: 60000,
  furniture: {},
};

export type EngCostKey = Exclude<keyof EngRates, 'furniture'> | 'furniture';

/** Cost lines of the engineering items (electrical, plumbing / sanitary, false ceiling, furniture). */
export function engineeringCostLines(e: Engineering, r: Rates): CostLine[] {
  const L = (key: EngCostKey, qty: number, unit: CostLine['unit'], rate: number, item?: string): CostLine =>
    ({ key, qty, unit, rate, amount: qty * rate, ...(item != null ? { item } : {}) });
  const { elec, plumb, ceiling } = e, q = e.rooms;
  const wet = (k: WetKind) => plumb.rooms.filter(x => x.kind === k).length;
  const taps = Object.values(plumb.taps).reduce((s, v) => s + v, 0) - plumb.taps.floorTrap;
  const main = elec.wires.find(w => w.key === 'main')?.m ?? 0;
  const lines = [
    L('elecPoint', elec.pointCount, 'nos', r.elecPoint),
    L('mcb', elec.mcb, 'nos', r.mcb),
    L('rccb', elec.rccb, 'nos', r.rccb),
    L('earthing', elec.earthPits, 'nos', r.earthing),
    L('mainCable', main / CONDUCTORS, 'm', r.mainCable),
    L('lightFixture', elec.fixtures.light, 'nos', r.lightFixture),
    L('fan', elec.fixtures.fan, 'nos', r.fan),
    L('exhaust', elec.fixtures.exhaust, 'nos', r.exhaust),
    L('toiletPlumbing', wet('toilet'), 'nos', r.toiletPlumbing),
    L('kitchenPlumbing', wet('kitchen') + wet('utility'), 'nos', r.kitchenPlumbing),
    L('wc', plumb.sanitary.wc, 'nos', r.wc),
    L('basin', plumb.sanitary.basin, 'nos', r.basin),
    L('shower', plumb.sanitary.shower, 'nos', r.shower),
    L('sink', plumb.sanitary.sink, 'nos', r.sink),
    L('geyser', plumb.sanitary.geyser, 'nos', r.geyser),
    L('tap', taps, 'nos', r.tap),
    L('ohTank', plumb.ohTankL, 'litre', r.ohTank),
    L('sump', plumb.sumpL, 'litre', r.sump),
    ...(plumb.disposal === 'septic' ? [L('septic', 1, 'nos', r.septic)] : []),
    L('ceilPlain', ceiling.bySqft.plain, 'sqft', r.ceilPlain),
    L('ceilCove', ceiling.bySqft.cove, 'sqft', r.ceilCove),
    L('ceilCoffered', ceiling.bySqft.coffered, 'sqft', r.ceilCoffered),
    L('ceilPeripheral', ceiling.bySqft.peripheral, 'sqft', r.ceilPeripheral),
    L('ceilSlats', ceiling.bySqft.slats, 'sqft', r.ceilSlats),
    L('ceilLayered', ceiling.bySqft.layered, 'sqft', r.ceilLayered),
    L('ceilStretch', ceiling.bySqft.stretch, 'sqft', r.ceilStretch),
    L('coveLed', ceiling.ledRft, 'rft', r.coveLed),
    L('downlight', ceiling.downlights, 'nos', r.downlight),
    ...(q ? [
      L('wallStone', q.wallStone, 'sqft', r.wallStone), L('wallpaper', q.wallpaper, 'sqft', r.wallpaper),
      L('wallWood', q.wallWood, 'sqft', r.wallWood), L('wallFluted', q.wallFluted, 'sqft', r.wallFluted),
      L('dado', q.dado, 'sqft', r.dado), L('featureLed', q.featureLed, 'rft', r.featureLed), L('floorBorder', q.borderRft, 'rft', r.floorBorder),
      L('bathTile', q.bathTile, 'sqft', r.bathTile), L('vanity', q.vanity, 'nos', r.vanity), L('wcWall', q.wcWall, 'nos', r.wcWall),
      L('glassPartition', q.glass, 'sqft', r.glassPartition), L('tub', q.tub, 'nos', r.tub), L('niche', q.niche, 'nos', r.niche),
      L('mirrorCab', q.mirrorCab, 'nos', r.mirrorCab), L('kitBase', q.kitBase, 'rft', r.kitBase), L('kitWall', q.kitWall, 'rft', r.kitWall),
      L('kitTall', q.kitTall, 'nos', r.kitTall), L('counterStone', q.counterSqft, 'sqft', r.counterStone), L('splash', q.splashSqft, 'sqft', r.splash),
      L('hob', q.hob, 'nos', r.hob), L('chimney', q.chimney, 'nos', r.chimney), L('island', q.island, 'nos', r.island),
    ] : []),
    ...e.furniture.filter(f => !f.bath).map(f => L('furniture', f.count, 'nos', r.furniture[f.kind] ?? FURNITURE_RATES[f.kind], f.kind)),
  ];
  return lines.filter(l => l.qty > 0);
}

// ---------- project plan ----------

export type PhaseKey = 'site' | 'foundation' | 'frame' | 'brickwork' | 'roughin' | 'plaster' | 'ceiling' | 'flooring' | 'doors' | 'painting' | 'fixtures' | 'handover';
export interface Phase {
  key: PhaseKey;
  /** Storey name for 'frame' phases. */
  storey?: string;
  /** Weeks from the start (start inclusive, end exclusive). */
  start: number;
  end: number;
  weeks: number;
}
export type PayKey = 'advance' | 'foundation' | 'slab' | 'brickwork' | 'plaster' | 'flooring' | 'painting' | 'handover';
export interface PaymentStep {
  key: PayKey;
  storey?: string;
  pct: number;
  /** Due at the end of this week. */
  week: number;
  amount: number;
}
export interface ProjectPlan {
  phases: Phase[];
  totalWeeks: number;
  payments: PaymentStep[];
}

/**
 * Weeks per phase for a 1000 sq ft storey with a normal crew (scaled by √(area / 1000), clamped 0.7–2):
 * site 1.5, foundation + plinth 3, columns + slab 4 per storey (incl. 14 days curing before de-shuttering),
 * brickwork 2.5, electrical / plumbing chasing 1.5, plaster 2.5, flooring 2, doors 1.5, painting 2 per storey,
 * fixtures 1 + 0.5 per storey, handover 1. False ceiling: ≈ 500 sq ft per week.
 */
export const PHASE_WEEKS = { site: 1.5, foundation: 3, frame: 4, brickwork: 2.5, roughin: 1.5, plaster: 2.5, flooring: 2, doors: 1.5, painting: 2, fixtures: 0.5, ceilingSqftPerWeek: 500 };
/** Payment milestones, % of the total: advance 10, plinth 15, slabs 30 (shared by storeys), brickwork 10, plaster 10, flooring 10, painting + doors 10, handover 5. */
export const PAYMENT_PCT = { advance: 10, foundation: 15, slab: 30, brickwork: 10, plaster: 10, flooring: 10, painting: 10, handover: 5 };

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const wk = (x: number) => Math.max(1, Math.round(x));

/** Construction programme (sequential phases with sensible overlaps) and the payment schedule against `total` (₹). */
export function projectPlan(m: House3D, a: AreaStatement, ceilingSqft: number, total: number): ProjectPlan {
  const k = (sqft: number) => clamp(Math.sqrt(sqft / 1000), 0.7, 2);
  const kGround = k(a.footprintSqft), kAll = a.storeys.reduce((s, st) => s + k(st.builtUpSqft), 0) || kGround;
  const phases: Phase[] = [];
  const add = (key: PhaseKey, start: number, weeks: number, minEnd = 0, storey?: string): Phase => {
    const p: Phase = { key, start, weeks, end: Math.max(start + weeks, minEnd), ...(storey != null ? { storey } : {}) };
    p.weeks = p.end - p.start;
    phases.push(p);
    return p;
  };
  const W = PHASE_WEEKS;
  const site = add('site', 0, wk(W.site * kGround));
  const found = add('foundation', site.end, wk(W.foundation * kGround));
  const frames: Phase[] = [];
  let at = found.end;
  for (const st of a.storeys) { const f = add('frame', at, wk(W.frame * k(st.builtUpSqft)), 0, st.name); frames.push(f); at = f.end; }
  const lastFrame = frames[frames.length - 1] ?? found;
  // Brickwork starts once the ground slab is off its props, while upper storeys are still being cast.
  const brick = add('brickwork', (frames[0] ?? found).end, wk(W.brickwork * kAll), lastFrame.end + 1);
  const rough = add('roughin', brick.start + Math.ceil(brick.weeks / 2), wk(W.roughin * kAll), brick.end + 1);
  const plaster = add('plaster', rough.end, wk(W.plaster * kAll));
  const ceil = ceilingSqft > 0 ? add('ceiling', plaster.end, wk(ceilingSqft / W.ceilingSqftPerWeek)) : null;
  const floor = add('flooring', plaster.end, wk(W.flooring * kAll));
  add('doors', floor.start + Math.ceil(floor.weeks / 2), wk(W.doors * kAll), floor.end);
  const paint = add('painting', Math.max(floor.end, ceil?.end ?? 0), wk(W.painting * kAll));
  const fix = add('fixtures', paint.start + Math.ceil(paint.weeks / 2), wk(1 + W.fixtures * a.storeys.length), paint.end);
  const hand = add('handover', Math.max(...phases.map(p => p.end)), 1);
  const P = PAYMENT_PCT, n = frames.length || 1;
  const pay = (key: PayKey, pct: number, week: number, storey?: string): PaymentStep => ({ key, pct, week, amount: (total * pct) / 100, ...(storey != null ? { storey } : {}) });
  // Slab share split evenly; the last slab takes the rounding so the schedule sums to exactly 100 %.
  const share = Math.floor((P.slab / n) * 100) / 100;
  const payments = [
    pay('advance', P.advance, 0),
    pay('foundation', P.foundation, found.end),
    ...frames.map((f, i) => pay('slab', i === frames.length - 1 ? r2(P.slab - share * (n - 1)) : share, f.end, f.storey)),
    pay('brickwork', P.brickwork, brick.end),
    pay('plaster', P.plaster, plaster.end),
    pay('flooring', P.flooring, floor.end),
    pay('painting', P.painting, Math.max(paint.end, fix.end)),
    pay('handover', P.handover, hand.end),
  ];
  return { phases, totalWeeks: hand.end, payments };
}
