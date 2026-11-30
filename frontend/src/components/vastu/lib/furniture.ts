// Furniture in the 3D house (Leadhood only): what each object is, where vastu wants it and which way it should face,
// placing it in a room (wall items snap to a wall) and furnishing a whole house. Positions are scene metres of a
// storey (see house3d.ts); `rot` = direction the object's FRONT faces, degrees clockwise from the plan's up side.

import { norm } from './geo';
import type { Fx, RoomType, VastuState, Zone16 } from './types';
import { zone16 } from './vastu';
import type { House3D, Slab3D } from './house3d';

export type FurnitureKind =
  | 'bed' | 'wardrobe' | 'sofa' | 'tv' | 'dining' | 'counter' | 'stove' | 'fridge' | 'mandir' | 'mirror'
  | 'desk' | 'safe' | 'plant' | 'washer' | 'shoerack' | 'wc' | 'basin' | 'shower';

/** An object rebuilt from a photo by the AI: simple parts in metres (origin = footprint centre, front = +z). */
export interface CustomModel {
  label: string;
  size: { w: number; d: number; h: number };
  wall: boolean;
  parts: { shape: 'box' | 'cylinder' | 'sphere' | 'cone'; pos: number[]; size: number[]; rot: number[]; color: string; finish: string; material?: string | null }[];
  /** Real material swatches made from the photo (storage keys), by part material name. */
  textures?: { material: string; key: string }[];
}

export interface FurnitureItem {
  id: string;
  kind: FurnitureKind;
  storey: number;
  x: number;
  z: number;
  rot: number;
  /** Main colour (RGB number), e.g. read from a photo; absent = the model's own colour. */
  tint?: number | null;
  /** Made from a photo: drawn from these parts instead of the built-in model; `kind` still sets the vastu rules. */
  custom?: CustomModel | null;
  /** Interior library item (lib/furnitureCatalog.ts id): drawn from its model; `kind` still sets the vastu rules. */
  item?: string;
  /** Size of the library item when it was placed (so a saved design keeps its footprint). */
  dims?: ItemDims | null;
  /** Height of the bottom above the floor set by hand (wall items raised / lowered); absent = the item's own. */
  lift?: number;
}

/** Size and mounting of a library item (metres; front faces +z). */
export interface ItemDims {
  w: number;
  d: number;
  h: number;
  /** Backs onto a wall at `lift` (mirror, TV). */
  wall?: boolean;
  lift?: number;
  /** You cannot walk through it (absent = standing items are solid, wall / hanging ones are not). */
  solid?: boolean;
}

/** Size, mounting and solidity of a placed object: a photo-made model, a library item, else its kind. */
export function furnitureDef(it: Pick<FurnitureItem, 'kind' | 'custom' | 'dims' | 'lift'>): { w: number; d: number; h: number; wall: boolean; lift: number; solid: boolean } {
  let base: { w: number; d: number; h: number; wall: boolean; lift: number; solid: boolean };
  if (it.custom) base = { ...it.custom.size, wall: it.custom.wall, lift: it.custom.wall ? 1.0 : 0, solid: !it.custom.wall };
  else if (it.dims) base = { w: it.dims.w, d: it.dims.d, h: it.dims.h, wall: !!it.dims.wall, lift: it.dims.lift ?? 0, solid: it.dims.solid ?? !it.dims.wall };
  else { const f = FURNITURE[it.kind]; base = { w: f.w, d: f.d, h: f.h, wall: !!f.wall, lift: f.lift ?? 0, solid: f.solid }; }
  // raised off the floor by hand (a lamp on a table): you walk under / around it, it stands on nothing
  return it.lift != null ? { ...base, lift: it.lift, solid: base.solid && (base.wall || it.lift < 0.05) } : base;
}

export interface FurnitureDef {
  kind: FurnitureKind;
  label: string;
  /** Width (along its front), depth, height in metres. */
  w: number;
  d: number;
  h: number;
  /** Hangs on a wall (snaps to the nearest wall, back against it). */
  wall?: boolean;
  /** Height of the bottom above the floor (wall items). */
  lift?: number;
  /** You cannot walk through it. */
  solid: boolean;
  group: 'bedroom' | 'living' | 'kitchen' | 'pooja' | 'bath' | 'other';
}

export const FURNITURE: Record<FurnitureKind, FurnitureDef> = {
  bed: { kind: 'bed', label: 'Bed (queen)', w: 1.6, d: 2.1, h: 0.55, solid: true, group: 'bedroom' },
  wardrobe: { kind: 'wardrobe', label: 'Wardrobe', w: 1.8, d: 0.6, h: 2.1, solid: true, group: 'bedroom' },
  safe: { kind: 'safe', label: 'Locker / safe', w: 0.6, d: 0.55, h: 1.2, solid: true, group: 'bedroom' },
  mirror: { kind: 'mirror', label: 'Mirror', w: 0.8, d: 0.04, h: 1.2, wall: true, lift: 0.6, solid: false, group: 'bedroom' },
  sofa: { kind: 'sofa', label: 'Sofa (3 seater)', w: 2.1, d: 0.9, h: 0.85, solid: true, group: 'living' },
  tv: { kind: 'tv', label: 'TV (55 inch)', w: 1.25, d: 0.06, h: 0.72, wall: true, lift: 1.0, solid: false, group: 'living' },
  dining: { kind: 'dining', label: 'Dining table (6)', w: 1.8, d: 0.9, h: 0.75, solid: true, group: 'living' },
  plant: { kind: 'plant', label: 'Plant', w: 0.45, d: 0.45, h: 1.1, solid: true, group: 'other' },
  counter: { kind: 'counter', label: 'Kitchen counter', w: 2.4, d: 0.6, h: 0.9, solid: true, group: 'kitchen' },
  stove: { kind: 'stove', label: 'Stove / hob', w: 0.75, d: 0.6, h: 0.95, solid: true, group: 'kitchen' },
  fridge: { kind: 'fridge', label: 'Fridge', w: 0.75, d: 0.7, h: 1.8, solid: true, group: 'kitchen' },
  mandir: { kind: 'mandir', label: 'Mandir', w: 0.9, d: 0.5, h: 1.6, solid: true, group: 'pooja' },
  desk: { kind: 'desk', label: 'Study table', w: 1.2, d: 0.6, h: 0.75, solid: true, group: 'other' },
  washer: { kind: 'washer', label: 'Washing machine', w: 0.6, d: 0.6, h: 0.85, solid: true, group: 'other' },
  shoerack: { kind: 'shoerack', label: 'Shoe rack', w: 0.9, d: 0.35, h: 0.9, solid: true, group: 'other' },
  wc: { kind: 'wc', label: 'WC (wall-hung)', w: 0.4, d: 0.6, h: 0.8, solid: true, group: 'bath' },
  basin: { kind: 'basin', label: 'Washbasin + mirror', w: 0.6, d: 0.45, h: 0.85, wall: true, lift: 0, solid: true, group: 'bath' },
  shower: { kind: 'shower', label: 'Shower (glass)', w: 0.9, d: 0.9, h: 2.0, solid: true, group: 'bath' },
};

/**
 * Vastu rule of each object: `where` = good zones of the room (bearing from the room centre to the object), `face` =
 * good compass directions for the object's front. Bed: the head is the back, so a front facing N / E = head S / W.
 * Stove: the cook stands in front facing it, so front W = cook faces E.
 */
interface Rule { where?: Zone16[]; avoid?: Zone16[]; face?: Zone16[]; why: string }
const D = (...z: Zone16[]) => z;
export const FURNITURE_RULES: Record<FurnitureKind, Rule> = {
  bed: { where: D('SW', 'SSW', 'WSW', 'S', 'W'), face: D('N', 'NNE', 'NNW', 'E', 'ENE', 'ESE', 'NE'), why: 'Head towards south or west for sound sleep; bed in the south-west of the room.' },
  wardrobe: { where: D('SW', 'SSW', 'WSW', 'S', 'W'), face: D('N', 'NNE', 'NNW', 'E', 'ENE', 'ESE', 'NE'), why: 'Heavy storage in the south-west, opening towards north or east.' },
  safe: { where: D('SW', 'SSW', 'WSW', 'S', 'W'), face: D('N', 'NNE', 'NNW'), why: 'Locker in the south-west, opening to the north (Kuber) for wealth.' },
  mirror: { where: D('N', 'NNE', 'NE', 'ENE', 'E', 'NNW'), face: D('S', 'SSW', 'SSE', 'W', 'WSW', 'WNW', 'SW'), why: 'Mirrors on the north or east wall; never facing the bed.' },
  sofa: { where: D('SW', 'SSW', 'WSW', 'S', 'W'), face: D('N', 'NNE', 'NNW', 'E', 'ENE', 'ESE', 'NE'), why: 'Heavy seating in the south / west, so people sit facing north or east.' },
  tv: { where: D('SE', 'SSE', 'ESE', 'E', 'N'), face: D('N', 'NNW', 'NNE', 'W', 'WNW', 'WSW', 'NW'), why: 'TV (fire element) on the south-east or east wall.' },
  dining: { where: D('W', 'WSW', 'WNW', 'E', 'N', 'NW'), why: 'Dining in the west or east; family eats facing east or north.' },
  plant: { where: D('N', 'NNE', 'NE', 'ENE', 'E', 'NNW'), why: 'Plants bring growth in the north and east.' },
  counter: { where: D('SE', 'SSE', 'ESE', 'S', 'E'), why: 'Kitchen platform along the south-east walls.' },
  stove: { where: D('SE', 'SSE', 'ESE'), face: D('W', 'WSW', 'WNW'), why: 'Stove in the south-east corner, the cook facing east.' },
  fridge: { where: D('SW', 'SSW', 'WSW', 'S', 'W', 'NW'), avoid: D('NE'), why: 'Fridge in the south-west or north-west, never north-east.' },
  mandir: { where: D('NE', 'NNE', 'ENE', 'N', 'E'), face: D('W', 'WSW', 'WNW', 'E', 'ENE', 'ESE'), why: 'Mandir in the north-east; idols facing west so you pray facing east.' },
  desk: { where: D('N', 'NNE', 'NE', 'E', 'ENE', 'W'), face: D('S', 'SSW', 'SSE', 'W', 'WSW', 'WNW', 'SW'), why: 'Study facing north or east helps focus.' },
  washer: { where: D('NW', 'WNW', 'NNW', 'SE', 'SSE', 'ESE'), why: 'Washing machine in the north-west (air) or south-east.' },
  shoerack: { where: D('S', 'SSW', 'W', 'WSW', 'WNW', 'SSE'), avoid: D('NE', 'NNE', 'ENE'), why: 'Shoes in the south or west, never north-east.' },
  wc: { where: D('W', 'WNW', 'NW', 'S', 'SSW'), avoid: D('NE', 'NNE', 'ENE'), face: D('N', 'NNW', 'NNE', 'S', 'SSE', 'SSW'), why: 'WC seat in the west / north-west of the bathroom, on the north-south axis (you sit facing north or south).' },
  basin: { where: D('N', 'NNE', 'NE', 'ENE', 'E'), face: D('S', 'SSW', 'SSE', 'W', 'WSW', 'WNW'), why: 'Washbasin on the north or east wall (water), so you face north or east while washing.' },
  shower: { where: D('N', 'NNE', 'NE', 'ENE', 'E', 'NNW'), why: 'Bathing area in the north or east of the bathroom.' },
};

/** Compass bearing of a scene direction given as an angle from the plan's up side. */
const compass = (sceneDeg: number, s: Pick<VastuState, 'rot' | 'decl'>) => norm(sceneDeg + s.rot - (+s.decl || 0));
/** Angle (from the plan's up side, clockwise) of a scene vector. */
const sceneAngle = (dx: number, dz: number) => norm(Math.atan2(dx, -dz) * 180 / Math.PI);

export interface FurnitureCheck {
  fx: Fx;
  /** Zone of the object in its room, and the compass direction its front faces. */
  zone: Zone16 | null;
  faces: Zone16;
  why: string;
  room: Slab3D | null;
}

/** Room under a point on a storey. */
const roomAt = (m: House3D, storey: number, x: number, z: number) =>
  m.storeys[storey]?.slabs.find(sl => !sl.outside && Math.abs(x - sl.x) <= sl.w / 2 + 1e-6 && Math.abs(z - sl.z) <= sl.d / 2 + 1e-6) ?? null;

/** Vastu verdict of one placed object. */
export function checkFurniture(it: FurnitureItem, m: House3D, s: Pick<VastuState, 'rot' | 'decl'>): FurnitureCheck {
  const rule = FURNITURE_RULES[it.kind], room = roomAt(m, it.storey, it.x, it.z);
  const faces = zone16(compass(it.rot, s));
  // Within ~15 cm of the room centre there is no direction to speak of.
  const off = room ? Math.hypot(it.x - room.x, it.z - room.z) : 0;
  const zone = room && off > 0.15 ? zone16(compass(sceneAngle(it.x - room.x, it.z - room.z), s)) : null;
  let fx: Fx = 'good';
  if (zone && rule.avoid?.includes(zone)) fx = 'bad';
  else if (zone && rule.where && !rule.where.includes(zone)) fx = 'ok';
  if (rule.face && !rule.face.includes(faces)) fx = fx === 'good' ? 'ok' : 'bad';
  return { fx, zone, faces, why: rule.why, room };
}

/** The best of the four wall-aligned directions for an object's front (by its facing rule). */
export function bestRotation(kind: FurnitureKind, s: Pick<VastuState, 'rot' | 'decl'>): number {
  const rule = FURNITURE_RULES[kind];
  if (!rule.face) return 180;
  return [180, 0, 90, 270].find(r => rule.face!.includes(zone16(compass(r, s)))) ?? 180;
}

/** Footprint half-sizes on the floor for a rotation (90° turns swap width and depth). */
export function footprint(it: Pick<FurnitureItem, 'kind' | 'rot' | 'custom' | 'dims'>): { hx: number; hz: number } {
  const d = furnitureDef(it), side = Math.round(norm(it.rot) / 90) % 2 === 1;
  return side ? { hx: d.d / 2, hz: d.w / 2 } : { hx: d.w / 2, hz: d.d / 2 };
}

/** Standing furniture placed by hand backs onto a wall only when this close to it (metres). */
export const SNAP_M = 0.35;

/**
 * Put an object where the user tapped: kept inside the room; a wall item goes onto the nearest wall of the room,
 * back against it, facing into the room. `rot` defaults to the vastu-best direction. Placed by hand ('near'),
 * standing furniture backs onto the wall behind it only when within SNAP_M of it, so it does not jump.
 */
export function placeFurniture(
  kind: FurnitureKind, m: House3D, storey: number, x: number, z: number, s: Pick<VastuState, 'rot' | 'decl'>,
  rot?: number, id?: string, snap: 'near' | 'always' | 'never' = 'near', custom?: CustomModel | null,
  extra?: Pick<FurnitureItem, 'item' | 'dims' | 'lift'>,
): FurnitureItem | null {
  const room = roomAt(m, storey, x, z);
  if (!room) return null;
  const more = extra ? Object.fromEntries(Object.entries(extra).filter(([, v]) => v != null)) as Pick<FurnitureItem, 'item' | 'dims' | 'lift'> : {};
  const def = furnitureDef({ kind, custom, ...more });
  let r = rot ?? bestRotation(kind, s);
  let px = x, pz = z;
  if (def.wall) {
    // nearest wall: left / right / top / bottom edge of the room
    const gaps = [
      { r: 90, d: x - (room.x - room.w / 2) }, { r: 270, d: room.x + room.w / 2 - x },
      { r: 180, d: z - (room.z - room.d / 2) }, { r: 0, d: room.z + room.d / 2 - z },
    ].sort((a, b) => a.d - b.d);
    r = gaps[0].r;
    const side = r === 90 ? 3 : r === 270 ? 1 : r === 180 ? 0 : 2, inset = wallClear(m, storey, room, side) + def.d / 2;
    if (r === 90) px = room.x - room.w / 2 + inset; else if (r === 270) px = room.x + room.w / 2 - inset;
    else if (r === 180) pz = room.z - room.d / 2 + inset; else pz = room.z + room.d / 2 - inset;
  }
  const f = footprint({ kind, rot: r, custom, dims: more.dims });
  // Standing furniture goes back against the wall behind it (always when furnishing, within 1 m when placed by hand).
  if (!def.wall && snap !== 'never' && kind !== 'dining' && kind !== 'plant') {
    const back = Math.round(norm(r + 180) / 90) % 4; // 0 = up (-z), 1 = right (+x), 2 = down (+z), 3 = left (-x)
    const g = wallClear(m, storey, room, back);
    const edge = [room.z - room.d / 2 + f.hz + g, room.x + room.w / 2 - f.hx - g, room.z + room.d / 2 - f.hz - g, room.x - room.w / 2 + f.hx + g][back];
    const along = back % 2 === 0 ? 'z' : 'x';
    const gap = Math.abs((along === 'z' ? pz : px) - edge);
    if (snap === 'always' || gap < SNAP_M) { if (along === 'z') pz = edge; else px = edge; }
  }
  // keep it inside the room, clear of the wall on every side
  const [gt, gr, gb, gl] = [0, 1, 2, 3].map(i => wallClear(m, storey, room, i));
  const lox = room.x - room.w / 2 + gl + f.hx, hix = room.x + room.w / 2 - gr - f.hx, loz = room.z - room.d / 2 + gt + f.hz, hiz = room.z + room.d / 2 - gb - f.hz;
  px = lox <= hix ? Math.min(hix, Math.max(lox, px)) : room.x;
  pz = loz <= hiz ? Math.min(hiz, Math.max(loz, pz)) : room.z;
  return { id: id ?? `${kind}-${storey}-${Math.round(px * 100)}-${Math.round(pz * 100)}`, kind, storey, x: px, z: pz, rot: norm(r), ...(custom ? { custom } : {}), ...more };
}

/**
 * Clearance from a room's edge to keep furniture off the wall standing on it: half the wall's thickness (outer walls
 * are thicker than inner ones) plus 2 cm. side: 0 = top (-z), 1 = right (+x), 2 = bottom (+z), 3 = left (-x).
 */
export function wallClear(m: House3D, storey: number, room: Slab3D, side: number): number {
  const line = [room.z - room.d / 2, room.x + room.w / 2, room.z + room.d / 2, room.x - room.w / 2][side], hz = side % 2 === 0;
  const lo = hz ? room.x - room.w / 2 : room.z - room.d / 2, hi = hz ? room.x + room.w / 2 : room.z + room.d / 2;
  let thick = 0;
  for (const w of m.storeys[storey]?.walls ?? []) {
    const wh = Math.abs(w.z1 - w.z2) < 1e-6;
    if (wh !== hz || Math.abs((wh ? w.z1 : w.x1) - line) > 0.02) continue;
    const a = Math.min(wh ? w.x1 : w.z1, wh ? w.x2 : w.z2), b = Math.max(wh ? w.x1 : w.z1, wh ? w.x2 : w.z2);
    if (Math.min(b, hi) - Math.max(a, lo) > 0.05) thick = Math.max(thick, w.thick);
  }
  return thick / 2 + 0.02;
}

/**
 * Saved furniture checked against the current walls: a piece standing in a wall (the house was redesigned or a
 * wall moved since it was placed) is put back inside the room its centre is in, clear of the walls; a piece whose
 * centre is in no room any more is dropped. Returns null when nothing had to change.
 */
export function refitFurniture(m: House3D, s: Pick<VastuState, 'rot' | 'decl'>, items: FurnitureItem[]): FurnitureItem[] | null {
  let changed = false;
  const out: FurnitureItem[] = [];
  for (const it of items) {
    const solid = FURNITURE[it.kind] ? furnitureDef(it).solid : false;
    if (!solid || !inWall(m, it)) { out.push(it); continue; }
    // its own turn first, then the other walls (a long counter may fit only along the longer wall)
    let again: FurnitureItem | null = null;
    for (const r of [0, 90, 180, 270].map(d => norm(it.rot + d))) {
      const p = placeFurniture(it.kind, m, it.storey, it.x, it.z, s, r, it.id, 'always', it.custom ?? null, { item: it.item, dims: it.dims, lift: it.lift });
      if (!p) break;
      again = again ?? p;
      if (!inWall(m, { ...it, x: p.x, z: p.z, rot: p.rot })) { again = p; break; }
    }
    if (!again) { changed = true; continue; }
    // a room too small to clear it leaves the piece where it is (no endless re-fitting)
    if (Math.abs(again.x - it.x) + Math.abs(again.z - it.z) + Math.abs(again.rot - it.rot) > 0.001) changed = true;
    out.push({ ...it, x: again.x, z: again.z, rot: again.rot });
  }
  return changed ? out : null;
}

/** Does a piece's footprint cut into any wall of its storey? */
function inWall(m: House3D, it: FurnitureItem): boolean {
  const f = footprint(it);
  return (m.storeys[it.storey]?.walls ?? []).some(w => {
    const hz = Math.abs(w.z1 - w.z2) < 1e-6, t = w.thick / 2;
    const x0 = Math.min(w.x1, w.x2) - (hz ? 0 : t), x1 = Math.max(w.x1, w.x2) + (hz ? 0 : t);
    const z0 = Math.min(w.z1, w.z2) - (hz ? t : 0), z1 = Math.max(w.z1, w.z2) + (hz ? t : 0);
    return Math.min(it.x + f.hx, x1) - Math.max(it.x - f.hx, x0) > 0.005 && Math.min(it.z + f.hz, z1) - Math.max(it.z - f.hz, z0) > 0.005;
  });
}

/** Does this object stand on another solid one on the same storey? (Wall items and rugs never clash.) */
export function furnitureClash(it: FurnitureItem, items: FurnitureItem[]): boolean {
  if (!furnitureDef(it).solid) return false;
  const f = footprint(it);
  return furnitureObstacles(items.filter(o => o.id !== it.id), it.storey)
    .some(o => Math.abs(it.x - o.x) < f.hx + o.hx - 0.02 && Math.abs(it.z - o.z) < f.hz + o.hz - 0.02);
}

/** Which objects a room of this type gets when furnishing automatically. */
export const ROOM_SET: Partial<Record<RoomType, FurnitureKind[]>> = {
  master_bedroom: ['bed', 'wardrobe', 'safe', 'mirror'],
  bedroom: ['bed', 'wardrobe', 'mirror'],
  kids_bedroom: ['bed', 'desk', 'wardrobe'],
  guest_bedroom: ['bed', 'wardrobe'],
  living: ['sofa', 'tv', 'plant'],
  lounge: ['sofa', 'tv'],
  dining: ['dining'],
  kitchen: ['counter', 'stove', 'fridge'],
  pooja: ['mandir'],
  study: ['desk'],
  office: ['desk'],
  utility: ['washer'],
  toilet: ['wc', 'basin', 'shower'],
};

/** A point in a room towards a compass direction (its vastu zone), `t` = how far from the centre (0–1). */
function towards(room: Slab3D, bearing: number, s: Pick<VastuState, 'rot' | 'decl'>, t = 0.7) {
  const a = (bearing - s.rot + (+s.decl || 0)) * Math.PI / 180;
  return { x: room.x + Math.sin(a) * room.w / 2 * t, z: room.z - Math.cos(a) * room.d / 2 * t };
}

const BEST_BEARING: Partial<Record<FurnitureKind, number>> = {
  bed: 225, wardrobe: 225, safe: 225, mirror: 45, sofa: 225, tv: 135, dining: 270, plant: 45, counter: 135,
  stove: 135, fridge: 225, mandir: 45, desk: 45, washer: 315, shoerack: 225, wc: 290, basin: 20, shower: 70,
};

/** Furnish every room of the house the vastu way (replaces nothing; returns new objects only for empty rooms). */
export function furnishHouse(m: House3D, s: Pick<VastuState, 'rot' | 'decl'>, existing: FurnitureItem[] = []): FurnitureItem[] {
  const out: FurnitureItem[] = [];
  for (const st of m.storeys) {
    for (const room of st.slabs) {
      if (room.outside || room.type === 'open') continue;
      const kinds = ROOM_SET[room.type as RoomType];
      if (!kinds) continue;
      const busy = existing.some(e => e.storey === st.index && roomAt(m, st.index, e.x, e.z) === room);
      if (busy) continue;
      for (const kind of kinds) {
        // The hob sits at the south-east end of the counter run, in line with it.
        const counter = kind === 'stove' ? out.find(o => o.kind === 'counter' && o.storey === st.index && roomAt(m, st.index, o.x, o.z) === room) : null;
        if (counter) {
          const a = counter.rot * Math.PI / 180, along = { x: Math.cos(a), z: Math.sin(a) }; // counter's width axis
          const se = towards(room, 135, s, 1), sign = (se.x - counter.x) * along.x + (se.z - counter.z) * along.z >= 0 ? 1 : -1;
          const shift = (FURNITURE.counter.w - FURNITURE.stove.w) / 2 * sign;
          out.push({ id: `stove-${st.index}-${room.roomId}`, kind: 'stove', storey: st.index, x: counter.x + along.x * shift, z: counter.z + along.z * shift, rot: counter.rot });
          continue;
        }
        const bearing = BEST_BEARING[kind] ?? 225, p = towards(room, bearing, s, FURNITURE[kind].wall ? 0.4 : 0.55);
        // No facing rule: turn it so its back goes against the wall on its vastu side (counter on the SE wall).
        const toward = norm(Math.round((norm(bearing - s.rot + (+s.decl || 0)) + 180) / 90) * 90);
        const rot = FURNITURE_RULES[kind].face ? undefined : toward;
        const it = placeFurniture(kind, m, st.index, p.x, p.z, s, rot, undefined, 'always');
        if (it && !out.some(o => o.storey === it.storey && Math.abs(o.x - it.x) < 0.3 && Math.abs(o.z - it.z) < 0.3)) out.push(it);
      }
    }
  }
  return out;
}

/** Solid objects on a storey as boxes (x, z, half sizes) — walls for the walking check. */
export function furnitureObstacles(items: FurnitureItem[], storey: number): { x: number; z: number; hx: number; hz: number }[] {
  return items.filter(it => it.storey === storey && furnitureDef(it).solid).map(it => ({ x: it.x, z: it.z, ...footprint(it) }));
}
