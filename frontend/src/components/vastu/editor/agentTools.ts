// The Vastu AI agent's hands (Leadhood only): each tool the model calls (declared in the backend, vastu-agent.ts)
// done on the live project through the editor's own actions, returning a short note of what happened that goes
// back to the model.

import { VastuService } from '@/services/vastu.service';
import {
  CEILING_SUGGEST, FT, stoneNameOf, LAYING_DEFAULT, RATE_DEFAULTS, TILE_SIZES, Z16, applyFloor, applyRoomMove, areaStatement, autoFixFloor, boq, computeResults,
  costLines, costTotal, designWithFacade, facadeStyle, findRoom, furnishHouse, houseModel, paintFromWords, plotBearing, roomMoveOptions, squarePlot, plotShape,
  type CeilingKind, type ExtraKey, type FacadeStyle, type RoomType, type Finish, type Floor, type FloorLaying, type FurnitureItem, type HouseDesign, type LayPattern,
  type StoneRef, type VastuState, type View3D, type Zone16,
} from '../lib';

export type ToolOut = { ok: boolean; note: string; data?: unknown };
type View = 'map' | 'plan' | '3d' | 'doctor' | 'builder';

/** Besides its arguments a tool may use the photo the user attached last (JPEG, base64). */
export interface ToolExtra { photo?: string }

export interface AgentDeps {
  get: () => VastuState | null;
  patch: (p: Partial<VastuState> | ((cur: VastuState) => Partial<VastuState> | null)) => void;
  generate: (base?: Partial<VastuState>, pick?: number | 'auto') => Promise<void>;
  undo: () => void;
  setView: (v: View) => void;
  /** Tell the 3D view to show something (street view, zones, day / night, walk into a room). */
  show3d: (what: View3D) => void;
}

const EXTRA_WORDS: Record<ExtraKey, string[]> = {
  pooja: ['pooja', 'puja', 'mandir'], dining: ['dining'], study: ['study'], guest: ['guest'], store: ['store'], utility: ['utility', 'wash'],
  parking: ['parking', 'garage', 'car'], lawn: ['lawn', 'garden'], balcony: ['balcony'], lift: ['lift', 'elevator'], servant: ['servant', 'maid'], office: ['office'],
};
const extraOf = (w: string): ExtraKey | null => (Object.entries(EXTRA_WORDS).find(([, ws]) => ws.some(x => w.toLowerCase().includes(x)))?.[0] as ExtraKey) ?? null;
const design = (s: VastuState): HouseDesign => s.design ?? { floorStone: {}, defaultStone: null };
const ctxOf = (s: VastuState) => (s.genCtx ? { W: s.genCtx.W, D: s.genCtx.D, theta: s.genCtx.theta, decl: s.decl } : null);
/** Rooms (id, name, type) of every storey of the 3D model. */
const allRooms = (s: VastuState) => (houseModel(s)?.storeys ?? []).flatMap(st => st.slabs.filter(sl => sl.roomId && !sl.outside).map(sl => ({ id: sl.roomId!, name: sl.name, type: String(sl.type) })));

/** Best catalog stone for the words (first with a photo), as a finish. */
async function catalogStone(words: string): Promise<StoneRef | null> {
  const tries = [words, ...words.split(/\s+/).filter(w => w.length > 3)];
  for (const q of tries) {
    const r = await VastuService.stones({ search: q }).catch(() => null);
    const p = r?.items.find(x => x.images?.length);
    if (p) return { kind: 'product', productId: p.id, name: p.name, image: p.images[0] };
  }
  return null;
}

export function makeAgentTools(d: AgentDeps) {
  const need = () => { const s = d.get(); if (!s) throw new Error('No project loaded'); return s; };
  const setFloorOf = (s: VastuState, f: Floor) => {
    const cur = s.curFloor || 0;
    d.patch(prev => { const floorsData = [...(prev.floorsData || [])]; floorsData[cur] = f; return { floorsData, ...(applyFloor({ floorsData }, cur) ?? {}) }; });
  };

  const tools: Record<string, (a: Record<string, unknown>, extra: ToolExtra) => Promise<ToolOut>> = {
    async vastu_report() {
      const s = need(), r = computeResults(s);
      if (!r) return { ok: false, note: 'No plan to check yet' };
      d.setView('doctor');
      return {
        ok: true, note: `Score ${r.score ?? 'n/a'}, facing ${r.z16}`,
        data: { score: r.score, facing: r.z16, rooms: r.rooms.map(x => ({ room: x.label || x.name, zone: x.z, verdict: x.fx, best: x.ideal })), issues: r.issues.slice(0, 8).map(i => ({ title: i.title, fix: i.fix })) },
      };
    },
    async cost_estimate() {
      const s = need(), m = houseModel(s);
      if (!m) return { ok: false, note: 'No house in 3D yet' };
      const a = areaStatement(m, s), b = boq(m, a, s.design), c = costTotal(costLines(b, a, RATE_DEFAULTS), a);
      d.setView('builder');
      return {
        ok: true, note: `₹${Math.round(c.total).toLocaleString('en-IN')} total, ₹${Math.round(c.perSqft)}/sq ft`,
        data: {
          builtUpSqft: Math.round(a.totalBuiltUp), carpetSqft: Math.round(a.totalCarpet), storeys: m.storeys.length,
          cementBags: Math.ceil(b.mortarCement + b.plasterCement + b.concreteCement), steelKg: Math.round(b.steelKg), bricks: b.bricks,
          concreteM3: Math.round(b.concreteM3 * 10) / 10, sandM3: Math.round((b.mortarSand + b.plasterSand + b.concreteSand) * 10) / 10,
          flooring: b.flooring.map(f => ({ stone: f.stone || 'open area', orderSqft: f.orderSqft })),
          totalRupees: Math.round(c.total), perSqftRupees: Math.round(c.perSqft), note: 'default rates; local market rates can be applied in the Builder tab',
        },
      };
    },
    async move_room(a) {
      const s = need(), ctx = ctxOf(s), f = s.floorsData?.[s.curFloor || 0];
      if (!f || !ctx) return { ok: false, note: 'Only a designed house can have rooms moved' };
      const i = findRoom(f.rects.map(r => ({ name: r.name, type: r.type })), String(a.room ?? ''));
      if (i < 0) return { ok: false, note: `No room like "${a.room}" on this floor: ${f.rects.map(r => r.name).join(', ')}` };
      const zone = String(a.zone ?? '').toUpperCase() as Zone16;
      if (!Z16.includes(zone)) return { ok: false, note: `Unknown zone ${a.zone}` };
      const opts = roomMoveOptions(f, i, ctx), o = opts.find(x => x.zone === zone);
      if (!o) return { ok: false, note: `${f.rects[i].name} cannot go to ${zone} here; possible: ${[...new Set(opts.map(x => x.zone))].join(', ') || 'none'}` };
      setFloorOf(s, applyRoomMove(f, i, o));
      d.setView('plan');
      return { ok: true, note: `${f.rects[i].name} moved to ${zone}` };
    },
    async fix_vastu() {
      const s = need(), ctx = ctxOf(s), f = s.floorsData?.[s.curFloor || 0];
      if (!f || !ctx) return { ok: false, note: 'Only a designed house can be auto-fixed' };
      const before = computeResults(s)?.score ?? null, out = autoFixFloor(f, ctx);
      if (!out.steps.length) return { ok: true, note: 'Already the best arrangement for vastu' };
      setFloorOf(s, out.floor);
      d.setView('plan');
      return { ok: true, note: out.steps.map(st => `${st.room}: ${st.from} → ${st.to}`).join('; '), data: { scoreBefore: before } };
    },
    async set_house(a) {
      const s = need();
      if (s.flow !== 'build' || !s.plotPts) return { ok: false, note: 'House program can be changed for a new design on a drawn plot' };
      const h = { ...s.house, extras: [...s.house.extras] };
      if (typeof a.floors === 'number') h.floors = Math.max(1, Math.min(3, Math.round(a.floors)));
      if (typeof a.bedrooms === 'number') h.beds = Math.max(1, Math.min(6, Math.round(a.bedrooms)));
      if (typeof a.house_type === 'string' && ['independent', 'duplex', 'row', 'farm'].includes(a.house_type)) h.type = a.house_type as typeof h.type;
      for (const w of (Array.isArray(a.add) ? a.add : []) as string[]) { const k = extraOf(w); if (k && !h.extras.includes(k)) h.extras.push(k); }
      for (const w of (Array.isArray(a.remove) ? a.remove : []) as string[]) { const k = extraOf(w); if (k) h.extras = h.extras.filter(x => x !== k); }
      d.patch({ house: h });
      await d.generate({ house: h });
      d.setView('plan');
      return { ok: true, note: `Redesigned: ${h.type}, ${h.floors} floor(s), ${h.beds} bedroom(s), extras ${h.extras.join(', ') || 'none'} (call vastu_report for the new score)` };
    },
    async set_floor_stone(a) {
      const s = need(), stone = await catalogStone(String(a.stone ?? ''));
      if (!stone) return { ok: false, note: `No catalog stone found for "${a.stone}"` };
      const room = String(a.room ?? 'all');
      if (/^all|sab|every/i.test(room)) {
        d.patch(cur => ({ design: { ...design(cur), floorStone: {}, defaultStone: stone } }));
        d.setView('3d');
        return { ok: true, note: `${stone.name} on every floor` };
      }
      const rooms = allRooms(s), i = findRoom(rooms, room);
      if (i < 0) return { ok: false, note: `No room like "${room}"; rooms: ${rooms.map(r => r.name).join(', ')}` };
      d.patch(cur => ({ design: { ...design(cur), floorStone: { ...design(cur).floorStone, [rooms[i].id]: stone } } }));
      d.setView('3d');
      return { ok: true, note: `${stone.name} in ${rooms[i].name}` };
    },
    async set_walls(a) {
      const s = need(), room = String(a.room ?? 'all');
      let f: Finish | null = null;
      if (typeof a.stone === 'string' && a.stone) f = await catalogStone(a.stone);
      if (!f && typeof a.paint === 'string') { const c = paintFromWords(a.paint); if (c) f = { kind: 'paint', color: c, name: a.paint }; }
      if (!f) return { ok: false, note: 'Say a paint colour or a catalog stone' };
      const fin = f;
      if (/^out|bahar|elevation|exterior/i.test(room)) { d.patch(cur => ({ design: { ...design(cur), outerFinish: fin } })); d.setView('3d'); return { ok: true, note: `Outside walls: ${fin.name}` }; }
      const rooms = allRooms(s);
      if (/^all|sab|every/i.test(room)) {
        d.patch(cur => ({ design: { ...design(cur), wallFinish: Object.fromEntries(rooms.map(r => [r.id, fin])) } }));
        d.setView('3d');
        return { ok: true, note: `All inside walls: ${fin.name}` };
      }
      const i = findRoom(rooms, room);
      if (i < 0) return { ok: false, note: `No room like "${room}"` };
      d.patch(cur => ({ design: { ...design(cur), wallFinish: { ...(design(cur).wallFinish ?? {}), [rooms[i].id]: fin } } }));
      d.setView('3d');
      return { ok: true, note: `${rooms[i].name} walls: ${fin.name}` };
    },
    async set_floor_pattern(a) {
      const s = need(), room = String(a.room ?? 'all'), pattern = String(a.pattern ?? 'straight');
      const size = TILE_SIZES.find(z => z.key === a.tile)?.tile ?? LAYING_DEFAULT.tile;
      const lay: FloorLaying | null = pattern === 'none' ? null : { ...LAYING_DEFAULT, pattern: pattern as LayPattern, tile: size };
      const rooms = allRooms(s), pick = /^all|sab|every/i.test(room) ? rooms : (() => { const i = findRoom(rooms, room); return i < 0 ? [] : [rooms[i]]; })();
      if (!pick.length) return { ok: false, note: `No room like "${room}"` };
      d.patch(cur => {
        const all = { ...(design(cur).floorLaying ?? {}) };
        for (const r of pick) { if (lay) all[r.id] = lay; else delete all[r.id]; }
        return { design: { ...design(cur), floorLaying: all } };
      });
      d.setView('3d');
      return { ok: true, note: `${pattern} in ${pick.map(r => r.name).join(', ')}` };
    },
    async set_ceiling(a) {
      const s = need(), room = String(a.room ?? 'all'), kind = String(a.kind ?? 'plain') as CeilingKind;
      const rooms = allRooms(s), pick = /^all|sab|every/i.test(room) ? rooms : (() => { const i = findRoom(rooms, room); return i < 0 ? [] : [rooms[i]]; })();
      if (!pick.length) return { ok: false, note: `No room like "${room}"` };
      d.patch(cur => ({ design: { ...design(cur), ceiling: { ...(design(cur).ceiling ?? {}), ...Object.fromEntries(pick.map(r => [r.id, { ...(design(cur).ceiling?.[r.id] ?? {}), kind }])) } } }));
      d.setView('3d');
      return { ok: true, note: `${kind} ceiling in ${pick.map(r => r.name).join(', ')} (walk inside to see it)` };
    },
    async set_front_design(a) {
      const s = need(), m = houseModel(s), st = String(a.style ?? 'modern') as FacadeStyle;
      if (!m) return { ok: false, note: 'No house in 3D yet' };
      d.patch(cur => ({ design: { ...design(cur), facade: facadeStyle(st, m.storeys.length) } }));
      d.setView('3d');
      d.show3d('street');
      return { ok: true, note: `${st} front applied` };
    },
    async front_from_photo(_a, extra) {
      if (!extra.photo) return { ok: false, note: 'No photo attached: ask the user to attach a photo of the house front' };
      const s = need();
      if (!houseModel(s)) return { ok: false, note: 'No house in 3D yet' };
      const { facade } = await VastuService.readFacade(extra.photo);
      d.patch(cur => ({ design: designWithFacade(design(cur), facade) }));
      d.setView('3d');
      d.show3d('street');
      return { ok: true, note: facade.description || 'Front built like the photo' };
    },
    async set_road(a) {
      const side = (['front', 'left', 'right', 'back'].includes(String(a.side)) ? a.side : 'front') as 'front' | 'left' | 'right' | 'back';
      const width = ({ lane: 4, street: 6, main: 9, highway: 12 } as Record<string, number>)[String(a.width ?? 'street')] ?? 6;
      const gap = Math.max(0, Number(a.gap_ft) || 0) * FT;
      d.patch(cur => ({ design: { ...design(cur), road: { side, gap, width } } }));
      d.setView('3d');
      return { ok: true, note: `Road at the ${side}, ${Math.round(gap / FT)} ft away, ${width} m wide` };
    },
    async face_road(a) {
      const s = need(), z = String(a.direction ?? '').toUpperCase() as Zone16, i = Z16.indexOf(z);
      if (i < 0) return { ok: false, note: `Unknown direction ${a.direction}` };
      if (s.flow !== 'build' || !s.plotPts) return { ok: false, note: 'Only a new design can be turned' };
      const b = i * 22.5;
      await d.generate({ frontB: b }, b);
      d.setView('plan');
      return { ok: true, note: `House redesigned facing ${z} (call vastu_report for the new score)` };
    },
    async straighten_plot() {
      const s = need();
      if (!s.plotPts || s.plotPts.length < 3 || s.flow !== 'build') return { ok: false, note: 'Needs a plot drawn on the map for a new design' };
      const pts = squarePlot(s.plotPts, plotBearing(s.plotPts)), base = { plotPts: pts, shape: plotShape(pts, s.decl) };
      d.patch(base);
      await d.generate(base);
      return { ok: true, note: `Plot is now a ${base.shape?.sqft ?? ''} sq ft rectangle; house redesigned` };
    },
    async furnish() {
      const s = need(), m = houseModel(s);
      if (!m) return { ok: false, note: 'No house in 3D yet' };
      const have = (s.design?.objects ?? []) as FurnitureItem[], add = furnishHouse(m, s, have);
      d.patch(cur => ({ design: { ...design(cur), objects: [...((design(cur).objects ?? []) as FurnitureItem[]), ...add] } }));
      d.setView('3d');
      return { ok: true, note: add.length ? `${add.length} items placed the vastu way` : 'Every room already has furniture' };
    },
    async show(a) {
      const v = String(a.view ?? '3d');
      if (v === 'street' || v === 'zones' || v === 'day' || v === 'night') { d.setView('3d'); d.show3d(v); }
      else if (['map', 'plan', '3d', 'doctor', 'builder'].includes(v)) d.setView(v as View);
      else return { ok: false, note: `Unknown view ${v}` };
      return { ok: true, note: `Showing ${v}` };
    },
    async go_to_room(a) {
      const s = need(), rooms = allRooms(s), i = findRoom(rooms, String(a.room ?? ''));
      if (i < 0) return { ok: false, note: `No room like "${String(a.room ?? '')}". Rooms: ${rooms.map(r => r.name).join(', ')}` };
      const r = rooms[i], ds = design(s);
      const floor = stoneNameOf(ds, r.id);
      const ceiling = ds.ceiling?.[r.id]?.kind ?? CEILING_SUGGEST[r.type as RoomType] ?? 'none';
      d.setView('3d');
      d.show3d({ room: r.id });
      return { ok: true, note: `Walking into ${r.name}`, data: { room: r.name, floor, ceiling } };
    },
    async undo(a) {
      const n = Math.max(1, Math.min(10, Math.round(Number(a.steps) || 1)));
      for (let i = 0; i < n; i++) d.undo();
      return { ok: true, note: `Undid ${n} change(s)` };
    },
  };

  return async (name: string, args: Record<string, unknown>, extra: ToolExtra = {}): Promise<ToolOut> => {
    const f = tools[name];
    if (!f) return { ok: false, note: `Unknown tool ${name}` };
    return f(args ?? {}, extra);
  };
}
