// Vastu knowledge (16 zones, 32 entrance padas, room rules) and the analysis: facing, door, room verdicts,
// plot cuts / extensions, front-wall door guide, score and issues. Ported 1:1 from the standalone app.

import { D2R, FT, R2D, SIDE_OFF, adiff, bearingXY, inPoly, norm, plotGeom, r1, toMetres } from './geo';
import { T } from './texts';
import type {
  Dir8, DoorResult, FrontSegment, Fx, Issue, LatLng, PadaInfo, PadaSide, PlanPoint, PlotCut, PlotShape, Rect,
  Results, RoomResult, RoomType, Side, VastuState, Zone16,
} from './types';

export const Z16: Zone16[] = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
export const ZNAME: Record<Zone16, string> = {
  N: 'North', NNE: 'North-North-East', NE: 'North-East', ENE: 'East-North-East', E: 'East', ESE: 'East-South-East',
  SE: 'South-East', SSE: 'South-South-East', S: 'South', SSW: 'South-South-West', SW: 'South-West', WSW: 'West-South-West',
  W: 'West', WNW: 'West-North-West', NW: 'North-West', NNW: 'North-North-West',
};
export const D8: Dir8[] = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
export const zone16 = (b: number): Zone16 => Z16[Math.floor(norm(b + 11.25) / 22.5) % 16];
export const dir8 = (b: number): Dir8 => D8[Math.floor(norm(b + 22.5) / 45) % 8];

type PadaRow = [name: string, note: string, fx: Fx];
/** 32 entrance padas, N1 starts at 315°, 11.25° each. */
export const PADAS: Record<PadaSide, PadaRow[]> = {
  N: [['Roga', 'illness, weakness', 'bad'], ['Naga', 'enmity, envy', 'bad'], ['Mukhya', 'wealth, opportunities', 'good'], ['Bhallat', 'abundance, gains', 'good'], ['Soma', 'wealth, peace', 'good'], ['Bhujag', 'disputes', 'bad'], ['Aditi', 'family friction', 'bad'], ['Diti', 'average results', 'ok']],
  E: [['Shikhi', 'fire risk, losses', 'bad'], ['Parjanya', 'high expenses', 'bad'], ['Jayant', 'success, money', 'good'], ['Mahendra', 'fame, govt support', 'good'], ['Surya', 'anger, ego', 'bad'], ['Satya', 'trust issues', 'bad'], ['Bhrisha', 'harshness', 'bad'], ['Antariksh', 'theft, loss', 'bad']],
  S: [['Anil', 'weak progeny', 'bad'], ['Pusha', 'dependency', 'bad'], ['Vitatha', 'prosperity', 'good'], ['Grihakshat', 'growth, wealth', 'good'], ['Yama', 'heavy expenses', 'bad'], ['Gandharva', 'poverty, ill-fame', 'bad'], ['Bhringraj', 'losses', 'bad'], ['Mriga', 'weak results', 'bad']],
  W: [['Pitra', 'health issues', 'bad'], ['Dauwarik', 'job dissatisfaction', 'bad'], ['Sugreev', 'growth, prosperity', 'good'], ['Pushpdant', 'wishes fulfilled', 'good'], ['Varun', 'ambition, average', 'ok'], ['Asura', 'depression', 'bad'], ['Shosha', 'sorrow', 'bad'], ['Papyakshma', 'addictions', 'bad']],
};
const PADA_SIDES = 'NESW' as const;

/** Entrance pada for a compass bearing (non-finite → 0°). */
export function pada(b: number): PadaInfo {
  if (!Number.isFinite(b)) b = 0;
  const k = Math.floor(norm(b - 315) / 11.25) % 32, side = PADA_SIDES[k >> 3] as PadaSide, i = k % 8;
  const [name, note, fx] = PADAS[side][i];
  return { code: side + (i + 1), name, note, fx };
}
export const FXLABEL: Record<Fx, string> = { good: 'good', ok: 'neutral', bad: 'avoid' };

export interface RoomRule {
  label: string;
  best: Zone16[];
  ok: Zone16[];
}
export const ROOMS: Record<RoomType, RoomRule> = {
  kitchen: { label: 'Kitchen', best: ['SE'], ok: ['SSE', 'ESE', 'S', 'E', 'NW'] },
  master_bedroom: { label: 'Master Bedroom', best: ['SW'], ok: ['SSW', 'WSW', 'S', 'W'] },
  bedroom: { label: 'Bedroom', best: ['SW', 'W', 'S'], ok: ['SSW', 'WSW', 'WNW', 'NW', 'E'] },
  kids_bedroom: { label: 'Kids Bedroom', best: ['W', 'WNW'], ok: ['NW', 'WSW', 'E'] },
  guest_bedroom: { label: 'Guest Bedroom', best: ['NW'], ok: ['WNW', 'NNW', 'W'] },
  pooja: { label: 'Pooja / Mandir', best: ['NE'], ok: ['ENE', 'NNE', 'E', 'N'] },
  toilet: { label: 'Toilet / Bath', best: ['WNW', 'SSW', 'ESE'], ok: ['NW', 'W', 'S'] },
  living: { label: 'Living / Drawing', best: ['N', 'NE', 'E'], ok: ['NNE', 'ENE', 'NW', 'NNW'] },
  dining: { label: 'Dining', best: ['W', 'E'], ok: ['WNW', 'N', 'S'] },
  study: { label: 'Study', best: ['WSW', 'W'], ok: ['E', 'NE', 'N', 'ENE'] },
  staircase: { label: 'Staircase', best: ['S', 'SW', 'W'], ok: ['SSW', 'WSW', 'SSE', 'NW'] },
  store: { label: 'Store', best: ['SW'], ok: ['S', 'W', 'NW', 'SSW', 'WSW'] },
  ug_water: { label: 'Underground tank / Borewell', best: ['NE', 'N', 'E'], ok: ['NNE', 'ENE'] },
  oh_tank: { label: 'Overhead tank', best: ['SW', 'W'], ok: ['S', 'SSW', 'WSW'] },
  septic: { label: 'Septic tank', best: ['WNW', 'NW'], ok: ['W', 'NNW'] },
  parking: { label: 'Parking / Garage', best: ['NW', 'SE'], ok: ['N', 'E', 'WNW', 'ESE'] },
  balcony: { label: 'Balcony / Open area', best: ['N', 'E', 'NE'], ok: ['NNE', 'ENE', 'NNW', 'ESE'] },
  lounge: { label: 'Family lounge', best: ['N', 'NE', 'E', 'NW'], ok: ['NNE', 'ENE', 'NNW'] },
  utility: { label: 'Utility / Wash', best: ['NW', 'WNW'], ok: ['W', 'SSE', 'SSW'] },
  lift: { label: 'Lift', best: ['W', 'S', 'SW'], ok: ['NW', 'WSW', 'SSW', 'SSE'] },
  servant: { label: 'Servant room', best: ['NW', 'SE'], ok: ['WNW', 'ESE', 'NNW'] },
  office: { label: 'Home office', best: ['N', 'E', 'NE'], ok: ['NNE', 'ENE', 'W', 'WSW'] },
  other: { label: 'Other', best: [], ok: [] },
};
/** Rule for a room type; unknown types (old drafts, AI output) fall back to `other`. */
export const ruleOf = (type: string): RoomRule => ROOMS[type as RoomType] || ROOMS.other;

// ---------- vastu knowledge: why a zone suits a room, what a zone loses, practical tips ----------
/** Meaning of each of the 16 zones and what goes wrong when it is misused (16-zone / MahaVastu style). */
export const ZONE_INFO: Record<Zone16, { mean: string; hurt: string }> = {
  N: { mean: 'wealth & new opportunities', hurt: 'blocks the flow of money and new opportunities' },
  NNE: { mean: 'health & immunity', hurt: 'weakens health and immunity of the family' },
  NE: { mean: 'clarity, wisdom & the divine', hurt: 'disturbs clarity of mind and spiritual peace — the most sensitive corner' },
  ENE: { mean: 'fun, freshness & recreation', hurt: 'takes away joy and freshness at home' },
  E: { mean: 'social connections & government support', hurt: 'weakens social circle and support from authorities' },
  ESE: { mean: 'churning & analysis (anxiety when misused)', hurt: 'creates overthinking and anxiety' },
  SE: { mean: 'fire, cash flow & liquidity', hurt: 'causes cash-flow problems and fire–water clash' },
  SSE: { mean: 'confidence & power', hurt: 'drains confidence and strength' },
  S: { mean: 'fame & relaxation', hurt: 'affects reputation and rest' },
  SSW: { mean: 'disposal & expenditure', hurt: 'leads to wasteful expenses' },
  SW: { mean: 'skills, relationships & stability (earth)', hurt: 'shakes stability, relationships and control of the head of family' },
  WSW: { mean: 'education & savings', hurt: 'hurts studies and savings' },
  W: { mean: 'profit & gains', hurt: 'reduces gains from effort' },
  WNW: { mean: 'detox & letting go (depression when misused)', hurt: 'can bring low mood and depression' },
  NW: { mean: 'support, banking & movement (air)', hurt: 'weakens support from people and banks' },
  NNW: { mean: 'attraction & relationships', hurt: 'reduces attraction between partners' },
};
/** Ruling deity / planet / element of the 8 main directions (traditional Vastu Purusha mandala). */
export const DIR8_INFO: Record<Dir8, string> = {
  N: 'Kuber · Mercury · Water', NE: 'Ishaan (Shiva) · Jupiter · Water', E: 'Indra · Sun · Air', SE: 'Agni · Venus · Fire',
  S: 'Yama · Mars · Fire', SW: 'Nairutya (Pitra) · Rahu · Earth', W: 'Varun · Saturn · Space', NW: 'Vayu · Moon · Air',
};
/** Why the ideal zones suit each room. */
export const ROOM_WHY: Record<RoomType, string> = {
  kitchen: 'Kitchen = fire. SE is the Agni (fire) zone, so cooking here supports health and cash flow.',
  master_bedroom: 'SW is the heavy earth zone — the head of the family gets stability, control and sound sleep here.',
  bedroom: 'S, SW and W are heavy, restful zones — good for deep sleep.',
  kids_bedroom: 'W and WNW support gains, growth and playful energy for children.',
  guest_bedroom: 'NW is the air (Vayu) zone of movement — guests are comfortable but do not overstay.',
  pooja: 'NE (Ishaan) is the divine, clear water zone — best for prayer and meditation.',
  toilet: 'WNW, SSW and ESE are the disposal zones — waste leaves without hurting the important zones.',
  living: 'N, NE and E bring morning light and new opportunities — good for meeting people.',
  dining: 'W (gains) and E (social) make meals satisfying and bring the family together.',
  study: 'WSW is the education zone and W supports results.',
  staircase: 'Stairs are heavy — S, SW and W can carry the weight without blocking light from N and E.',
  store: 'SW holds weight and keeps stocks stable.',
  ug_water: 'Underground water belongs to the water zones N, NE and E.',
  oh_tank: 'An overhead tank is heavy — the weight belongs in SW or W.',
  septic: 'WNW and NW are disposal / air zones, so a septic tank here does not harm the key corners.',
  parking: 'NW (movement) and SE suit vehicles.',
  balcony: 'Open areas in N, E and NE let in light and positive energy.',
  lounge: 'N, NE and E bring light and togetherness for the family.',
  utility: 'NW is the air zone — clothes dry fast and washing water leaves easily.',
  lift: 'A lift shaft is heavy and moving — W, S or SW carry it without blocking N and E.',
  servant: 'NW and SE suit helpers — movement and work zones.',
  office: 'N (opportunities) and E (connections) support work and growth.',
  other: '',
};
/** Practical tips when a room cannot be moved. */
export const ROOM_TIP: Record<RoomType, string> = {
  kitchen: 'Cook facing East and keep the stove in the SE part of the kitchen; keep sink and stove apart.',
  master_bedroom: 'Keep the bed in the SW part of the room and sleep with your head towards South.',
  bedroom: 'Keep the bed against the S or W wall; sleep with your head towards South or East.',
  kids_bedroom: 'Place the study table so the child faces East or North.',
  guest_bedroom: 'Keep the room light and uncluttered.',
  pooja: 'Face East or North while praying; keep the space clean and uncluttered.',
  toilet: 'Keep the door shut and the floor dry, add an exhaust fan; never place it in NE, SW or the centre during renovation.',
  living: 'Seat the family in the SW part of the room facing North or East.',
  dining: 'Eat facing East or North.',
  study: 'Sit facing East or North while studying.',
  staircase: 'Keep the space under the stairs empty and let the stairs climb clockwise.',
  store: 'Keep heavy items on the S / W side of the room.',
  ug_water: 'Keep it covered and leak-free.',
  oh_tank: 'Raise it on a platform and keep it leak-free.',
  septic: 'Keep it sealed and away from the plot boundary corners.',
  parking: 'Park facing North or East.',
  balcony: 'Keep it open and light; avoid heavy planters here.',
  lounge: 'Keep it bright and open towards N or E.',
  utility: 'Keep drains towards N or E and the area dry.',
  lift: 'Keep the lift lobby uncluttered.',
  servant: 'Keep the room clean and ventilated.',
  office: 'Sit facing North or East with a solid wall behind you.',
  other: 'Keep that zone light and clutter-free.',
};
/** Placements most schools treat as serious. */
export const SEVERE: Partial<Record<RoomType, Zone16[]>> = {
  toilet: ['NE', 'N', 'NNE', 'SW'], septic: ['NE', 'N', 'SW'], kitchen: ['NE', 'N', 'SW', 'NNE'],
  master_bedroom: ['NE', 'SE'], pooja: ['S', 'SW', 'SSW'], staircase: ['NE', 'N'], ug_water: ['SW', 'S', 'SE'], oh_tank: ['NE', 'N'],
};
/** Score weight of each placement (default 4). */
export const ROOM_WEIGHT: Partial<Record<RoomType, number>> = { kitchen: 12, master_bedroom: 12, pooja: 10, toilet: 10, staircase: 7, septic: 7, ug_water: 6, oh_tank: 5 };
export const roomWeight = (type: string): number => ROOM_WEIGHT[type as RoomType] || 4;

/** Compass-ring texts: zone attributes and the 32 pada deities as printed on the ring. */
export const ZATTR: Record<Zone16, string[]> = {
  N: ['WEALTH', 'OPPORTUNITIES'], NNE: ['HEALTH'], NE: ['CLARITY', 'MIND'], ENE: ['FUN', 'RECREATION'], E: ['SOCIAL', 'CONNECTIONS'],
  ESE: ['ANXIETY', 'CHURNING'], SE: ['CASH FLOW', 'FIRE'], SSE: ['CONFIDENCE', 'POWER'], S: ['FAME', 'RELAXATION'], SSW: ['DISPOSAL', 'EXPENDITURE'],
  SW: ['SKILL', 'RELATIONSHIP'], WSW: ['EDUCATION', 'SAVINGS'], W: ['PROFIT', 'GAINS'], WNW: ['DEPRESSION', 'DETOXIFICATION'], NW: ['BANKING', 'SUPPORT'], NNW: ['SEX', 'ATTRACTION'],
};
export const PADA_RING: Record<PadaSide, string[]> = {
  N: ['ROGA', 'NAGA', 'MUKHYA', 'BHALLATA', 'SOMA', 'BHUJAGA', 'ADITI', 'DITI'], E: ['SHIKHI', 'PARJANYA', 'JAYANTA', 'MAHENDRA', 'SURYA', 'SATYA', 'BHRSHA', 'AKASHA'],
  S: ['ANIL', 'PUSHA', 'VITATHA', 'GRIHAKSHTA', 'YAMA', 'GANDHARVA', 'BHRINGRAJA', 'MRIGHA'], W: ['PITRA', 'DAUVARIKA', 'SUGREEV', 'PUSHPDANTA', 'VARUNA', 'ASURA', 'SOSHA', 'PAPA YAKSMA'],
};

/** Where a compass zone falls on the plan drawing (so suggestions point at the paper plan). */
export const PLAN_SPOTS = ['upar', 'upar-daayein kona', 'daayein', 'neeche-daayein kona', 'neeche', 'neeche-baayein kona', 'baayein', 'upar-baayein kona'];
export function planSpot(z: Zone16, rot: number, decl: number): string {
  const b = Z16.indexOf(z) * 22.5 + (+decl || 0);
  return PLAN_SPOTS[Math.round(norm(b - rot) / 45) % 8];
}

// ---------- plot shape: cut (kata) and extended (badha) corners ----------
export const CUT_INFO: Record<Dir8, [severe: boolean, text: string]> = {
  NE: [true, 'NE kata hua — sabse gambhir dosh: clarity, sehat aur growth par asar.'], SW: [true, 'SW kata — stability, rishte aur ghar ke mukhiya ki pakad kamzor.'],
  SE: [false, 'SE kata — cash flow aur sehat par asar.'], NW: [false, 'NW kata — logon aur bank se support kam.'], N: [false, 'N kata — paise aur naye mauke kam.'],
  E: [false, 'E kata — social connections aur sarkari kaam mein dikkat.'], S: [false, 'S kata — naam aur aaraam par asar.'], W: [false, 'W kata — mehnat ka phal (gains) kam.'],
};
export const EXT_INFO: Record<Dir8, [fx: Fx, text: string]> = {
  NE: ['good', 'NE badha hua — bahut shubh: growth, clarity aur sehat.'], N: ['good', 'N badha — paise ke naye mauke.'], E: ['good', 'E badha — naam aur social support.'],
  NW: ['ok', 'NW badha — mixed: support badhta hai par asthirta bhi.'], SW: ['bad', 'SW badha — kharcha aur rishton mein tanav, ashubh.'],
  SE: ['bad', 'SE badha — jhagde aur cash flow ulta.'], S: ['bad', 'S badha — ashubh, badnami ya kharcha.'], W: ['bad', 'W badha — gains ruk sakte hain.'],
};

/**
 * Cut and extended corners: cover the plot's bounding box with a 3×3 grid, match the cells to the
 * 8 directions from the centroid and check how much of each cell the plot really fills.
 */
export function plotShape(pts: LatLng[] | null | undefined, decl: number): PlotShape | null {
  if (!pts || pts.length < 3) return null;
  const G = plotGeom(pts), r = G.rect;
  if (!r) return null;
  const ux = Math.sin(r.axis * D2R), uy = Math.cos(r.axis * D2R), dcl = +decl || 0;
  const st = G.loc.map(p => ({ x: p.x * ux + p.y * uy, y: -p.x * uy + p.y * ux }));
  const x0 = Math.min(...st.map(p => p.x)), x1 = Math.max(...st.map(p => p.x)), y0 = Math.min(...st.map(p => p.y)), y1 = Math.max(...st.map(p => p.y));
  const cells: { centre: boolean; cov: number; b: number }[] = [];
  for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) {
    const cx0 = x0 + (x1 - x0) * i / 3, cy0 = y0 + (y1 - y0) * j / 3, cw = (x1 - x0) / 3, chh = (y1 - y0) / 3;
    let inside = 0;
    for (let a = 0; a < 12; a++) for (let b = 0; b < 12; b++) if (inPoly(st, cx0 + (a + .5) * cw / 12, cy0 + (b + .5) * chh / 12)) inside++;
    const sm = cx0 + cw / 2, tm = cy0 + chh / 2, x = sm * ux - tm * uy, y = sm * uy + tm * ux;
    cells.push({ centre: i === 1 && j === 1, cov: inside / 144, b: bearingXY(x, y) });
  }
  const outer = cells.filter(c => !c.centre).sort((a, b) => a.b - b.b);
  let shift = 0, bestErr = Infinity;
  for (let s2 = 0; s2 < 8; s2++) {
    const e = outer.reduce((t, cl, k) => t + adiff(cl.b - dcl, ((k + s2) % 8) * 45), 0);
    if (e < bestErr) { bestErr = e; shift = s2; }
  }
  const cov = {} as Record<Dir8, number>;
  outer.forEach((cl, k) => { cov[D8[(k + shift) % 8]] = cl.cov; });
  const full = (d: Dir8) => cov[d] >= 0.9, part = (d: Dir8) => cov[d] < 0.85;
  const explained = new Set<Dir8>(), exts: PlotCut[] = [], cuts: PlotCut[] = [];
  D8.forEach((d, i) => {
    const a = D8[(i + 7) % 8], b = D8[(i + 1) % 8];
    if (full(d) && part(a) && part(b)) { exts.push({ d, pct: Math.round(100 * (2 - cov[a] - cov[b]) / 2) }); explained.add(a); explained.add(b); }
  });
  D8.forEach(d => { if (part(d) && !explained.has(d)) cuts.push({ d, pct: Math.round(100 * (1 - cov[d])) }); });
  return { sides: pts.length, sqft: Math.round(G.area / FT / FT), centroid: G.centroid, cuts, exts, regular: !cuts.length && !exts.length };
}

// ---------- results ----------

/** Inside the Brahmasthan = the middle ninth of the built box `B` (the whole plan for uploaded plans). */
export const inBrahmasthan = (p: PlanPoint, B: Rect): boolean =>
  p.fx > B.x + B.w / 3 && p.fx < B.x + B.w * 2 / 3 && p.fy > B.y + B.h / 3 && p.fy < B.y + B.h * 2 / 3;

/**
 * Verdict of a room type in a zone, as `computeResults` gives it: the Brahmasthan is bad (severe) for everything but a
 * balcony; then ideal / acceptable / not recommended (severe for SEVERE placements). `fx` null = no rule (type `other`).
 */
export function roomVerdict(type: string, z: Zone16, centre: boolean): { fx: Fx | null; severe: boolean; centre: boolean } {
  const rule = ruleOf(type);
  if (centre && type !== 'balcony') return { fx: 'bad', severe: true, centre: true };
  if (rule.best.includes(z)) return { fx: 'good', severe: false, centre: false };
  if (rule.ok.includes(z)) return { fx: 'ok', severe: false, centre: false };
  if (rule.best.length) return { fx: 'bad', severe: (SEVERE[type as RoomType] || []).includes(z), centre: false };
  return { fx: null, severe: false, centre: false };
}

/** Points a room earns towards the score (`got` in the score: weight × 1 / 0.6 / 0; severe only raises the maximum). */
export const roomPoints = (type: string, v: { fx: Fx | null; severe: boolean }): number =>
  v.fx ? roomWeight(type) * (v.severe ? 1.5 : 1) * (v.fx === 'good' ? 1 : v.fx === 'ok' ? 0.6 : 0) : 0;

/** Plan size in metres. */
export const planSizeM = (s: Pick<VastuState, 'W' | 'D' | 'unit'>): { Wm: number; Dm: number } =>
  ({ Wm: toMetres(s.W, s.unit), Dm: toMetres(s.D, s.unit) });

/** True bearing from plan centre to a point given as plan fractions. */
export function bearingFrac(s: Pick<VastuState, 'W' | 'D' | 'unit' | 'rot'>, fx: number, fy: number): number {
  const { Wm, Dm } = planSizeM(s);
  const u = (fx - 0.5) * Wm, v = (fy - 0.5) * Dm, c = Math.cos(s.rot * D2R), n = Math.sin(s.rot * D2R);
  return norm(Math.atan2(u * c - v * n, -(u * n + v * c)) * R2D);
}

/** Front side of the plan: the wall the user picked, else the detected one, else the plan's road side, else `fallback`. */
export function frontSide(s: Pick<VastuState, 'frontLock' | 'auto' | 'roadSide'>, fallback: Side): Side;
export function frontSide(s: Pick<VastuState, 'frontLock' | 'auto' | 'roadSide'>, fallback: null): Side | null;
export function frontSide(s: Pick<VastuState, 'frontLock' | 'auto' | 'roadSide'>, fallback: Side | null): Side | null {
  return s.frontLock || s.auto?.side || (s.roadSide !== 'unknown' ? s.roadSide : fallback);
}

/** Compass bearing (declination applied) of the outward direction of one plan side. */
export const sideFace = (s: Pick<VastuState, 'rot' | 'decl'>, side: Side): number => norm(s.rot + SIDE_OFF[side] - (+s.decl || 0));

/** The 4 "Ghar ka front" buttons: each side with its facing, sorted by bearing. */
export const frontChoices = (s: Pick<VastuState, 'rot' | 'decl'>): { side: Side; b: number; zone: Zone16 }[] =>
  (['top', 'right', 'bottom', 'left'] as Side[]).map(side => ({ side, b: sideFace(s, side), zone: zone16(sideFace(s, side)) })).sort((a, b) => a.b - b.b);

/**
 * Make another wall the front (`setFront`). A designed house must be re-generated so the door, parking and
 * living move to that side (`regenerate`: call `planFromPlot(state, patch.frontB, T.srcFrontChosen)` and reset
 * the road-side picker to auto); an uploaded plan stays where it is and only the front changes.
 */
export function setFront(s: Pick<VastuState, 'generated' | 'plotPts' | 'rot' | 'decl'>, side: Side): { patch: Partial<VastuState>; regenerate: boolean; toast: string } {
  const b = sideFace(s, side);
  if (s.generated && s.plotPts) return { patch: { frontB: norm(s.rot + SIDE_OFF[side]), frontLock: null }, regenerate: true, toast: T.frontRegen(zone16(b), r1(b)) };
  return { patch: { frontLock: side }, regenerate: false, toast: T.frontSet(zone16(b), r1(b)) };
}

const FRONT_WALK: Record<Side, (t: number) => [number, number]> = {
  top: t => [t, 0], right: t => [1, t], bottom: t => [1 - t, 1], left: t => [0, 1 - t],
};

/**
 * Full analysis (`results()` in the original): facing, door pada, room verdicts, front-wall door guide,
 * plot shape, weighted score and the sorted issue list. null until there is a plan, a position and a size.
 * Uses `state.shape`, or derives it from `state.plotPts` when it is missing.
 */
export function computeResults(s: VastuState): Results | null {
  const { Wm, Dm } = planSizeM(s);
  if (!s.img || !s.center || !Wm || !Dm) return null;
  const side = frontSide(s, 'bottom'), d = +s.decl || 0;
  const faceTrue = norm(s.rot + SIDE_OFF[side]), face = norm(faceTrue - d);
  let door: DoorResult | undefined;
  if (s.door) {
    const bt = bearingFrac(s, s.door.fx, s.door.fy), b = norm(bt - d), p = pada(b);
    door = { b, bt, z16: zone16(b), pada: p, reason: T.doorReason(p.code, p.name, p.note) };
  }
  // Brahmasthan = middle ninth of the built house (generated plans have setbacks; uploaded plans use the whole plan).
  const Bx: Rect = s.floorsData?.[s.curFloor || 0]?.B || { x: 0, y: 0, w: 1, h: 1 };
  const rooms: RoomResult[] = s.rooms.map(rm => {
    const b = norm(bearingFrac(s, rm.fx, rm.fy) - d), z = zone16(b), rule = ruleOf(rm.type);
    const v = roomVerdict(rm.type, z, inBrahmasthan(rm, Bx));
    const label = rm.name || rule.label, zi = ZONE_INFO[z], best = rule.best.join(', ');
    const { fx, severe } = v;
    let verdict = '', reason = T.reasonZone(z, zi.mean);
    if (v.centre) { verdict = T.verdictBrahma; reason = T.reasonBrahma; }
    else if (fx === 'good') { verdict = T.verdictIdeal; reason = ROOM_WHY[rm.type] || T.reasonIdealFallback(z, zi.mean, label); }
    else if (fx === 'ok') { verdict = T.verdictOk; reason = T.reasonOk(z, zi.mean, best); }
    else if (fx === 'bad') { verdict = severe ? T.verdictSevere : T.verdictBad; reason = T.reasonBad(label, z, zi.hurt); }
    const spots = rule.best.map(bz => T.spot(bz, planSpot(bz, s.rot, d)));
    return {
      id: rm.id, type: rm.type, name: rm.name, pos: { fx: rm.fx, fy: rm.fy }, label, b, z, fx, verdict, centre: verdict === T.verdictBrahma,
      ideal: best, reason, severe, why: ROOM_WHY[rm.type] || '', tip: ROOM_TIP[rm.type] || ROOM_TIP.other, spots,
    };
  });
  // Main-door guide: walk along the front (road-side) wall and group it into padas.
  const front: FrontSegment[] = [];
  for (let i = 0; i <= 160; i++) {
    const t = i / 160, [fx, fy] = FRONT_WALK[side](t);
    const b = norm(bearingFrac(s, fx, fy) - d), p = pada(b), last = front[front.length - 1];
    if (last && last.code === p.code) { last.t1 = t; last.b1 = b; last.p1 = [fx, fy]; }
    else front.push({ code: p.code, name: p.name, fx: p.fx, note: p.note, t0: t, t1: t, b0: b, b1: b, p0: [fx, fy], p1: [fx, fy] });
  }
  // Score: door + rooms, weighted by how much each placement matters.
  let got = 0, max = 0;
  const add = (w: number, fx: Fx) => { max += w; got += w * (fx === 'good' ? 1 : fx === 'ok' ? 0.6 : 0); };
  if (door) add(15, door.pada.fx);
  for (const rm of rooms) if (rm.fx) add(roomWeight(rm.type) * (rm.severe ? 1.5 : 1), rm.fx);
  // Plot shape: cut / extended corners from the tapped polygon.
  const sh = s.plotPts ? (s.shape || plotShape(s.plotPts, d)) : null;
  if (sh) {
    const severeCut = sh.cuts.some(c => CUT_INFO[c.d][0] && c.pct >= 10), badExt = sh.exts.some(x => EXT_INFO[x.d][0] === 'bad');
    add(14, severeCut || badExt ? 'bad' : sh.cuts.length ? 'ok' : 'good');
  }
  const issues: Issue[] = [];
  if (door && door.pada.fx === 'bad') issues.push({ w: 20, title: T.issueDoorTitle(door.pada.code, door.pada.name), reason: T.issueDoorReason(door.pada.note), fix: T.issueDoorFix, tip: T.issueDoorTip });
  for (const rm of rooms) if (rm.fx === 'bad') issues.push({
    w: roomWeight(rm.type) * (rm.severe ? 1.5 : 1), severe: rm.severe,
    title: rm.centre ? T.issueRoomBrahmaTitle(rm.label) : T.issueRoomTitle(rm.label, rm.z), reason: rm.reason,
    fix: rm.spots.length ? T.issueRoomFix(rm.spots) : '', tip: rm.tip,
  });
  if (sh) {
    for (const c of sh.cuts) issues.push({ w: CUT_INFO[c.d][0] ? 18 : 9, severe: CUT_INFO[c.d][0], title: T.issueCutTitle(c.d, c.pct), reason: CUT_INFO[c.d][1], fix: T.issueCutFix, tip: T.issueCutTip });
    for (const x of sh.exts) if (EXT_INFO[x.d][0] === 'bad') issues.push({ w: 10, title: T.issueExtTitle(x.d), reason: EXT_INFO[x.d][1], fix: T.issueExtFix, tip: '' });
  }
  issues.sort((a, b) => b.w - a.w);
  return {
    side, faceTrue, face, z16: zone16(face), d8: dir8(face), tilt: Math.min(face % 90, 90 - face % 90),
    door, rooms, front, score: max ? Math.round(100 * got / max) : null, issues, shape: sh,
  };
}

/** Score colour band used by the panel / cards / variant tiles. */
export const scoreBand = (score: number): Fx => (score >= 75 ? 'good' : score >= 50 ? 'ok' : 'bad');

/** Plain-text report ("Copy report"). */
export function reportText(s: VastuState): string {
  const r = computeResults(s);
  if (!r || !s.center) return 'Vastu Map: not enough data yet.';
  const L = [`Vastu report`, `Location: ${s.center.lat.toFixed(6)}, ${s.center.lng.toFixed(6)}`, `Plot: ${s.W} × ${s.D} ${s.unit}`,
    `Facing: ${r1(r.face)}° — ${r.z16} (${ZNAME[r.z16]}), ${ZNAME[r.d8]} facing; road on plan's ${r.side} side`,
    `Declination used: ${+s.decl || 0}°  |  Plan rotation: ${r1(s.rot)}°  |  Off-axis: ${r1(r.tilt)}°`];
  if (r.door) L.push(`Main door: ${r1(r.door.b)}° — ${r.door.z16}, pada ${r.door.pada.code} ${r.door.pada.name} (${FXLABEL[r.door.pada.fx]}: ${r.door.pada.note})`);
  if (s.auto) L.push(`Detection: ${s.auto.conf} confidence — ${s.auto.sources.join(' + ')}`);
  if (r.rooms.length) {
    L.push('Rooms:');
    for (const rm of r.rooms) L.push(`- ${rm.name || ruleOf(rm.type).label}: ${r1(rm.b)}° ${rm.z}${rm.verdict ? ' — ' + rm.verdict : ''}${rm.ideal ? ' (ideal: ' + rm.ideal + ')' : ''}`);
  }
  return L.join('\n');
}

/** Clamp a dragged plan point like the original drag handler (2 % outside the plan allowed). */
export const clampPlanPoint = (fx: number, fy: number): PlanPoint =>
  ({ fx: Math.min(1.02, Math.max(-0.02, fx)), fy: Math.min(1.02, Math.max(-0.02, fy)) });
