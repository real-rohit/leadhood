// Staircase geometry for the 3D house (Leadhood only): a dog-leg (U-turn) stair with a mid landing inside a
// staircase room, a straight flight when the room is too small, or a low parapet on the top storey. Pure data in
// metres: boxes (centre + size) the 3D view turns into meshes. y = 0 is the top of the storey's floor slab.

import { STOREY_M } from './house3d';

/** Wanted riser and tread, metres. */
export const RISER_M = 0.17;
export const TREAD_M = 0.27;
const TREAD_MAX = 0.28, TREAD_MIN_DOGLEG = 0.25, FLIGHT_MIN = 0.8, LANDING_MIN = 0.9;
/** Clear space kept from the room's walls, gap between the two flights (the well), stone tread thickness. */
const INSET = 0.12, WELL = 0.1, TREAD_T = 0.035;
const RAIL_H = 0.9, POST = 0.04, PARAPET_H = 0.9, PARAPET_T = 0.1;

export type StairPart = 'body' | 'tread' | 'post' | 'rail' | 'parapet';

export interface StairBox {
  /** Centre, metres (x, z on the plan; y above the storey floor). */
  x: number;
  y: number;
  z: number;
  /** Size along x, y, z before `rot`. */
  w: number;
  h: number;
  d: number;
  part: StairPart;
  /** Euler XYZ turn (sloped handrails). */
  rot?: [number, number, number];
}

export interface StairPlan {
  kind: 'dogleg' | 'straight' | 'parapet';
  /** Flights run along the room's longer side. */
  along: 'x' | 'z';
  risers: number;
  riser: number;
  tread: number;
  boxes: StairBox[];
}

/** Risers for a storey height: about 0.17 m each, 16–18 for a normal 10 ft storey. */
export function riserCount(rise: number): number {
  return Math.max(2, Math.round(rise / RISER_M));
}

/**
 * The stair inside a staircase room (slab centre + size, metres). `above` = a storey above to climb to; without
 * one the top storey gets a low parapet round the stair well instead.
 */
export function stairPlan(sl: { x: number; z: number; w: number; d: number }, above: boolean, rise = STOREY_M): StairPlan {
  const alongX = sl.w >= sl.d;
  const L = Math.max(0.4, (alongX ? sl.w : sl.d) - 2 * INSET), Wd = Math.max(0.4, (alongX ? sl.d : sl.w) - 2 * INSET);
  const boxes: StairBox[] = [];
  // Local frame: u along the flights (the longer side), v across; mapped back onto the plan.
  const put = (u: number, v: number, y: number, su: number, h: number, sv: number, part: StairPart, rot?: [number, number, number]) => {
    boxes.push(alongX
      ? { x: sl.x + u, z: sl.z + v, y, w: su, h, d: sv, part, ...(rot ? { rot } : {}) }
      : { x: sl.x + v, z: sl.z + u, y, w: sv, h, d: su, part, ...(rot ? { rot } : {}) });
  };
  /** A step: concrete body from the floor up, stone tread on top. */
  const step = (u0: number, u1: number, v: number, width: number, top: number) => {
    const su = Math.abs(u1 - u0), cu = (u0 + u1) / 2;
    if (top - TREAD_T > 0.001) put(cu, v, (top - TREAD_T) / 2, su, top - TREAD_T, width, 'body');
    put(cu, v, top - TREAD_T / 2, su, TREAD_T, width, 'tread');
  };
  /** A handrail from (u0, y0) to (u1, y1) at v, sloped with the flight. */
  const rail = (u0: number, y0: number, u1: number, y1: number, v: number) => {
    const du = u1 - u0, dy = y1 - y0, len = Math.hypot(du, dy);
    if (len < 0.01) return;
    const rot: [number, number, number] = alongX ? [0, 0, Math.atan2(dy, du)] : [Math.atan2(-dy, du), 0, 0];
    put((u0 + u1) / 2, v, (y0 + y1) / 2, len, POST, POST, 'rail', rot);
  };
  const post = (u: number, v: number, floor: number) => put(u, v, floor + RAIL_H / 2, POST, RAIL_H, POST, 'post');

  if (!above) {
    // Top storey: a low wall round the well on three sides, open on the near short side to step off the stair.
    put(0, -Wd / 2 + PARAPET_T / 2, PARAPET_H / 2, L, PARAPET_H, PARAPET_T, 'parapet');
    put(0, Wd / 2 - PARAPET_T / 2, PARAPET_H / 2, L, PARAPET_H, PARAPET_T, 'parapet');
    put(L / 2 - PARAPET_T / 2, 0, PARAPET_H / 2, PARAPET_T, PARAPET_H, Wd - 2 * PARAPET_T, 'parapet');
    return { kind: 'parapet', along: alongX ? 'x' : 'z', risers: 0, riser: 0, tread: 0, boxes };
  }

  const n = riserCount(rise), riser = rise / n;
  const n1 = Math.ceil(n / 2), n2 = n - n1;
  const fw = (Wd - WELL) / 2, landing = Math.max(LANDING_MIN, Math.min(fw, 1.2));
  const doglegTread = Math.min(TREAD_MAX, (L - landing) / Math.max(1, n1 - 1));

  if (fw >= FLIGHT_MIN && doglegTread >= TREAD_MIN_DOGLEG) {
    const tread = doglegTread, uE = L / 2 - landing, uS = uE - (n1 - 1) * tread;
    const v1 = -Wd / 2 + fw / 2, v2 = Wd / 2 - fw / 2;
    // Flight 1 goes up along +u on one side, the landing spans the far end, flight 2 comes back on the other side.
    for (let i = 0; i < n1 - 1; i++) step(uS + i * tread, uS + (i + 1) * tread, v1, fw, (i + 1) * riser);
    step(uE, L / 2, 0, Wd, n1 * riser);
    for (let j = 0; j < n2 - 1; j++) step(uE - j * tread, uE - (j + 1) * tread, v2, fw, (n1 + j + 1) * riser);
    // Railings on the well side of both flights and across the landing.
    const r1 = -WELL / 2 - POST / 2, r2 = WELL / 2 + POST / 2;
    for (let i = 0; i < n1 - 1; i += 2) post(uS + (i + 0.5) * tread, r1, (i + 1) * riser);
    post(uE - 0.5 * tread, r1, (n1 - 1) * riser);
    for (let j = 0; j < n2 - 1; j += 2) post(uE - (j + 0.5) * tread, r2, (n1 + j + 1) * riser);
    post(uE - (n2 - 1.5) * tread, r2, (n - 1) * riser);
    rail(uS + tread / 2, riser + RAIL_H, uE - tread / 2, (n1 - 1) * riser + RAIL_H, r1);
    rail(uE - tread / 2, (n1 + 1) * riser + RAIL_H, uE - (n2 - 1.5) * tread, (n - 1) * riser + RAIL_H, r2);
    put(uE + POST / 2, 0, n1 * riser + RAIL_H, POST, POST, WELL + 2 * POST, 'rail');
    return { kind: 'dogleg', along: alongX ? 'x' : 'z', risers: n, riser, tread, boxes };
  }

  // Too small for a U-turn: one straight flight against one long wall, squeezed to fit the room's length.
  const tread = Math.min(TREAD_MAX, L / Math.max(1, n - 1)), width = Math.min(Wd, 1.0), v = -Wd / 2 + width / 2;
  const u0 = -L / 2;
  for (let i = 0; i < n - 1; i++) step(u0 + i * tread, u0 + (i + 1) * tread, v, width, (i + 1) * riser);
  const rv = -Wd / 2 + width - POST / 2;
  for (let i = 0; i < n - 1; i += 3) post(u0 + (i + 0.5) * tread, rv, (i + 1) * riser);
  rail(u0 + tread / 2, riser + RAIL_H, u0 + (n - 1.5) * tread, (n - 1) * riser + RAIL_H, rv);
  return { kind: 'straight', along: alongX ? 'x' : 'z', risers: n, riser, tread, boxes };
}
