// Moving badly placed rooms to recommended spots (Leadhood only; the standalone app has no such feature).
// Designed floors move rooms between the generated rectangles / open cells; uploaded plans get ideal points.
// Verdicts and weights are the ones `computeResults` uses (`roomVerdict`, `roomPoints`).

import { D2R, R2D, norm } from './geo';
import { SMALL_ROOMS } from './builder';
import type { Floor, Fx, LayoutRoom, PlanPoint, Rect, Room, VastuState, Zone16 } from './types';
import { bearingFrac, inBrahmasthan, planSizeM, roomPoints, roomVerdict, ruleOf, zone16 } from './vastu';

/** Unrounded generation context of a designed house (`state.genCtx` + declination). W, D in feet. */
export interface FloorCtx {
  W: number;
  D: number;
  theta: number;
  decl: number;
}

export interface RoomMoveOption {
  /** swap = trade places with another room; move = go into an open cell (the old rectangle becomes open). */
  kind: 'swap' | 'move';
  /** Rect index (swap) or open-cell index (move). */
  target: number;
  /** Zone of the room after the move. */
  zone: Zone16;
  /** Verdict of the room after the move. */
  fx: Fx;
  /** Verdict of the swapped room after the move (swap only). */
  otherFx?: Fx;
  /** Change of the floor's weighted points (the score's `got`), both rooms included. */
  gain: number;
}

const centreOf = (r: Rect): PlanPoint => ({ fx: r.x + r.w / 2, fy: r.y + r.h / 2 });
/** Drop float noise (4e-16) so a zero gain stays zero. */
const tidy = (g: number) => Math.round(g * 1e6) / 1e6;

/** Zone + verdict of a room type placed at the centre of `r` on this floor. */
function verdictIn(type: string, r: Rect, B: Rect, ctx: FloorCtx) {
  const p = centreOf(r), c = Math.cos(ctx.theta * D2R), n = Math.sin(ctx.theta * D2R);
  const u = (p.fx - .5) * ctx.W, v = (p.fy - .5) * ctx.D;
  const z = zone16(norm(Math.atan2(u * c - v * n, -(u * n + v * c)) * R2D) - (+ctx.decl || 0));
  return { z, ...roomVerdict(type, z, inBrahmasthan(p, B)) };
}

/** Rooms that may be moved / swapped: inside the built box (not parking / lawn), not the stairs or lift that line up across floors. */
const movable = (r: LayoutRoom, B: Rect) => !r.fixed && inBox(centreOf(r), B);
const inBox = (p: PlanPoint, B: Rect) => p.fx > B.x && p.fx < B.x + B.w && p.fy > B.y && p.fy < B.y + B.h;
const minSide = (r: Rect, ctx: FloorCtx) => Math.min(r.w * ctx.W, r.h * ctx.D);
/** A room fits a space when it is a small room, or the space is ≥ 9 ft (or no smaller than its current space). */
const fits = (type: LayoutRoom['type'], to: Rect, from: Rect, ctx: FloorCtx) =>
  SMALL_ROOMS.includes(type) || minSide(to, ctx) >= Math.min(9, minSide(from, ctx)) - 1e-6;

/**
 * Where room `roomIndex` of a designed floor can go: swaps with other movable rooms and moves into open cells
 * (never the Brahmasthan centre cell), keeping only moves that end with the room in one of its best zones — or, when
 * no best zone is reachable, in an acceptable one. Sorted by gain (best first).
 */
export function roomMoveOptions(floor: Floor, roomIndex: number, ctx: FloorCtx): RoomMoveOption[] {
  const rects = floor.rects, me = rects[roomIndex], B = floor.B;
  if (!me || !movable(me, B) || !ruleOf(me.type).best.length) return [];
  const now = roomPoints(me.type, verdictIn(me.type, me, B, ctx));
  const all: RoomMoveOption[] = [];
  rects.forEach((o, t) => {
    if (t === roomIndex || !movable(o, B) || o.type === me.type) return;
    if (!fits(me.type, o, me, ctx) || !fits(o.type, me, o, ctx)) return;
    const a = verdictIn(me.type, o, B, ctx), b = verdictIn(o.type, me, B, ctx);
    if (!a.fx || a.centre) return;
    const gain = roomPoints(me.type, a) + roomPoints(o.type, b) - now - roomPoints(o.type, verdictIn(o.type, o, B, ctx));
    all.push({ kind: 'swap', target: t, zone: a.z, fx: a.fx, otherFx: b.fx ?? undefined, gain: tidy(gain) });
  });
  floor.open.forEach((cell, t) => {
    if (cell.centre || !fits(me.type, cell, me, ctx)) return;
    const a = verdictIn(me.type, cell, B, ctx);
    if (!a.fx || a.centre) return;
    all.push({ kind: 'move', target: t, zone: a.z, fx: a.fx, gain: tidy(roomPoints(me.type, a) - now) });
  });
  const good = all.filter(o => o.fx === 'good');
  return (good.length ? good : all.filter(o => o.fx === 'ok')).sort((a, b) => b.gain - a.gain);
}

/**
 * Apply a move option: swap type + name with the target room (sizes, bath flags stay with the rectangles, like
 * dragging a room onto another), or move into the open cell (the old rectangle becomes open). Returns a copy with
 * fresh markers (same ids by position) and the image key cleared — the caller re-renders the floor.
 */
export function applyRoomMove(floor: Floor, roomIndex: number, option: Pick<RoomMoveOption, 'kind' | 'target'>): Floor {
  const rects = floor.rects.map(r => ({ ...r })), open = floor.open.map(o => ({ ...o })), a = rects[roomIndex];
  if (a && option.kind === 'swap' && rects[option.target]) {
    const b = rects[option.target];
    [a.type, b.type, a.name, b.name] = [b.type, a.type, b.name, a.name];
  } else if (a && option.kind === 'move' && open[option.target] && !open[option.target].centre) {
    const cell = open[option.target];
    open[option.target] = { x: a.x, y: a.y, w: a.w, h: a.h, centre: false };
    Object.assign(a, { x: cell.x, y: cell.y, w: cell.w, h: cell.h });
  }
  const rooms: Room[] = rects.map((r, k) => ({ id: floor.rooms[k]?.id ?? `${floor.short}-${k}`, type: r.type, name: r.name, ...centreOf(r) }));
  return { ...floor, rects, open, rooms, imageKey: null };
}

export interface AutoFixStep {
  room: string;
  from: Zone16;
  to: Zone16;
}

/** Greedy auto-fix: repeatedly apply the single best-gain move of any room while it gains points (max `maxSteps`). */
export function autoFixFloor(floor: Floor, ctx: FloorCtx, maxSteps = 12): { floor: Floor; steps: AutoFixStep[] } {
  let f = floor;
  const steps: AutoFixStep[] = [];
  for (let n = 0; n < maxSteps; n++) {
    let best: { i: number; o: RoomMoveOption } | null = null;
    f.rects.forEach((_, i) => {
      const o = roomMoveOptions(f, i, ctx)[0];
      if (o && o.gain > 0 && (!best || o.gain > best.o.gain)) best = { i, o };
    });
    if (!best) break;
    const { i, o } = best as { i: number; o: RoomMoveOption };
    const r = f.rects[i];
    steps.push({ room: r.name, from: verdictIn(r.type, r, f.B, ctx).z, to: o.zone });
    f = applyRoomMove(f, i, o);
  }
  return { floor: f, steps };
}

/**
 * Uploaded plans: for each best zone of room `roomIndex`, the point of the plan in that zone nearest to the room's
 * current spot (plan grid of 1 %, 2 % in from the edges), outside the Brahmasthan. Zones not on the plan are left out.
 */
export function idealSpots(s: VastuState, roomIndex: number): { zone: Zone16; fx: number; fy: number }[] {
  const rm = s.rooms[roomIndex];
  if (!rm) return [];
  const { Wm, Dm } = planSizeM(s);
  if (!Wm || !Dm) return [];
  const B = s.floorsData?.[s.curFloor || 0]?.B || { x: 0, y: 0, w: 1, h: 1 }, d = +s.decl || 0;
  const best = new Map<Zone16, { fx: number; fy: number; dist: number }>(), zones = ruleOf(rm.type).best;
  for (let i = 2; i <= 98; i++) for (let j = 2; j <= 98; j++) {
    const p = { fx: i / 100, fy: j / 100 };
    if (inBrahmasthan(p, B)) continue;
    const z = zone16(bearingFrac(s, p.fx, p.fy) - d);
    if (!zones.includes(z)) continue;
    const dist = Math.hypot((p.fx - rm.fx) * Wm, (p.fy - rm.fy) * Dm), cur = best.get(z);
    if (!cur || dist < cur.dist) best.set(z, { ...p, dist });
  }
  return zones.filter(z => best.has(z)).map(z => { const b = best.get(z)!; return { zone: z, fx: b.fx, fy: b.fy }; });
}
