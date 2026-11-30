// Structural layout (Leadhood only): column grid, beams, isolated footings and bar schedules for an RCC framed
// house, worked out from the 3D house model (lib/house3d.ts) with Indian residential thumb rules (IS 456 practice,
// M20 concrete, Fe500 steel). A first layout and quantity estimate for the builder, not a structural design:
// a structural engineer signs off the real one. Metres unless a name says otherwise (bar sizes / sections in mm).

import { SLAB_M, STOREY_M, type House3D, type Storey3D, type Wall3D } from './house3d';

export interface StructOptions {
  /** Safe bearing capacity of the soil, kN/m². */
  sbcKnM2: number;
  /** Load per floor (dead + live + finishes + walls), kN/m² of floor. */
  loadKnM2: number;
  /** Longest beam span before an intermediate column, m. */
  maxSpanM: number;
}
export const STRUCT_DEFAULTS: StructOptions = { sbcKnM2: 150, loadKnM2: 12, maxSpanM: 4.5 };

/** Columns closer than this are one column, m. */
export const COLUMN_MERGE_M = 0.3;
/** Founding depth below ground, plinth height above it, m. */
export const FOUND_DEPTH_M = 1.5;
export const PLINTH_M = 0.45;
/** PCC bed under footings: thickness and offset each side, m. */
export const PCC_T = 0.1;
const PCC_OFFSET = 0.15;
/** Working space round a footing pit, each side, m. */
const PIT_OFFSET = 0.3;
const FCK = 20, FY = 500;
/** Clear cover: columns 40, beams 25, footings 50 mm. */
const COVER = { column: 40, beam: 25, footing: 50 };
/** Slab steel thumb rule for 125–150 mm two-way slabs (10 Ø + 8 Ø @ 150 both ways, top bars at supports), kg/m². */
export const SLAB_STEEL_KG_M2 = 8.8;
/** Two-way slab span / depth ratio (IS 456: 35 × 0.8 for Fe500). */
const SLAB_L_D = 28;
const SAMPLE_M = 0.25;
const EPS = 1e-6;

export type ColumnKind = 'corner' | 'tee' | 'cross' | 'end' | 'mid';
export interface Bars { n: number; dia: number }
export interface Ties { dia: number; spacing: number }

export interface StructColumn {
  /** Grid name, e.g. "B2". */
  name: string;
  x: number;
  z: number;
  kind: ColumnKind;
  /** Highest storey index the column runs up to. */
  top: number;
  /** Section, mm: b across the wall, d along it. */
  b: number;
  d: number;
  /** d runs along x (plan left–right). */
  alongX: boolean;
  bars: Bars;
  ties: Ties;
  /** Footing top to roof, m. */
  lengthM: number;
  tribM2: number;
  /** Working (unfactored) load at the footing, kN. */
  loadKn: number;
  /** Section made deeper than the storey rule to carry the load. */
  upsized: boolean;
  type: string;
  footing: string;
  /** Storeys where the column stands inside a room, not on a wall. */
  inRoom: number[];
  /** In the Brahmasthan (centre ninth of the ground outline). */
  brahma: boolean;
}

export interface StructBeam {
  /** -1 = plinth beam, k = beam under the roof of storey k. */
  level: number;
  x1: number;
  z1: number;
  x2: number;
  z2: number;
  /** Centre-to-centre span, m. */
  span: number;
  b: number;
  D: number;
  type: string;
}

export interface ColumnType { type: string; b: number; d: number; bars: Bars; ties: Ties; count: number; storeys: number; concreteM3: number; steelKg: number }
export interface BeamType {
  type: string;
  plinth: boolean;
  b: number;
  D: number;
  top: Bars;
  bottom: Bars;
  stirrups: Ties;
  count: number;
  totalM: number;
  maxSpan: number;
  concreteM3: number;
  steelKg: number;
}
export interface FootingType {
  type: string;
  /** Square side, m; depth, mm. */
  L: number;
  D: number;
  mesh: Ties & { n: number };
  count: number;
  /** Highest column load on this type, kN. */
  loadKn: number;
  concreteM3: number;
  pccM3: number;
  excavationM3: number;
  steelKg: number;
}
export type SpanStatus = 'ok' | 'thick' | 'beam';
export interface RoomSpan { storey: number; name: string; short: number; long: number; slabMm: number; status: SpanStatus }

export interface Structure {
  opt: StructOptions;
  grid: { x: { label: string; at: number }[]; z: { label: string; at: number }[] };
  columns: StructColumn[];
  beams: StructBeam[];
  columnTypes: ColumnType[];
  beamTypes: BeamType[];
  footingTypes: FootingType[];
  rooms: RoomSpan[];
  /** Footing pairs (column names) that overlap: make them one combined footing. */
  overlaps: [string, string][];
  totals: {
    columnsM3: number; beamsM3: number; plinthM3: number; footingsM3: number; pccM3: number; excavationM3: number;
    /** All RCC of the frame (columns + beams + plinth + footings), m³; slabs are in the BOQ. */
    frameM3: number;
    steel: { columns: number; beams: number; plinth: number; footings: number; slabs: number; total: number };
  };
}

/** Steel weight, kg per m of a bar of `dia` mm. */
export const barKgM = (dia: number): number => (dia * dia) / 162;
const ceilTo = (v: number, step: number) => Math.ceil(v / step - 1e-9) * step;
const floorTo = (v: number, step: number) => Math.floor(v / step + 1e-9) * step;

/** Column section (mm) by the storeys it carries: 230×300 up to G+1, 230×380 for G+2, then 300×450, 300×600. */
export function columnSize(storeys: number): { b: number; d: number } {
  return storeys <= 2 ? { b: 230, d: 300 } : storeys === 3 ? { b: 230, d: 380 } : storeys === 4 ? { b: 300, d: 450 } : { b: 300, d: 600 };
}
/** Main bars: 0.8 % of the section (IS 456 minimum), even count, at least 4; 12 Ø, 16 Ø past 8 bars. */
export function columnBars(b: number, d: number): Bars {
  const as = 0.008 * b * d;
  const pick = (dia: number) => Math.max(4, ceilTo(as / ((Math.PI * dia * dia) / 4), 2));
  const n12 = pick(12);
  return n12 <= 8 ? { n: n12, dia: 12 } : { n: pick(16), dia: 16 };
}
/** Ties 8 Ø at the least of: column width, 16 × bar Ø, 300 mm (rounded down to 25 mm). */
export const columnTies = (b: number, bars: Bars): Ties => ({ dia: 8, spacing: floorTo(Math.min(b, 16 * bars.dia, 300), 25) });
/** Axial capacity, kN (IS 456 short column: 0.4 fck Ac + 0.67 fy Asc). */
export function columnCapacityKn(b: number, d: number, bars: Bars): number {
  const asc = (bars.n * Math.PI * bars.dia * bars.dia) / 4;
  return (0.4 * FCK * (b * d - asc) + 0.67 * FY * asc) / 1000;
}
/** Beam depth, mm: span / 12 rounded up to 75 mm, at least 300. */
export const beamDepth = (span: number): number => Math.max(300, ceilTo((span * 1000) / 12, 75));
/** Beam bars by span (thumb rule): bottom 2-12 / 3-12 / 3-16, top 2-12 or 2-16 past 4 m. */
export function beamBars(span: number): { top: Bars; bottom: Bars } {
  return {
    bottom: span <= 3 ? { n: 2, dia: 12 } : span <= 4 ? { n: 3, dia: 12 } : { n: 3, dia: 16 },
    top: span <= 4 ? { n: 2, dia: 12 } : { n: 2, dia: 16 },
  };
}
/** Footing: plan side (m) for a working load, size rounded up to 150 mm, at least 1.2 m; +10 % self weight. */
export function footingSide(loadKn: number, sbc: number): number {
  return Math.max(1.2, ceilTo(Math.sqrt((1.1 * loadKn) / sbc), 0.15));
}
/** Footing depth, mm: 0.2 × side rounded up to 75 mm, at least 300. */
export const footingDepth = (L: number): number => Math.max(300, ceilTo(L * 200, 75));
/** Two-way slab depth needed for a short span, mm (span / 28, rounded up to 25 mm, at least 125). */
export const slabDepthFor = (short: number): number => Math.max(125, ceilTo((short * 1000) / SLAB_L_D, 25));

// ---------- geometry ----------

interface Seg { x1: number; z1: number; x2: number; z2: number; L: number; horiz: boolean; w: Wall3D }
function seg(w: Wall3D): Seg {
  const horiz = Math.abs(w.z2 - w.z1) <= Math.abs(w.x2 - w.x1);
  return { x1: w.x1, z1: w.z1, x2: w.x2, z2: w.z2, L: Math.hypot(w.x2 - w.x1, w.z2 - w.z1), horiz, w };
}
/** Distance along the wall from (x1, z1) to the foot of the point, and the point's distance off the wall line. */
function along(s: Seg, x: number, z: number): { t: number; off: number } {
  const L = s.L || 1, ux = (s.x2 - s.x1) / L, uz = (s.z2 - s.z1) / L, dx = x - s.x1, dz = z - s.z1;
  return { t: dx * ux + dz * uz, off: Math.abs(dx * uz - dz * ux) };
}
const onSeg = (s: Seg, x: number, z: number, tol: number) => { const a = along(s, x, z); return a.off <= tol && a.t >= -tol && a.t <= s.L + tol; };
const pointAt = (s: Seg, t: number) => ({ x: s.x1 + ((s.x2 - s.x1) * t) / (s.L || 1), z: s.z1 + ((s.z2 - s.z1) * t) / (s.L || 1) });
const inBox = (b: Storey3D['box'], x: number, z: number, tol = 0.05) => Math.abs(x - b.x) <= b.w / 2 + tol && Math.abs(z - b.z) <= b.d / 2 + tol;

/** Wall arms meeting at a point: (along x, along z). A wall end gives one arm, a point inside a wall two. */
function arms(segs: Seg[], x: number, z: number, tol: number): { hx: number; hz: number } {
  let hx = 0, hz = 0;
  for (const s of segs) {
    if (!onSeg(s, x, z, tol)) continue;
    const a = along(s, x, z), atEnd = a.t <= tol || a.t >= s.L - tol, n = atEnd ? 1 : 2;
    if (s.horiz) hx += n; else hz += n;
  }
  return { hx, hz };
}
function kindOf(hx: number, hz: number): ColumnKind | null {
  const n = hx + hz;
  if (n >= 4 && hx && hz) return 'cross';
  if (n === 3 && hx && hz) return 'tee';
  if (n === 2 && hx && hz) return 'corner';
  if (n === 1) return 'end';
  return null;
}

interface Node { x: number; z: number; kind: ColumnKind; hx: number; hz: number }
const RANK: Record<ColumnKind, number> = { cross: 4, tee: 3, corner: 2, end: 1, mid: 0 };

/** Adds a node unless one lies within COLUMN_MERGE_M; then the merged node keeps the stronger junction kind. */
function addNode(nodes: Node[], n: Node): void {
  const hit = nodes.find(p => Math.hypot(p.x - n.x, p.z - n.z) < COLUMN_MERGE_M);
  if (!hit) { nodes.push(n); return; }
  if (RANK[n.kind] > RANK[hit.kind]) { hit.kind = n.kind; }
  hit.hx = Math.max(hit.hx, n.hx);
  hit.hz = Math.max(hit.hz, n.hz);
}

/** Opening stretches (with a column's half width as margin) a column must not stand in, along the wall. */
function blocked(s: Seg, margin: number): [number, number][] {
  return s.w.openings.map(o => [o.at - o.width / 2 - margin, o.at + o.width / 2 + margin] as [number, number]);
}
/** Moves a position along the wall out of any opening, to the nearer clear edge. */
function clearOfOpenings(t: number, holes: [number, number][], L: number): number {
  const hit = holes.find(([a, b]) => t > a && t < b);
  if (!hit) return t;
  const ok = hit.filter(v => v >= 0 && v <= L && !holes.some(([a, b]) => v > a + EPS && v < b - EPS));
  return ok.length ? ok.reduce((p, v) => (Math.abs(v - t) < Math.abs(p - t) ? v : p)) : t;
}

/** Column nodes on a wall, sorted by distance along it. */
function nodesOn(s: Seg, nodes: Node[], tol: number): { t: number; n: Node }[] {
  return nodes.filter(n => onSeg(s, n.x, n.z, tol)).map(n => ({ t: Math.min(s.L, Math.max(0, along(s, n.x, n.z).t)), n })).sort((p, q) => p.t - q.t);
}

const letters = (i: number): string => (i < 26 ? String.fromCharCode(65 + i) : letters(Math.floor(i / 26) - 1) + String.fromCharCode(65 + (i % 26)));
/** Groups sorted coordinates into grid lines (a new line once the gap passes COLUMN_MERGE_M). */
function gridLines(vals: number[]): number[][] {
  const sorted = [...vals].sort((a, b) => a - b), out: number[][] = [];
  for (const v of sorted) {
    const last = out[out.length - 1];
    if (last && v - last[last.length - 1] < COLUMN_MERGE_M) last.push(v); else out.push([v]);
  }
  return out;
}

/** RCC frame for the house: columns, beams, footings, schedules and quantities. */
export function structure(m: House3D, options: Partial<StructOptions> = {}): Structure {
  const opt: StructOptions = { ...STRUCT_DEFAULTS, ...definedOnly(options) };
  const storeySegs = m.storeys.map(st => st.walls.map(seg).filter(s => s.L > EPS));
  const tol = 0.05;

  // 1. Junction columns: wall ends, corners, T-junctions and crossings on every storey.
  const nodes: Node[] = [];
  storeySegs.forEach(segs => {
    const pts: { x: number; z: number }[] = [];
    for (const s of segs) pts.push({ x: s.x1, z: s.z1 }, { x: s.x2, z: s.z2 });
    for (const a of segs) for (const b of segs) {
      if (a === b || a.horiz === b.horiz || !a.horiz) continue;
      // a runs along x, b along z: they cross at (b.x, a.z).
      const x = b.x1, z = a.z1;
      if (onSeg(a, x, z, tol) && onSeg(b, x, z, tol)) pts.push({ x, z });
    }
    for (const p of pts) {
      const { hx, hz } = arms(segs, p.x, p.z, tol), kind = kindOf(hx, hz);
      if (kind) addNode(nodes, { x: p.x, z: p.z, kind, hx, hz });
    }
  });

  // 2. Intermediate columns so no span passes maxSpan, kept out of door / window openings.
  const margin = 0.15;
  storeySegs.forEach(segs => {
    for (const s of segs) {
      const on = nodesOn(s, nodes, 0.2), holes = blocked(s, margin);
      const ts = [0, ...on.map(o => o.t), s.L].sort((a, b) => a - b);
      for (let i = 1; i < ts.length; i++) {
        const gap = ts[i] - ts[i - 1];
        if (gap <= opt.maxSpanM + EPS) continue;
        const k = Math.ceil(gap / opt.maxSpanM - EPS);
        for (let j = 1; j < k; j++) {
          const t = clearOfOpenings(ts[i - 1] + (gap * j) / k, holes, s.L), p = pointAt(s, t);
          addNode(nodes, { x: p.x, z: p.z, kind: 'mid', hx: s.horiz ? 2 : 0, hz: s.horiz ? 0 : 2 });
        }
      }
    }
  });

  // 3. Each column runs up to the highest storey whose outline holds it.
  const g0 = m.storeys[0]?.box;
  const tops = nodes.map(n => m.storeys.reduce((top, st, i) => (inBox(st.box, n.x, n.z) ? i : top), 0));

  // 4. Tributary load: floor area sampled on a grid, each sample to its nearest column that reaches that storey.
  const trib = nodes.map(() => 0), load = nodes.map(() => 0);
  m.storeys.forEach((st, si) => {
    const b = st.box, nx = Math.max(1, Math.round(b.w / SAMPLE_M)), nz = Math.max(1, Math.round(b.d / SAMPLE_M)), dA = (b.w / nx) * (b.d / nz);
    for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
      const x = b.x - b.w / 2 + (i + 0.5) * (b.w / nx), z = b.z - b.d / 2 + (j + 0.5) * (b.d / nz);
      let best = -1, bd = Infinity;
      nodes.forEach((n, k) => {
        if (tops[k] < si) return;
        const d = (n.x - x) ** 2 + (n.z - z) ** 2;
        if (d < bd) { bd = d; best = k; }
      });
      if (best < 0) continue;
      if (si === 0) trib[best] += dA;
      load[best] += dA * opt.loadKnM2;
    }
  });

  // 5. Column sections: by storeys, made deeper (75 mm steps) until 1.5 × load fits.
  const xLines = gridLines(nodes.map(n => n.x)), zLines = gridLines(nodes.map(n => n.z));
  const lineOf = (lines: number[][], v: number) => lines.findIndex(l => l.some(u => Math.abs(u - v) < EPS));
  const usedNames = new Set<string>();
  const cols: StructColumn[] = nodes.map((n, k) => {
    let { b, d } = columnSize(tops[k] + 1), bars = columnBars(b, d), upsized = false;
    while (columnCapacityKn(b, d, bars) < 1.5 * load[k] && d < 900) {
      d += 75;
      if (d > 450 && b < 300) b = 300;
      bars = columnBars(b, d);
      upsized = true;
    }
    let name = `${letters(lineOf(xLines, n.x))}${lineOf(zLines, n.z) + 1}`;
    while (usedNames.has(name)) name += "'";
    usedNames.add(name);
    const inRoom: number[] = [];
    for (let si = 0; si <= tops[k]; si++) if (!storeySegs[si].some(s => onSeg(s, n.x, n.z, 0.2))) inRoom.push(si);
    const brahma = !!g0 && Math.abs(n.x - g0.x) < g0.w / 6 && Math.abs(n.z - g0.z) < g0.d / 6;
    return {
      name, x: n.x, z: n.z, kind: n.kind, top: tops[k], b, d, alongX: n.hx >= n.hz, bars, ties: columnTies(b, bars),
      lengthM: 0, tribM2: trib[k], loadKn: load[k], upsized, type: '', footing: '', inRoom, brahma,
    };
  });

  // 6. Footings (sized first: the column starts on the footing top).
  const fKey = (L: number, D: number) => `${L.toFixed(2)}|${D}`;
  const fSize = cols.map(c => { const L = footingSide(c.loadKn, opt.sbcKnM2); return { L, D: footingDepth(L) }; });
  cols.forEach((c, k) => { c.lengthM = FOUND_DEPTH_M - fSize[k].D / 1000 + PLINTH_M + (c.top + 1) * STOREY_M; });
  const fGroups = new Map<string, number[]>();
  fSize.forEach((f, k) => { const key = fKey(f.L, f.D); fGroups.set(key, [...(fGroups.get(key) ?? []), k]); });
  const footingTypes: FootingType[] = [...fGroups.entries()]
    .sort((p, q) => fSize[p[1][0]].L - fSize[q[1][0]].L)
    .map(([, ks], i) => {
      const { L, D } = fSize[ks[0]], type = `F${i + 1}`;
      const mesh = { dia: L <= 1.5 ? 10 : 12, spacing: 150, n: 0 };
      mesh.n = Math.floor((L - (2 * COVER.footing) / 1000) / (mesh.spacing / 1000)) + 1;
      const barL = L - (2 * COVER.footing) / 1000 + 2 * 0.15;
      ks.forEach(k => { cols[k].footing = type; });
      const count = ks.length;
      return {
        type, L, D, mesh, count, loadKn: Math.max(...ks.map(k => cols[k].loadKn)),
        concreteM3: count * L * L * (D / 1000),
        pccM3: count * (L + 2 * PCC_OFFSET) ** 2 * PCC_T,
        excavationM3: count * (L + 2 * PIT_OFFSET) ** 2 * (FOUND_DEPTH_M + PCC_T),
        steelKg: count * 2 * mesh.n * barL * barKgM(mesh.dia),
      };
    });
  const overlaps: [string, string][] = [];
  cols.forEach((a, i) => cols.forEach((b, j) => {
    if (j <= i) return;
    const half = (fSize[i].L + fSize[j].L) / 2;
    if (Math.abs(a.x - b.x) < half && Math.abs(a.z - b.z) < half) overlaps.push([a.name, b.name]);
  }));

  // 7. Column types and their steel: main bars with a lap (50 Ø) at every floor and a 300 mm bend in the footing, ties.
  const colSteel = (c: StructColumn) => {
    const main = c.bars.n * (c.lengthM + 0.3 + (c.top + 1) * 0.05 * c.bars.dia) * barKgM(c.bars.dia);
    const tieL = (2 * (c.b - 2 * COVER.column + c.d - 2 * COVER.column) + 24 * c.ties.dia) / 1000;
    const ties = (Math.ceil(c.lengthM / (c.ties.spacing / 1000)) + 1) * tieL * barKgM(c.ties.dia);
    return main + ties;
  };
  const cGroups = new Map<string, StructColumn[]>();
  for (const c of cols) { const key = `${c.b}|${c.d}|${c.bars.n}|${c.bars.dia}`; cGroups.set(key, [...(cGroups.get(key) ?? []), c]); }
  const columnTypes: ColumnType[] = [...cGroups.values()]
    .sort((p, q) => p[0].b * p[0].d - q[0].b * q[0].d || p[0].bars.n - q[0].bars.n)
    .map((cs, i) => {
      const type = `C${i + 1}`, c0 = cs[0];
      cs.forEach(c => { c.type = type; });
      return {
        type, b: c0.b, d: c0.d, bars: c0.bars, ties: c0.ties, count: cs.length, storeys: Math.max(...cs.map(c => c.top + 1)),
        concreteM3: cs.reduce((s, c) => s + (c.b / 1000) * (c.d / 1000) * c.lengthM, 0),
        steelKg: cs.reduce((s, c) => s + colSteel(c), 0),
      };
    });

  // 8. Beams between columns along every wall: plinth beams on the ground walls, a floor beam under each roof.
  const beams: StructBeam[] = [];
  const colNodes: Node[] = cols.map(c => ({ x: c.x, z: c.z, kind: c.kind, hx: 0, hz: 0 }));
  const addBeams = (segs: Seg[], level: number) => {
    for (const s of segs) {
      const on = nodesOn(s, colNodes, 0.2);
      for (let i = 1; i < on.length; i++) {
        const a = on[i - 1], b = on[i], span = b.t - a.t;
        if (span < COLUMN_MERGE_M) continue;
        beams.push({ level, x1: a.n.x, z1: a.n.z, x2: b.n.x, z2: b.n.z, span, b: 230, D: level < 0 ? Math.max(300, beamDepth(span) - 75) : beamDepth(span), type: '' });
      }
    }
  };
  if (storeySegs[0]) addBeams(storeySegs[0], -1);
  storeySegs.forEach((segs, si) => addBeams(segs, si));
  const beamSteel = (bm: StructBeam) => {
    const { top, bottom } = beamBars(bm.span), clear = Math.max(0, bm.span - 0.3);
    const lng = (bars: Bars) => bars.n * (bm.span + 2 * 0.04 * bars.dia) * barKgM(bars.dia);
    const end = clear / 4, mid = clear - 2 * end;
    const n = 2 * Math.ceil(end / 0.1) + Math.ceil(mid / 0.15) + 1;
    const stL = (2 * (bm.b - 2 * COVER.beam + bm.D - 2 * COVER.beam) + 24 * 8) / 1000;
    return lng(top) + lng(bottom) + n * stL * barKgM(8);
  };
  const beamM3 = (bm: StructBeam) => (bm.b / 1000) * (bm.D / 1000 - (bm.level < 0 ? 0 : SLAB_M)) * Math.max(0, bm.span - 0.3);
  const bGroups = new Map<string, StructBeam[]>();
  for (const bm of beams) {
    const bb = beamBars(bm.span), key = `${bm.level < 0 ? 'P' : 'B'}|${bm.D}|${bb.top.n}-${bb.top.dia}|${bb.bottom.n}-${bb.bottom.dia}`;
    bGroups.set(key, [...(bGroups.get(key) ?? []), bm]);
  }
  let pi = 0, bi = 0;
  const beamTypes: BeamType[] = [...bGroups.values()]
    .sort((p, q) => (p[0].level < 0 ? 0 : 1) - (q[0].level < 0 ? 0 : 1) || p[0].D - q[0].D || beamBars(p[0].span).bottom.dia - beamBars(q[0].span).bottom.dia || beamBars(p[0].span).bottom.n - beamBars(q[0].span).bottom.n)
    .map(bs => {
      const plinth = bs[0].level < 0, type = plinth ? `PB${++pi}` : `B${++bi}`, maxSpan = Math.max(...bs.map(x => x.span));
      bs.forEach(x => { x.type = type; });
      const { top, bottom } = beamBars(maxSpan);
      return {
        type, plinth, b: bs[0].b, D: bs[0].D, top, bottom, stirrups: { dia: 8, spacing: 150 }, count: bs.length,
        totalM: bs.reduce((s, x) => s + x.span, 0), maxSpan,
        concreteM3: bs.reduce((s, x) => s + beamM3(x), 0), steelKg: bs.reduce((s, x) => s + beamSteel(x), 0),
      };
    });

  // 9. Room spans: short side against the slab depth the BOQ uses, and against the beam span limit.
  const rooms: RoomSpan[] = [];
  m.storeys.forEach((st, si) => {
    for (const sl of st.slabs) {
      if (sl.outside) continue;
      const short = Math.min(sl.w, sl.d), long = Math.max(sl.w, sl.d), slabMm = slabDepthFor(short);
      const status: SpanStatus = short > opt.maxSpanM + EPS ? 'beam' : slabMm > SLAB_M * 1000 + EPS ? 'thick' : 'ok';
      rooms.push({ storey: si, name: sl.name, short, long, slabMm, status });
    }
  });

  const sum = <T,>(xs: T[], f: (x: T) => number) => xs.reduce((s, x) => s + f(x), 0);
  const floorB = beamTypes.filter(b => !b.plinth), plinthB = beamTypes.filter(b => b.plinth);
  const steel = {
    columns: sum(columnTypes, c => c.steelKg), beams: sum(floorB, b => b.steelKg), plinth: sum(plinthB, b => b.steelKg),
    footings: sum(footingTypes, f => f.steelKg), slabs: sum(m.storeys, st => st.box.w * st.box.d) * SLAB_STEEL_KG_M2, total: 0,
  };
  steel.total = steel.columns + steel.beams + steel.plinth + steel.footings + steel.slabs;
  const columnsM3 = sum(columnTypes, c => c.concreteM3), beamsM3 = sum(floorB, b => b.concreteM3), plinthM3 = sum(plinthB, b => b.concreteM3);
  const footingsM3 = sum(footingTypes, f => f.concreteM3);
  return {
    opt,
    grid: { x: xLines.map((l, i) => ({ label: letters(i), at: sum(l, v => v) / l.length })), z: zLines.map((l, i) => ({ label: String(i + 1), at: sum(l, v => v) / l.length })) },
    columns: cols, beams, columnTypes, beamTypes, footingTypes, rooms, overlaps,
    totals: {
      columnsM3, beamsM3, plinthM3, footingsM3, pccM3: sum(footingTypes, f => f.pccM3), excavationM3: sum(footingTypes, f => f.excavationM3),
      frameM3: columnsM3 + beamsM3 + plinthM3 + footingsM3, steel,
    },
  };
}

/** Options without undefined / non-finite values, so a partial saved setting never wipes a default. */
function definedOnly(o: Partial<StructOptions>): Partial<StructOptions> {
  const out: Partial<StructOptions> = {};
  for (const k of Object.keys(o) as (keyof StructOptions)[]) { const v = o[k]; if (typeof v === 'number' && Number.isFinite(v) && v > 0) out[k] = v; }
  return out;
}
