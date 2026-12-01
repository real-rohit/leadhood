// Gemini plan reading: how the JSON from `POST /vastu/read-plan` is applied to the state, plus the zoom-crop math.
// Prompts and response schemas live on the backend. Pass 1 (`zoomed: false`) reads the whole sheet (which floor,
// size, north arrow, outline box); pass 2 (`zoomed: true`) reads a high-res crop of that floor so small room
// labels and the door can be read.

import { norm, r1 } from './geo';
import { T } from './texts';
import { ROOMS } from './vastu';
import type { Crop, PlanPoint, RoadSide, Rect, Room, RoomType, UpperFloor, VastuState } from './types';

export interface AiRoom {
  name?: string;
  type?: string;
  /** [y, x], 0–1000 */
  center?: number[];
  /** [ymin, xmin, ymax, xmax], 0–1000: the room's floor rectangle. */
  box?: number[];
}
/** Door / rooms / road part of a Gemini answer (pass 2 returns only this). */
export interface AiRooms {
  road_side?: string;
  main_door_found?: boolean;
  main_door?: number[] | null;
  rooms?: AiRoom[];
}
/** Pass-1 answer. Everything optional: it comes from the network. */
export interface AiPlanRead extends AiRooms {
  floor_name?: string;
  plot_width?: number;
  plot_depth?: number;
  unit?: string;
  floor_area_sqft?: number;
  /** [ymin, xmin, ymax, xmax], 0–1000 */
  plot_box?: number[];
  north_arrow_found?: boolean;
  north_arrow_angle?: number;
}

type ApplyInput = Pick<VastuState, 'img' | 'crop' | 'W' | 'D' | 'unit' | 'arrow' | 'roadSide' | 'door' | 'rooms' | 'aiFloor' | 'aiSizeNote'>;

/**
 * Door, rooms and road side (sheet-normalized [y, x]); the zoomed pass only replaces what it actually found.
 * Returns the state patch (incl. `aiMsg`); the caller then re-runs `combine`. `idBase` seeds the room ids.
 */
export function applyRooms(a: AiRooms, zoomed: boolean, s: ApplyInput, idBase: number = Date.now()): Partial<VastuState> {
  const crop = s.crop;
  const toPlan = (p: number[]): PlanPoint => ({ fx: (p[1] / 1000 - crop.x) / crop.w, fy: (p[0] / 1000 - crop.y) / crop.h });
  const inside = (p: PlanPoint) => p.fx > -0.05 && p.fx < 1.05 && p.fy > -0.05 && p.fy < 1.05;
  const road: RoadSide = (['top', 'right', 'bottom', 'left'] as const).find(x => x === a.road_side) || 'unknown';
  const patch: Partial<VastuState> = {};
  if (!zoomed || road !== 'unknown') patch.roadSide = road;
  let door = a.main_door_found && a.main_door?.length === 2 ? toPlan(a.main_door) : null;
  if (door && !inside(door)) door = null;
  if (!zoomed || door) patch.door = door;
  // Room rectangle in plan fractions, kept only when it is a sane box around the room's centre.
  const toBox = (b: number[] | undefined, c: PlanPoint): Rect | undefined => {
    if (!Array.isArray(b) || b.length !== 4 || !b.every(Number.isFinite)) return undefined;
    const p0 = toPlan([b[0], b[1]]), p1 = toPlan([b[2], b[3]]);
    const x = Math.max(0, Math.min(p0.fx, p1.fx)), y = Math.max(0, Math.min(p0.fy, p1.fy));
    const w = Math.min(1, Math.max(p0.fx, p1.fx)) - x, h = Math.min(1, Math.max(p0.fy, p1.fy)) - y;
    if (w < 0.02 || h < 0.02) return undefined;
    const pad = 0.03;
    if (c.fx < x - pad || c.fx > x + w + pad || c.fy < y - pad || c.fy > y + h + pad) return undefined;
    return { x, y, w, h };
  };
  const rooms: Room[] = (a.rooms || []).filter(rm => rm.center?.length === 2)
    .map((rm, i) => {
      const c = toPlan(rm.center!), box = toBox(rm.box, c);
      return { id: String(idBase + i), type: (ROOMS[rm.type as RoomType] ? rm.type : 'other') as RoomType, name: rm.name || '', ...c, ...(box ? { box } : {}) };
    })
    .filter(inside);
  if (!zoomed || rooms.length >= s.rooms.length) patch.rooms = rooms;
  const m = { ...s, ...patch };
  patch.aiMsg = T.aiMsg(m.aiFloor, m.W, m.D, m.unit, m.aiSizeNote, m.roadSide, m.arrow, !!m.door, m.rooms.length);
  return patch;
}

/** Apply the pass-1 answer: plot boundary, size (or size from floor area), north arrow, then door / rooms / road. */
/**
 * An upper floor's plan read by AI → its rooms (with boxes) in the frame of its own drawing. Size, north arrow and
 * door stay those of the ground floor; room ids get the floor's prefix so they never clash with the ground's.
 */
export function upperFromAI(a: AiPlanRead, name: UpperFloor['name'], img: { key: string | null; w: number; h: number }, s: ApplyInput, idBase: number = Date.now()): UpperFloor {
  const p = applyAI(a, { ...s, img, crop: { x: 0, y: 0, w: 1, h: 1 }, rooms: [], door: null }, idBase);
  const pre = name[0].toUpperCase();
  return {
    name, imageKey: img.key, w: img.w, h: img.h, crop: p.crop ?? { x: 0, y: 0, w: 1, h: 1 },
    rooms: (p.rooms ?? []).map(r => ({ ...r, id: `${pre}-${r.id}` })),
  };
}

export function applyAI(a: AiPlanRead, s: ApplyInput, idBase: number = Date.now()): Partial<VastuState> {
  const patch: Partial<VastuState> = {};
  const b = a.plot_box;
  if (Array.isArray(b) && b.length === 4 && b[2] - b[0] > 50 && b[3] - b[1] > 50)
    patch.crop = { x: b[1] / 1000, y: b[0] / 1000, w: (b[3] - b[1]) / 1000, h: (b[2] - b[0]) / 1000 };
  const crop = patch.crop || s.crop;
  let sizeNote = '';
  if ((a.plot_width ?? 0) > 0 && (a.plot_depth ?? 0) > 0) {
    patch.W = r1(a.plot_width!); patch.D = r1(a.plot_depth!); patch.unit = a.unit === 'm' ? 'm' : 'ft';
    // A misread length (60 × 4 for a 60 × 41 drawing) squashes the plan: when the written sizes disagree with the
    // outline's shape by more than 1.8×, keep the longer side and take the other from the shape.
    if (s.img) {
      const k = (crop.w * s.img.w) / (crop.h * s.img.h), off = (patch.W / patch.D) / k;
      if (k > 0 && (off > 1.8 || off < 1 / 1.8)) {
        if (patch.W >= patch.D) patch.D = r1(patch.W / k); else patch.W = r1(patch.D * k);
        sizeNote = T.aiSizeFixed(patch.W, patch.D);
      }
    }
  }
  else if ((a.floor_area_sqft ?? 0) > 0 && s.img) {
    // No lengths written: floor area + outline shape → width × depth (treats the outline as a rectangle).
    const area = a.floor_area_sqft!, k = (crop.w * s.img.w) / (crop.h * s.img.h), w = Math.sqrt(area * k);
    patch.W = r1(w); patch.D = r1(area / w); patch.unit = 'ft';
    sizeNote = T.aiSizeFromArea(area);
  }
  patch.arrow = a.north_arrow_found && Number.isFinite(a.north_arrow_angle) ? norm(a.north_arrow_angle!) : null;
  patch.aiFloor = a.floor_name || '';
  patch.aiSizeNote = sizeNote;
  return { ...patch, ...applyRooms(a, false, { ...s, ...patch }, idBase) };
}

/**
 * Region of the sheet to send for pass 2: the plan crop padded by 3 %. null when the plan already
 * fills the sheet (nothing to zoom into).
 */
export function zoomCropRect(c: Crop): Crop | null {
  if (c.w * c.h > 0.85) return null;
  const pad = 0.03, x = Math.max(0, c.x - pad * c.w), y = Math.max(0, c.y - pad * c.h);
  return { x, y, w: Math.min(1, c.x + c.w * (1 + pad)) - x, h: Math.min(1, c.y + c.h * (1 + pad)) - y };
}

/** Pixel size of the zoom crop canvas for a source image of sw × sh px (up to 3× upscale, ≤ 2400 px). */
export function zoomCanvasSize(z: Crop, sw: number, sh: number): { w: number; h: number; k: number } {
  const k = Math.min(3, 2400 / Math.max(z.w * sw, z.h * sh));
  return { w: Math.round(z.w * sw * k), h: Math.round(z.h * sh * k), k };
}

/** Pass-2 answer (crop-normalized [y, x]) → sheet-normalized, the format `applyRooms` takes. */
export function zoomToSheet(z: Crop, b: AiRooms): AiRooms {
  const toSheet = (p: number[]) => [(z.y + p[0] / 1000 * z.h) * 1000, (z.x + p[1] / 1000 * z.w) * 1000];
  return {
    road_side: b.road_side,
    main_door_found: b.main_door_found, main_door: b.main_door?.length === 2 ? toSheet(b.main_door) : null,
    rooms: (b.rooms || []).filter(r => r.center?.length === 2).map(r => ({
      ...r,
      center: toSheet(r.center!),
      box: r.box?.length === 4 ? [...toSheet([r.box[0], r.box[1]]), ...toSheet([r.box[2], r.box[3]])] : undefined,
    })),
  };
}

/** Downscale target for a stored plan image (the original kept ≤ 2400 px JPEG at 0.88; ≤ 5000 px hi-res copy). */
export const PLAN_MAX_PX = 2400;
export const PLAN_HI_MAX_PX = 5000;
export const PLAN_JPEG_QUALITY = 0.88;
