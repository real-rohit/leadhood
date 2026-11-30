// House builder: multi-floor vastu layouts on a drawn plot, 4 variants, floor plan images,
// and the two plot-corner flows (generate a house / fit an uploaded plan onto the tapped corners).
/* eslint-disable no-restricted-syntax -- pixel colours baked into the generated floor-plan JPEG, not Leadhood UI */

import { D2R, FT, R2D, SIDE_OFF, adiff, norm, plotGeom, r1, inscribedRect } from './geo';
import type { InscribedRect, MinRect } from './geo';
import { T } from './texts';
import type {
  AutoPlacement, ExtraKey, Floor, HouseConfig, HouseSetbacks, HouseType, LatLng, LayoutRoom, OpenCell, PlanPoint, Rect, Room, RoomSpec,
  RoomType, Setbacks, Side, VastuState,
} from './types';
import { FXLABEL, ROOMS, ZNAME, pada, roomWeight, ruleOf, zone16 } from './vastu';

export const EXTRAS: [ExtraKey, string][] = [['pooja', '🙏 Pooja'], ['dining', '🍽️ Dining'], ['study', '📚 Study'], ['guest', '🛏️ Guest room'], ['store', '📦 Store'],
  ['utility', '🧺 Utility'], ['parking', '🚗 Parking'], ['lawn', '🌿 Lawn'], ['balcony', '🌅 Balcony'], ['lift', '🛗 Lift'], ['servant', '🧹 Servant room'], ['office', '💼 Home office']];

export const HOUSE_PRESETS: Record<HouseType, { floors: number; sb: Setbacks; add?: ExtraKey[] }> = {
  independent: { floors: 2, sb: { front: 10, back: 5, left: 0, right: 0 } },
  duplex: { floors: 2, sb: { front: 15, back: 8, left: 5, right: 5 }, add: ['lawn', 'balcony'] },
  row: { floors: 2, sb: { front: 8, back: 5, left: 0, right: 0 } },
  farm: { floors: 1, sb: { front: 25, back: 15, left: 15, right: 15 }, add: ['lawn', 'parking'] },
};

/** Setbacks of a house in feet; old saved designs have one `side` value for both sides. */
export function setbacks(h: Pick<HouseConfig, 'sb'>): Setbacks {
  const b: HouseSetbacks = h.sb || {};
  return { front: +(b.front ?? 0) || 0, back: +(b.back ?? 0) || 0, left: +(b.left ?? b.side ?? 0) || 0, right: +(b.right ?? b.side ?? 0) || 0 };
}

/** Change some setbacks (setback sliders / quick buttons): the house is stored in the 4-side form from then on. */
export const withSetbacks = (h: HouseConfig, v: Partial<Setbacks>): HouseConfig => ({ ...h, sb: { ...setbacks(h), ...v } });

export const ROOM_FILL: Partial<Record<RoomType, string>> = {
  pooja: '#fff7d6', living: '#e8f1fb', lounge: '#e8f1fb', kitchen: '#fde8e1', staircase: '#ece9f7', lift: '#ece9f7', store: '#ece9f7',
  master_bedroom: '#e6f4ea', bedroom: '#eef7e9', kids_bedroom: '#eef7e9', guest_bedroom: '#eef7e9', toilet: '#e3f3f7', dining: '#fbefe2',
  utility: '#eef2f7', study: '#f3eefb', office: '#f3eefb', servant: '#f4f4f1', parking: '#eceae6', balcony: '#e9f7ef',
};

export function defaultHouse(): HouseConfig {
  return { type: 'independent', floors: 2, beds: 3, attached: true, extras: ['pooja', 'dining', 'store', 'parking'], sb: { front: 10, back: 5, left: 0, right: 0 } };
}

/** House-type button: preset floors + setbacks, and the preset's extras added (never removed). */
export function applyHousePreset(h: HouseConfig, type: HouseType): HouseConfig {
  const pr = HOUSE_PRESETS[type], extras = [...h.extras];
  for (const a of pr.add || []) if (!extras.includes(a)) extras.push(a);
  return { ...h, type, floors: pr.floors, sb: { ...pr.sb }, extras };
}

/** Rooms per floor, in placement priority (vastu-critical rooms first). */
export function houseProgram(h: HouseConfig): RoomSpec[][] {
  const ex = (k: ExtraKey) => h.extras.includes(k), F = h.floors, floors: RoomSpec[][] = [];
  const G: RoomSpec[] = [];
  if (ex('pooja')) G.push({ type: 'pooja', name: 'Pooja' });
  G.push({ type: 'kitchen', name: 'Kitchen' });
  G.push({ type: 'master_bedroom', name: F > 1 ? 'Bedroom 1 (elders)' : 'Master Bed', att: h.attached });
  if (F > 1) G.push({ type: 'staircase', name: 'Staircase', fixed: true });
  if (ex('lift')) G.push({ type: 'lift', name: 'Lift', fixed: true });
  G.push({ type: 'living', name: 'Living / Drawing' });
  G.push({ type: 'toilet', name: 'Common toilet' });
  if (ex('dining')) G.push({ type: 'dining', name: 'Dining' });
  if (ex('guest')) G.push({ type: 'guest_bedroom', name: 'Guest room', att: h.attached });
  if (ex('store')) G.push({ type: 'store', name: 'Store' });
  if (ex('utility')) G.push({ type: 'utility', name: 'Utility / Wash' });
  if (ex('servant')) G.push({ type: 'servant', name: 'Servant room' });
  if (ex('office')) G.push({ type: 'office', name: 'Home office' });
  if (ex('study') && F === 1) G.push({ type: 'study', name: 'Study' });
  floors.push(G);
  // Bedrooms: 1 on ground when there are upper floors, the rest spread upstairs (master SW on the top floor).
  let left = h.beds - 1, bn = 2;
  for (let f = 1; f < F; f++) {
    const U: RoomSpec[] = [];
    if (F > 1) U.push({ type: 'staircase', name: 'Staircase', fixed: true });
    if (ex('lift')) U.push({ type: 'lift', name: 'Lift', fixed: true });
    const here = Math.ceil(left / (F - f));
    for (let b = 0; b < here; b++) {
      const top = f === F - 1 && b === 0;
      U.push({ type: top ? 'master_bedroom' : (b % 2 ? 'kids_bedroom' : 'bedroom'), name: top ? 'Master Bed' : `Bedroom ${bn++}`, att: h.attached });
      left--;
    }
    if (f === 1) U.push({ type: 'lounge', name: 'Family lounge' });
    if (ex('study') && f === 1) U.push({ type: 'study', name: 'Study' });
    if (!h.attached || f === 1) U.push({ type: 'toilet', name: 'Toilet' });
    if (ex('balcony')) U.push({ type: 'balcony', name: 'Balcony' });
    floors.push(U);
  }
  if (F === 1) for (let b = 1; b < h.beds; b++) G.push({ type: b % 2 ? 'bedroom' : 'kids_bedroom', name: `Bedroom ${bn++}`, att: h.attached });
  return floors;
}

/** Rooms that may share a cell / stay under the 9 ft minimum. */
export const SMALL_ROOMS: RoomType[] = ['toilet', 'pooja', 'store', 'utility', 'lift'];
/** Rooms a house never goes without; they push small rooms out of a cell when the floor is full. */
export const MUST_HAVE: RoomType[] = ['living', 'kitchen', 'master_bedroom', 'bedroom', 'kids_bedroom', 'staircase'];
/** Rooms an essential room may push out when the floor is full. */
export const OPTIONAL_ROOMS: RoomType[] = ['store', 'utility', 'servant', 'office', 'study', 'guest_bedroom', 'dining', 'lounge', 'balcony'];

/** Deterministic PRNG (mulberry32-style) so a variant always comes out the same. */
export function seeded(seed: number): () => number {
  let a = seed * 2654435761 >>> 0;
  return () => {
    a = a + 0x6D2B79F5 >>> 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t ^= t + Math.imul(t ^ t >>> 7, 61 | t);
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

export interface GenOptions {
  /** Target cell size, feet (default 13). */
  cell?: number;
  seed?: number;
  /** Pull living / dining / parking towards the road. */
  front?: boolean;
  /** Random spread for non-critical rooms (default 4). */
  jitter?: number;
  maxCols?: number;
  /** Prefix of the generated room ids (default 'h'). */
  idPrefix?: string;
}

export interface GeneratedHouse {
  floors: Floor[];
  notes: string[];
  score: number;
  /** "cols×rows" */
  grid: string;
}

/** Size of a rendered floor image and where the plot sits in it (same numbers as `renderFloor`). */
export function floorCanvasGeom(W: number, D: number) {
  const ppf = Math.min(22, 1300 / Math.max(W, D)), m = 110, Wp = W * ppf, Dp = D * ppf, cw = Math.round(Wp + 2 * m), ch = Math.round(Dp + m + 170);
  return { ppf, m, Wp, Dp, cw, ch, crop: { x: m / cw, y: m / ch, w: Wp / cw, h: Dp / ch } };
}

/**
 * Lay out every floor inside the buildable area (plot minus setbacks) on a grid sized to the plot:
 * cells of roughly `opt.cell` feet, so a narrow plot gets 1–2 columns and many rows, a wide one 3–4 columns.
 * Each cell takes one room (small rooms may share); cells in the middle ninth stay open (Brahmasthan).
 * `opt.seed` varies the non-critical choices, `opt.front` pulls living/dining/parking towards the road.
 * W, D in feet; theta = true bearing of the plan's top side (road = bottom).
 * Floors come without an image; call `renderFloor` for one.
 */
export function genHouse(h: HouseConfig, W: number, D: number, theta: number, decl: number, opt: GenOptions = {}): GeneratedHouse {
  const cellFt = opt.cell || 13, rnd = seeded(opt.seed || 1), idp = opt.idPrefix ?? 'h';
  const c = Math.cos(theta * D2R), n = Math.sin(theta * D2R), dcl = +decl || 0;
  const bearT = (fx: number, fy: number) => { const u = (fx - .5) * W, v = (fy - .5) * D; return norm(Math.atan2(u * c - v * n, -(u * n + v * c)) * R2D); };
  const zs = (type: RoomType, r: Rect) => { const z = zone16(bearT(r.x + r.w / 2, r.y + r.h / 2) - dcl), rule = ruleOf(type); return rule.best.includes(z) ? 2 : rule.ok.includes(z) ? 1 : 0; };
  // the house always keeps at least ~45% of the plot's width and depth
  const q = setbacks(h), sb: Setbacks = { front: Math.min(q.front, D * .35), back: Math.min(q.back, D * .2), left: Math.min(q.left, W * .27), right: Math.min(q.right, W * .27) };
  // …and at least two rows / columns of 9.5 ft rooms when the plot has room for them: a one-row house
  // has no space for living + kitchen + bedroom. Front / back (or both sides) give way, front first.
  const notes: string[] = [];
  const room2 = 19;
  const giveWay = (len: number, a: 'front' | 'left', b: 'back' | 'right') => {
    let short = room2 - (len - sb[a] - sb[b]);
    if (short <= 0 || len < room2) return;
    const before = sb[a] + sb[b];
    const ta = Math.min(sb[a], short); sb[a] -= ta; short -= ta;
    sb[b] -= Math.min(sb[b], short);
    notes.push(T.noteSetbackShrunk(Math.round(before - sb[a] - sb[b])));
  };
  giveWay(D, 'front', 'back'); giveWay(W, 'left', 'right');
  // built area (road = bottom, left = left when facing the house from the road)
  const B: Rect = { x: sb.left / W, y: sb.back / D, w: 1 - (sb.left + sb.right) / W, h: 1 - (sb.front + sb.back) / D };
  const Wb = B.w * W, Db = B.h * D;
  // every cell at least ~9 ft on each side, so no sliver rooms on narrow plots
  // (and two when 19 ft fit, so a shallow house still gets a second row)
  const fit = (len: number, maxN: number) => Math.max(len >= 19 ? 2 : 1, Math.min(maxN, Math.floor(len / 9), Math.round(len / cellFt) || 1));
  const cols = fit(Wb, opt.maxCols || 8), rows = fit(Db, 8);
  const grid: { idx: number; r: Rect; front: number; centre: boolean }[] = [];
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    const r = { x: B.x + B.w * i / cols, y: B.y + B.h * j / rows, w: B.w / cols, h: B.h / rows };
    const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
    // keep the middle open (Brahmasthan) only when the house is at least 2×2 cells; in a one-row house it is the corridor
    const mid = rows >= 2 && cols >= 2 && Math.abs(cx - (B.x + B.w / 2)) < B.w / 6 && Math.abs(cy - (B.y + B.h / 2)) < B.h / 6;
    grid.push({ idx: grid.length, r, front: (cy - B.y) / B.h, centre: mid });
  }
  // Split helpers: a strip along one edge of r (fraction f), trying all 4 edges for the best zones.
  const split4 = (r: Rect, f: number): [Rect, Rect][] => [
    [{ ...r, h: r.h * f }, { ...r, y: r.y + r.h * f, h: r.h * (1 - f) }], [{ ...r, y: r.y + r.h * (1 - f), h: r.h * f }, { ...r, h: r.h * (1 - f) }],
    [{ ...r, w: r.w * f }, { ...r, x: r.x + r.w * f, w: r.w * (1 - f) }], [{ ...r, x: r.x + r.w * (1 - f), w: r.w * f }, { ...r, w: r.w * (1 - f) }]];
  const halves = (r: Rect): [Rect, Rect] => r.w * W >= r.h * D ? [{ ...r, w: r.w / 2 }, { ...r, x: r.x + r.w / 2, w: r.w / 2 }] : [{ ...r, h: r.h / 2 }, { ...r, y: r.y + r.h / 2, h: r.h / 2 }];
  // A strip of at least 4.5 ft (or 30 %) cut off r for a bath / small room, on any of the 4 edges, keeping
  // the main room at least 9 ft deep. [] when r is too small for that.
  const strips = (r: Rect): [Rect, Rect][] => {
    const rw = r.w * W, rh = r.h * D, out: [Rect, Rect][] = [];
    const fy = Math.max(4.5 / rh, .3), fx = Math.max(4.5 / rw, .3);
    if (rh * (1 - fy) >= 9 && rw >= 9) out.push(...split4(r, fy).slice(0, 2));
    if (rw * (1 - fx) >= 9 && rh >= 9) out.push(...split4(r, fx).slice(2));
    return out;
  };
  const withBath = (spec: RoomSpec, r: Rect, out: LayoutRoom[]) => {
    const opts = spec.att ? strips(r) : [];
    if (!opts.length) { out.push({ ...spec, ...r }); return; }
    const best = opts.map(s => ({ s, sc: zs('toilet', s[0]) * 1.5 + zs(spec.type, s[1]) })).sort((a, b) => b.sc - a.sc)[0].s;
    out.push({ ...spec, ...best[1] }, { type: 'toilet', name: 'Bath', ...best[0] });
  };
  // Two rooms in one cell: two small rooms split it in half; a small room next to a big one gets a strip.
  const share = (a: RoomSpec, b: RoomSpec, r: Rect, out: LayoutRoom[]) => {
    const sa = SMALL_ROOMS.includes(a.type), sbm = SMALL_ROOMS.includes(b.type);
    if (sa && sbm) {
      const wt = roomWeight, [x, y] = halves(r);
      const o1 = wt(a.type) * zs(a.type, x) + wt(b.type) * zs(b.type, y), o2 = wt(a.type) * zs(a.type, y) + wt(b.type) * zs(b.type, x);
      const [ra, rb] = o1 >= o2 ? [x, y] : [y, x];
      out.push({ ...a, ...ra }, { ...b, ...rb });
      return;
    }
    const [small, big] = sa ? [a, b] : [b, a];
    const opts = strips(r);
    if (!opts.length) { const [x, y] = halves(r); out.push({ ...big, ...x }, { ...small, ...y }); return; }
    const best = opts.map(s => ({ s, sc: zs(small.type, s[0]) * roomWeight(small.type) + zs(big.type, s[1]) * roomWeight(big.type) })).sort((p, q2) => q2.sc - p.sc)[0].s;
    out.push({ ...big, ...best[1] }, { ...small, ...best[0] });
  };
  const FRONTY: RoomType[] = ['living', 'dining', 'parking', 'office', 'guest_bedroom'];

  const program = houseProgram(h), fixedCell: Partial<Record<RoomType, number>> = {};
  const free = grid.filter(g => !g.centre).length;
  const result: Omit<Floor, 'w' | 'h' | 'crop' | 'rooms'>[] = [];
  let got = 0, max = 0;
  program.forEach((specs, fi) => {
    const used: RoomSpec[][] = grid.map(() => []), skipped: string[] = [];
    // Not enough cells for one room each: small rooms (pooja, toilet, store…) pair up first.
    const bigCount = specs.filter(sp => !SMALL_ROOMS.includes(sp.type)).length, smallCount = specs.length - bigCount;
    const tight = bigCount + smallCount > free;
    const pairSmall = (sp: RoomSpec) => grid.filter(g => !g.centre && used[g.idx].length === 1 && SMALL_ROOMS.includes(used[g.idx][0].type))
      .sort((a, b) => zs(sp.type, b.r) - zs(sp.type, a.r))[0]?.idx;
    const queue = [...specs];
    while (queue.length) {
      const sp = queue.shift()!;
      let ci = sp.fixed ? fixedCell[sp.type] : undefined;
      if (ci == null && tight && SMALL_ROOMS.includes(sp.type)) ci = pairSmall(sp);
      if (ci == null) {
        const small = SMALL_ROOMS.includes(sp.type), crit = roomWeight(sp.type) >= 10;
        const cands = grid.filter(g => !g.centre && (used[g.idx].length === 0 || (small && used[g.idx].length === 1 && SMALL_ROOMS.includes(used[g.idx][0].type))));
        const score = (g: typeof grid[number]) => zs(sp.type, g.r) * 10 + (small && used[g.idx].length ? 1.5 : 0)
          + (opt.front && FRONTY.includes(sp.type) ? g.front * 6 : 0) + rnd() * (crit ? 0.5 : (opt.jitter || 4));
        // NB: the comparator draws random numbers like the original, so the sort order (and thus the
        // layout) depends on the engine's sort algorithm — identical in V8 (Chrome / Node).
        cands.sort((a, b) => score(b) - score(a));
        ci = cands[0]?.idx;
      }
      // No free cell: an essential room takes the cell of an optional one (store, study, office…).
      if (ci == null && !OPTIONAL_ROOMS.includes(sp.type)) {
        const victim = grid.filter(g => used[g.idx].length && used[g.idx].every(u => OPTIONAL_ROOMS.includes(u.type)))
          .sort((a, b) => zs(sp.type, b.r) - zs(sp.type, a.r))[0];
        if (victim) { skipped.push(...used[victim.idx].map(u => u.name)); used[victim.idx] = []; ci = victim.idx; }
        else { // share a cell that holds a single small room (pooja / toilet …)
          const sh = grid.filter(g => !g.centre && used[g.idx].length === 1 && SMALL_ROOMS.includes(used[g.idx][0].type)).sort((a, b) => zs(sp.type, b.r) - zs(sp.type, a.r))[0];
          if (sh) ci = sh.idx;
        }
      }
      // Living, kitchen, bedrooms and stairs are never left out: take a cell of small rooms and place those again.
      if (ci == null && MUST_HAVE.includes(sp.type)) {
        const take = grid.filter(g => !g.centre && used[g.idx].length && used[g.idx].every(u => SMALL_ROOMS.includes(u.type) && !u.fixed))
          .sort((a, b) => zs(sp.type, b.r) - zs(sp.type, a.r))[0];
        if (take) { queue.push(...used[take.idx]); used[take.idx] = []; ci = take.idx; }
      }
      // A small room with nowhere else to go: a strip beside one big room without its own bath.
      if (ci == null && SMALL_ROOMS.includes(sp.type)) {
        ci = grid.filter(g => !g.centre && used[g.idx].length === 1 && !SMALL_ROOMS.includes(used[g.idx][0].type) && !used[g.idx][0].att && strips(g.r).length)
          .sort((a, b) => zs(sp.type, b.r) - zs(sp.type, a.r))[0]?.idx;
      }
      if (ci == null) { skipped.push(sp.name); continue; }
      used[ci].push(sp);
      if (sp.fixed && fixedCell[sp.type] == null) fixedCell[sp.type] = ci;
    }
    if (skipped.length) notes.push(T.noteSkipped(T.floorShortNote(fi), skipped));
    const rooms: LayoutRoom[] = [], open: OpenCell[] = [];
    for (const g of grid) {
      const list = used[g.idx], r = g.r;
      if (!list.length) { open.push({ ...r, centre: g.centre }); continue; }
      if (list.length === 1) withBath(list[0], r, rooms);
      else share(list[0], list[1], r, rooms);
    }
    // Front setback: parking + lawn on the ground floor.
    const extra: LayoutRoom[] = [];
    if (fi === 0 && sb.front >= 8 && (h.extras.includes('parking') || h.extras.includes('lawn'))) {
      const strip = { x: 0, y: B.y + B.h, w: 1, h: 1 - B.y - B.h }, l = { ...strip, w: .5 }, rr = { ...strip, x: .5, w: .5 };
      const pk = zs('parking', l) >= zs('parking', rr) ? l : rr, other = pk === l ? rr : l;
      if (h.extras.includes('parking')) extra.push({ type: 'parking', name: 'Parking', ...pk });
      if (h.extras.includes('lawn')) extra.push({ type: 'balcony', name: 'Lawn', ...(h.extras.includes('parking') ? other : strip) });
    }
    // Main door (ground floor): middle of the longest run of good padas on the built front wall.
    let door: PlanPoint | null = null, doorPada = '', doorFx: string | null = null;
    if (fi === 0) {
      const runs: { a: number; b: number }[] = [];
      let cur: { a: number; b: number } | null = null;
      for (let fx = B.x + .02; fx <= B.x + B.w - .02; fx += .004) {
        const p = pada(bearT(fx, B.y + B.h) - dcl);
        if (p.fx === 'good') { if (!cur) cur = { a: fx, b: fx }; cur.b = fx; } else if (cur) { runs.push(cur); cur = null; }
      }
      if (cur) runs.push(cur);
      runs.sort((a, b) => (b.b - b.a) - (a.b - a.a));
      const dfx = runs.length ? (runs[0].a + runs[0].b) / 2 : .5, p = pada(bearT(dfx, B.y + B.h) - dcl);
      door = { fx: dfx, fy: B.y + B.h }; doorPada = T.doorPada(p.code, p.name, FXLABEL[p.fx]); doorFx = p.fx;
    }
    // Variant score (same weights as the result panel).
    const all = [...rooms, ...extra];
    for (const rm of all) {
      const rule = ROOMS[rm.type]; if (!rule || !rule.best.length) continue;
      const w = roomWeight(rm.type), sc = zs(rm.type, rm);
      max += w; got += w * (sc === 2 ? 1 : sc === 1 ? .6 : 0);
    }
    if (doorFx) { max += 15; got += 15 * (doorFx === 'good' ? 1 : doorFx === 'ok' ? .6 : 0); }
    max += skipped.length * 6; // missing rooms cost points
    result.push({ name: T.floorName(fi), short: fi === 0 ? 'G' : 'F' + fi, rects: all, open, door, doorPada, B, sb });
  });
  const cg = floorCanvasGeom(W, D);
  const floors: Floor[] = result.map((f, fi) => ({
    ...f, w: cg.cw, h: cg.ch, crop: cg.crop,
    rooms: f.rects.map((r, i): Room => ({ id: `${idp}${fi}-${i}`, type: r.type, name: r.name, fx: r.x + r.w / 2, fy: r.y + r.h / 2 })),
  }));
  return { floors, notes, score: max ? Math.round(100 * got / max) : 0, grid: `${cols}×${rows}` };
}

export interface VariantDef {
  key: string;
  label: string;
  opt: GenOptions;
}
/** 4 different layouts for the same plot and wishes; the user picks one. */
export const VARIANTS: VariantDef[] = [
  { key: 'vastu', label: '🧭 Vastu-first', opt: { cell: 13, seed: 1 } },
  { key: 'big', label: '🛋️ Bade kamre', opt: { cell: 16, seed: 2 } },
  { key: 'front', label: '🚪 Living aage (road side)', opt: { cell: 13, seed: 3, front: true } },
  { key: 'alt', label: '🔀 Alag arrangement', opt: { cell: 12, seed: 7, jitter: 12 } },
];
export type Variant = VariantDef & GeneratedHouse;

export function genVariants(h: HouseConfig, W: number, D: number, theta: number, decl: number): Variant[] {
  return VARIANTS.map(v => ({ ...v, ...genHouse(h, W, D, theta, decl, { ...v.opt, idPrefix: v.key + '-' }) }));
}

/** Highest-scoring variant (first on ties), the default pick. */
export const bestVariant = (vs: Variant[]): Variant | undefined => [...vs].sort((a, b) => b.score - a.score)[0];

export interface RenderedFloor {
  /** JPEG data URL. */
  src: string;
  w: number;
  h: number;
  crop: Rect;
}

/**
 * Draw one floor as a clean plan image (plot, setbacks, rooms with sizes, door, north arrow) — canvas → JPEG.
 * Browser only; returns null without a DOM.
 */
export function renderFloor(f: Floor, h: HouseConfig, W: number, D: number, theta: number, decl: number): RenderedFloor | null {
  if (typeof document === 'undefined') return null;
  const { ppf, m, Wp, Dp, cw, ch, crop } = floorCanvasGeom(W, D);
  const cv = document.createElement('canvas'); cv.width = cw; cv.height = ch;
  const x = cv.getContext('2d');
  if (!x) return null;
  const X = (v: number) => v * Wp, Y = (v: number) => v * Dp;
  x.fillStyle = '#fff'; x.fillRect(0, 0, cw, ch); x.save(); x.translate(m, m);
  x.fillStyle = '#eef6ea'; x.fillRect(0, 0, Wp, Dp); // plot (setbacks = green)
  x.setLineDash([10, 6]); x.strokeStyle = '#6b7280'; x.lineWidth = 2; x.strokeRect(0, 0, Wp, Dp); x.setLineDash([]);
  x.fillStyle = '#fff'; x.fillRect(X(f.B.x), Y(f.B.y), X(f.B.w), Y(f.B.h));
  const fs = Math.max(11, Math.min(18, ppf * 0.7));
  x.textAlign = 'center'; x.textBaseline = 'middle';
  for (const o of f.open || []) {
    x.fillStyle = o.centre ? '#fff8e6' : '#f6f5f2'; x.fillRect(X(o.x), Y(o.y), X(o.w), Y(o.h));
    x.setLineDash([6, 5]); x.strokeStyle = '#bbb'; x.lineWidth = 1.5; x.strokeRect(X(o.x), Y(o.y), X(o.w), Y(o.h)); x.setLineDash([]);
    if (!o.centre) { x.fillStyle = '#9ca3af'; x.font = `${fs * .75}px Arial`; x.fillText('OPEN', X(o.x + o.w / 2), Y(o.y + o.h / 2)); }
  }
  for (const r of f.rects) {
    const rx = X(r.x), ry = Y(r.y), rw = X(r.w), rh = Y(r.h);
    x.fillStyle = ROOM_FILL[r.type] || '#f4f4f4'; x.fillRect(rx, ry, rw, rh);
    if (r.type === 'staircase') { x.strokeStyle = '#8a6d4b'; x.lineWidth = 1; for (let k = 1; k < 8; k++) { x.beginPath(); x.moveTo(rx, ry + rh * k / 8); x.lineTo(rx + rw, ry + rh * k / 8); x.stroke(); } }
    x.strokeStyle = '#333'; x.lineWidth = 2.5; x.strokeRect(rx, ry, rw, rh);
    const small = rw < 70 || rh < 50, f2 = small ? fs * .8 : fs;
    x.fillStyle = '#111'; x.font = `bold ${f2}px Arial`; x.fillText(r.name.toUpperCase(), rx + rw / 2, ry + rh / 2 - f2 * .55);
    x.font = `${f2 * .8}px Arial`; x.fillText(`${Math.round(r.w * W)}' × ${Math.round(r.h * D)}'`, rx + rw / 2, ry + rh / 2 + f2 * .6);
  }
  const cx0 = f.B.x + f.B.w / 3, cy0 = f.B.y + f.B.h / 3;
  x.setLineDash([8, 6]); x.strokeStyle = '#b45309'; x.lineWidth = 2; x.strokeRect(X(cx0), Y(cy0), X(f.B.w / 3), Y(f.B.h / 3)); x.setLineDash([]);
  x.fillStyle = '#b45309'; x.font = `bold ${fs * .85}px Arial`; x.fillText('BRAHMASTHAN', X(cx0 + f.B.w / 6), Y(cy0 + f.B.h / 6) - fs * .5);
  x.font = `${fs * .75}px Arial`; x.fillText('(open lobby)', X(cx0 + f.B.w / 6), Y(cy0 + f.B.h / 6) + fs * .6);
  x.strokeStyle = '#000'; x.lineWidth = 7; x.strokeRect(X(f.B.x), Y(f.B.y), X(f.B.w), Y(f.B.h));
  if (f.door) {
    const dw = Math.min(4 / W, .2) * Wp, dx = X(f.door.fx) - dw / 2, dy = Y(f.door.fy);
    x.fillStyle = '#fff'; x.fillRect(dx, dy - 6, dw, 12);
    x.strokeStyle = '#c2410c'; x.lineWidth = 2.5; x.beginPath(); x.moveTo(dx, dy); x.lineTo(dx, dy - dw); x.arc(dx, dy, dw, -Math.PI / 2, 0); x.stroke();
    x.fillStyle = '#c2410c'; x.font = `bold ${fs * .8}px Arial`; x.fillText('MAIN DOOR', X(f.door.fx), dy + 18);
  }
  x.fillStyle = '#000'; x.font = `${fs}px Arial`;
  x.fillText(`Plot ${r1(W)} ft`, Wp / 2, -32);
  x.save(); x.translate(-36, Dp / 2); x.rotate(-Math.PI / 2); x.fillText(`Plot ${r1(D)} ft`, 0, 0); x.restore();
  x.fillStyle = '#d6d3cd'; x.fillRect(-m, Dp + 46, cw, 66);
  x.fillStyle = '#333'; x.font = `bold ${fs * 1.1}px Arial`; x.fillText('ROAD', Wp / 2, Dp + 79);
  x.restore();
  x.save(); x.translate(cw - 55, 60); x.rotate(norm(-theta) * D2R);
  x.fillStyle = '#c2410c'; x.beginPath(); x.moveTo(0, -32); x.lineTo(-13, 14); x.lineTo(0, 6); x.lineTo(13, 14); x.closePath(); x.fill();
  x.fillStyle = '#000'; x.font = 'bold 18px Arial'; x.textAlign = 'center'; x.fillText('N', 0, -42); x.restore();
  x.fillStyle = '#555'; x.font = '15px Arial'; x.textAlign = 'left';
  x.fillText(T.floorFooter(f.name.toUpperCase(), h.beds, T.houseTypeName[h.type], ZNAME[zone16(norm(theta + 180 - (+decl || 0)))]), 16, ch - 18);
  return { src: cv.toDataURL('image/jpeg', 0.9), w: cw, h: ch, crop };
}

// ---------- state transitions of the build flow ----------

/** Show a floor of the generated house (`applyFloor`). Image src / key must be filled by the caller. */
export function applyFloor(s: Pick<VastuState, 'floorsData'>, i: number): Partial<VastuState> | null {
  const f = s.floorsData?.[i];
  if (!f) return null;
  return { curFloor: i, img: { key: f.imageKey ?? null, w: f.w, h: f.h }, crop: f.crop, rooms: f.rooms, door: f.door };
}

/** Choose a variant (`pickVariant`): floors, notes (base notes + variant notes) and the current floor. */
export function pickVariant(s: Pick<VastuState, 'auto' | 'baseNotes' | 'curFloor'>, variants: Variant[], key: string): Partial<VastuState> | null {
  const v = variants.find(x => x.key === key);
  if (!v) return null;
  const patch: Partial<VastuState> = { variantKey: key, floorsData: v.floors };
  if (s.auto) patch.auto = { ...s.auto, notes: [...(s.baseNotes || []), ...v.notes] };
  return { ...patch, ...applyFloor({ floorsData: v.floors }, Math.min(s.curFloor || 0, v.floors.length - 1)) };
}

export interface PlotHouse {
  patch: Partial<VastuState>;
  variants: Variant[];
  /** Variant to show: the previously chosen style, else the best-scoring one. */
  pick: string;
}

/**
 * No plan: drawn plot corners → house variants (`generateFromPlot`). The road bearing comes from the caller, in the
 * original's order: road-side picker (`T.srcRoadChosen`), else `state.frontB` (`T.srcFrontChosen`), else
 * `googleRoad(...).bearing` (`T.srcGoogleRoad`), else `nearestRoad` on Overpass within 100 m (`T.srcOsmRoad`);
 * null = assume East.
 * Irregular plot: the house goes in the largest rectangle that fits inside it; the rest stays open.
 */
export function planFromPlot(s: VastuState, roadB: number | null, roadSrc = ''): PlotHouse | null {
  const pts = s.plotPts;
  if (!pts || pts.length < 3) return null;
  const G = plotGeom(pts), P = G.P, notes: string[] = [];
  if (!G.rect) return null;
  const fill = G.area / G.rect.area;
  const rect: MinRect | InscribedRect = fill < 0.97 ? (inscribedRect(G.loc, G.rect.axis) || G.rect) : G.rect, cLL = P.inv(rect.c);
  if (rect !== G.rect) notes.push(T.noteIrregularPlot(pts.length, Math.round(rect.len / FT), Math.round(rect.wid / FT)));
  if (roadB == null) { roadB = 90; roadSrc = ''; notes.push(T.noteRoadAssumedEast); }
  const rb = roadB;
  // Road side = the rectangle side whose outward normal points closest to the road.
  const F = [0, 90, 180, 270].map(k => norm(rect.axis + k)).sort((a, b) => adiff(a, rb) - adiff(b, rb))[0];
  const aligned = adiff(F, rect.axis) < 45 || adiff(F, rect.axis) > 135;
  const Wft = (aligned ? rect.wid : rect.len) / FT, Dft = (aligned ? rect.len : rect.wid) / FT, theta = norm(F + 180);
  const hs = s.house;
  const variants = genVariants(hs, Wft, Dft, theta, s.decl);
  const auto: AutoPlacement = { side: 'bottom', sources: [T.srcDrawnPlot, roadSrc].filter(Boolean), notes, conf: roadSrc ? 'high' : 'medium' };
  const patch: Partial<VastuState> = {
    W: r1(Wft), D: r1(Dft), unit: 'ft', arrow: norm(-theta), roadSide: 'bottom', center: cLL, rot: r1(theta), manual: true, raw: null, pin: null,
    genCtx: { W: Wft, D: Dft, theta }, generated: { bhk: hs.beds, floors: hs.floors, type: hs.type }, baseNotes: notes, auto,
  };
  const pick = (variants.find(v => v.key === s.variantKey) || bestVariant(variants))!.key;
  return { patch, variants, pick };
}

/**
 * Uploaded plan + tapped corners (`alignPlanToPlot`): the plan is fitted exactly onto the plot's bounding
 * rectangle (works for tilted / irregular plots too). Which plan side goes where is chosen by scoring all
 * 4 rotations against the plan's shape, the nearest road and the plan's north arrow.
 * `roadB` = road bearing (null = unknown), `roadSrc` = its source label for the sources list.
 */
export function fitPlanToPlot(s: VastuState, roadB: number | null, roadSrc = ''): Partial<VastuState> | null {
  const pts = s.plotPts;
  if (!pts || pts.length < 3) return null;
  const G = plotGeom(pts), P = G.P, rect = G.rect;
  if (!rect) return null;
  const cLL = P.inv(rect.c), notes: string[] = [], sources = [T.srcCornersTapped(pts.length)];
  if (roadB != null && roadSrc) sources.push(roadSrc);
  const u = s.unit === 'ft' ? FT : 1, W = (Number(s.W) || 0) * u, D = (Number(s.D) || 0) * u, arrowTh = s.arrow == null ? null : norm(-s.arrow);
  const sides: Side[] = s.roadSide !== 'unknown' ? [s.roadSide] : ['top', 'right', 'bottom', 'left'];
  let best: { e: number; th: number; side: Side; rw: number; rd: number } | null = null;
  for (const k of [0, 90, 180, 270]) {
    const th = norm(rect.axis + k), ax = adiff(th, rect.axis) < 45 || adiff(th, rect.axis) > 135;
    const rw = ax ? rect.wid : rect.len, rd = ax ? rect.len : rect.wid; // plan width runs along th+90
    for (const side of sides) {
      let e = 0;
      if (W && D) e += Math.abs(Math.log((W / D) / (rw / rd))) * 60;
      if (roadB != null) e += adiff(th + SIDE_OFF[side], roadB);
      if (arrowTh != null) e += adiff(th, arrowTh) * 0.7;
      if (s.roadSide === 'unknown' && side !== 'bottom') e += 5;
      if (!best || e < best.e) best = { e, th, side, rw, rd };
    }
  }
  if (!best) return null;
  if (arrowTh != null) { const dd = adiff(best.th, arrowTh); if (dd > 10) notes.push(T.noteArrowVsPlot(r1(dd))); }
  if (W && D) {
    const dw = Math.abs(best.rw - W) / W, dd = Math.abs(best.rd - D) / D;
    if (dw > 0.15 || dd > 0.15) notes.push(T.notePlotStretched(r1(best.rw / u), r1(best.rd / u), s.unit, s.W, s.D));
  }
  if (roadB == null && s.roadSide === 'unknown') notes.push(T.noteRoadSideUnknown);
  return {
    center: cLL, rot: r1(best.th), W: r1(best.rw / u), D: r1(best.rd / u), manual: true, raw: null, pin: null, searchPin: null,
    auto: { side: best.side, sources, notes, conf: roadB != null || arrowTh != null || s.roadSide !== 'unknown' ? 'high' : 'medium' },
  };
}

/**
 * Point to look up the nearest road for the plot flows: the bounding rectangle's centre for `fitPlanToPlot`,
 * the house rectangle's centre (inscribed rectangle on irregular plots) for `planFromPlot`.
 */
export function plotRoadProbe(pts: LatLng[], forBuild: boolean): LatLng | null {
  if (pts.length < 3) return null;
  const G = plotGeom(pts);
  if (!G.rect) return null;
  const rect = forBuild && G.area / G.rect.area < 0.97 ? (inscribedRect(G.loc, G.rect.axis) || G.rect) : G.rect;
  return G.P.inv(rect.c);
}

// ---------- editing a designed floor ----------

export interface FloorEditTools {
  setDoor: (d: PlanPoint | null) => void;
  /** Built area of the floor. */
  B: Rect;
}
export interface FloorEdit {
  /** floorsData with the edited floor (its `imageKey` cleared: re-render it with `renderFloor` + `state.genCtx`) and the floor applied. */
  patch: Partial<VastuState>;
  /** What `mut` returned (false = nothing changed). */
  result: unknown;
}
type EditInput = Pick<VastuState, 'floorsData' | 'curFloor' | 'genCtx'>;

/**
 * Edit the current designed floor: `mut(rects, open, tools)` changes copies of its rooms / open cells, then the
 * room markers are rebuilt from the rectangles (fresh ids from `idBase`). null when there is nothing to edit
 * (uploaded plan, or a house from before rectangles were kept).
 */
export function editFloor(s: EditInput, mut: (rects: LayoutRoom[], open: OpenCell[], tools: FloorEditTools) => unknown, idBase: number = Date.now()): FloorEdit | null {
  const i = s.curFloor || 0, f = s.floorsData?.[i];
  if (!f?.rects || !s.genCtx) return null;
  const rects = f.rects.map(r => ({ ...r })), open = (f.open || []).map(o => ({ ...o }));
  let door = f.door ? { ...f.door } : null;
  const result = mut(rects, open, { setDoor: d => { door = d; }, B: f.B });
  const nf: Floor = {
    ...f, rects, open, door, imageKey: null,
    rooms: rects.map((r, k): Room => ({ id: `${f.short}-${idBase}-${k}`, type: r.type, name: r.name, fx: r.x + r.w / 2, fy: r.y + r.h / 2 })),
  };
  const floorsData = s.floorsData!.map((x, k) => (k === i ? nf : x));
  return { patch: { floorsData, ...applyFloor({ floorsData }, i) }, result };
}

const inRect = (p: PlanPoint, r: Rect) => p.fx >= r.x && p.fx <= r.x + r.w && p.fy >= r.y && p.fy <= r.y + r.h;

/**
 * A room dot dropped on the designed plan (its new position is already in `state.rooms`): on another room = swap
 * them, on an open cell = move there, never into the Brahmasthan centre; anywhere else it snaps back.
 */
export function dropRoom(s: EditInput & Pick<VastuState, 'rooms'>, id: string, idBase?: number): { patch: Partial<VastuState>; toast: string | null } | null {
  const idx = s.rooms.findIndex(r => String(r.id) === String(id)), p = s.rooms[idx];
  if (idx < 0) return null;
  let toast: string | null = null;
  const e = editFloor(s, (rects, open) => {
    const t = rects.findIndex((r, k) => k !== idx && inRect(p, r));
    if (t >= 0) {
      const a = rects[idx], b = rects[t];
      [a.type, b.type, a.name, b.name] = [b.type, a.type, b.name, a.name];
      toast = T.roomsSwapped(b.name, a.name);
      return;
    }
    const o = open.findIndex(r => inRect(p, r));
    if (o >= 0 && open[o].centre) { toast = T.keepBrahmaOpen; return; }
    if (o >= 0) {
      const a = rects[idx], cell = open[o];
      open[o] = { x: a.x, y: a.y, w: a.w, h: a.h, centre: false };
      Object.assign(a, { x: cell.x, y: cell.y, w: cell.w, h: cell.h });
      toast = T.roomMoved(a.name);
    }
  }, idBase);
  return e && { patch: e.patch, toast };
}

/** Main door dropped: it stays on the front wall of the built area, at the new spot along it. */
export function dropDoor(s: EditInput & Pick<VastuState, 'door'>, idBase?: number): Partial<VastuState> | null {
  const e = editFloor(s, (_rects, _open, h) => {
    if (!s.door) return false;
    const B = h.B;
    h.setDoor({ fx: Math.min(B.x + B.w - .03, Math.max(B.x + .03, s.door.fx)), fy: B.y + B.h });
  }, idBase);
  return e && e.patch;
}

/** Room pop-up: rename and / or change the type (a default name follows the new type). Works on designed and uploaded plans. */
export function updateRoom(s: EditInput & Pick<VastuState, 'rooms'>, id: string, change: { name?: string; type?: RoomType }, idBase?: number): Partial<VastuState> | null {
  const idx = s.rooms.findIndex(r => String(r.id) === String(id));
  if (idx < 0) return null;
  const fn = (r: { name: string; type: RoomType }) => {
    if (change.name != null && change.name.trim()) r.name = change.name.trim();
    if (change.type) { const old = ruleOf(r.type).label; if (!r.name || r.name === old) r.name = ROOMS[change.type].label; r.type = change.type; }
  };
  const e = editFloor(s, rects => fn(rects[idx]), idBase);
  if (e) return e.patch;
  const rooms = s.rooms.map(r => ({ ...r }));
  fn(rooms[idx]);
  return { rooms };
}

/** Room pop-up "remove": on a designed floor its rectangle becomes an open cell. */
export function deleteRoom(s: EditInput & Pick<VastuState, 'rooms'>, id: string, idBase?: number): Partial<VastuState> | null {
  const idx = s.rooms.findIndex(r => String(r.id) === String(id));
  if (idx < 0) return null;
  const e = editFloor(s, (rects, open) => { const [r] = rects.splice(idx, 1); open.push({ x: r.x, y: r.y, w: r.w, h: r.h, centre: false }); }, idBase);
  return e ? e.patch : { rooms: s.rooms.filter((_, k) => k !== idx) };
}
