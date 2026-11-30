// Minimal ASCII DXF (R12 / AC1009) writer and the floor plan of a 3D house as DXF (Leadhood only), so a builder can
// open the plan in AutoCAD. Units are feet; x = plan right, y = plan up (the plot's bottom-left corner is 0,0).

import { fmtFtIn, FT } from './geo';
import type { House3D, Wall3D } from './house3d';

export interface DxfLayer {
  name: string;
  /** AutoCAD colour index (1 red, 2 yellow, 3 green, 4 cyan, 5 blue, 6 magenta, 7 white/black). */
  color: number;
}

export type DxfEntity =
  | { type: 'LINE'; layer: string; x1: number; y1: number; x2: number; y2: number }
  | { type: 'TEXT'; layer: string; x: number; y: number; h: number; text: string; center?: boolean; rot?: number };

const num = (v: number) => {
  const r = Math.round(v * 10000) / 10000;
  return Object.is(r, -0) ? '0' : String(r);
};

/** Text for a DXF TEXT entity: one line, non-ASCII as AutoCAD \U+XXXX escapes. */
export function dxfText(s: string): string {
  let out = '';
  for (const ch of s.replace(/[\r\n\t]+/g, ' ')) {
    const c = ch.codePointAt(0)!;
    out += c >= 32 && c < 127 ? ch : c <= 0xffff ? `\\U+${c.toString(16).toUpperCase().padStart(4, '0')}` : '?';
  }
  return out;
}

/** A whole DXF document (header, line type + layer tables, entities). */
export function dxfDocument(layers: DxfLayer[], entities: DxfEntity[]): string {
  const o: (string | number)[] = [];
  const g = (code: number, v: string | number) => o.push(code, typeof v === 'number' ? num(v) : v);
  const xs = entities.flatMap(e => (e.type === 'LINE' ? [e.x1, e.x2] : [e.x]));
  const ys = entities.flatMap(e => (e.type === 'LINE' ? [e.y1, e.y2] : [e.y]));
  g(0, 'SECTION'); g(2, 'HEADER');
  g(9, '$ACADVER'); g(1, 'AC1009');
  // 2 = feet (read by newer AutoCAD versions; R12 itself has no unit setting).
  g(9, '$INSUNITS'); g(70, 2);
  g(9, '$EXTMIN'); g(10, xs.length ? Math.min(...xs) : 0); g(20, ys.length ? Math.min(...ys) : 0); g(30, 0);
  g(9, '$EXTMAX'); g(10, xs.length ? Math.max(...xs) : 0); g(20, ys.length ? Math.max(...ys) : 0); g(30, 0);
  g(0, 'ENDSEC');
  g(0, 'SECTION'); g(2, 'TABLES');
  g(0, 'TABLE'); g(2, 'LTYPE'); g(70, 1);
  g(0, 'LTYPE'); g(2, 'CONTINUOUS'); g(70, 0); g(3, 'Solid line'); g(72, 65); g(73, 0); g(40, 0);
  g(0, 'ENDTAB');
  g(0, 'TABLE'); g(2, 'LAYER'); g(70, layers.length);
  for (const l of layers) { g(0, 'LAYER'); g(2, l.name); g(70, 0); g(62, l.color); g(6, 'CONTINUOUS'); }
  g(0, 'ENDTAB');
  g(0, 'ENDSEC');
  g(0, 'SECTION'); g(2, 'ENTITIES');
  for (const e of entities) {
    if (e.type === 'LINE') {
      g(0, 'LINE'); g(8, e.layer); g(10, e.x1); g(20, e.y1); g(30, 0); g(11, e.x2); g(21, e.y2); g(31, 0);
    } else {
      g(0, 'TEXT'); g(8, e.layer); g(10, e.x); g(20, e.y); g(30, 0); g(40, e.h); g(1, dxfText(e.text));
      if (e.rot) g(50, e.rot);
      // Centred: horizontal justification 1 needs the alignment point (11/21).
      if (e.center) { g(72, 1); g(11, e.x); g(21, e.y); g(31, 0); }
    }
  }
  g(0, 'ENDSEC');
  g(0, 'EOF');
  const lines: string[] = [];
  for (let i = 0; i < o.length; i += 2) lines.push(String(o[i]).padStart(3, ' '), String(o[i + 1]));
  return lines.join('\n') + '\n';
}

export const FLOOR_LAYERS: DxfLayer[] = [
  { name: 'WALLS', color: 7 }, { name: 'OPENINGS', color: 4 }, { name: 'TEXT', color: 3 }, { name: 'DIMENSIONS', color: 1 }, { name: 'PLOT', color: 8 },
];

/** Solid stretches of a wall between its openings: [from, to] metres along the wall. */
export function wallRuns(w: Wall3D): [number, number][] {
  const L = Math.hypot(w.x2 - w.x1, w.z2 - w.z1), out: [number, number][] = [];
  let pos = 0;
  for (const o of [...w.openings].sort((a, b) => a.at - b.at)) {
    const a = Math.max(0, o.at - o.width / 2), b = Math.min(L, o.at + o.width / 2);
    if (a > pos) out.push([pos, a]);
    pos = Math.max(pos, b);
  }
  if (pos < L) out.push([pos, L]);
  return out.filter(([a, b]) => b - a > 1e-3);
}

/**
 * One storey of the house as DXF: both faces of every wall (broken at doors and windows, jambs closed) on WALLS,
 * a glass line across each window and a threshold across each door on OPENINGS, the plot outline on PLOT, room
 * names and sizes on TEXT, and overall dimensions on DIMENSIONS. Feet; the plot's bottom-left corner is 0,0.
 */
export function floorDxf(m: House3D, storey: number, labels: { plot: string; title?: string } = { plot: 'PLOT' }): string {
  const st = m.storeys[storey];
  const Wf = m.W / FT, Df = m.D / FT;
  const P = (x: number, z: number) => ({ x: (x + m.W / 2) / FT, y: Df - (z + m.D / 2) / FT });
  const E: DxfEntity[] = [];
  const line = (layer: string, a: { x: number; y: number }, b: { x: number; y: number }) => E.push({ type: 'LINE', layer, x1: a.x, y1: a.y, x2: b.x, y2: b.y });
  // Plot outline.
  const c = [{ x: 0, y: 0 }, { x: Wf, y: 0 }, { x: Wf, y: Df }, { x: 0, y: Df }];
  c.forEach((p, i) => line('PLOT', p, c[(i + 1) % 4]));
  if (!st) return dxfDocument(FLOOR_LAYERS, E);
  for (const w of st.walls) {
    const L = Math.hypot(w.x2 - w.x1, w.z2 - w.z1);
    if (L < 1e-6) continue;
    const ux = (w.x2 - w.x1) / L, uz = (w.z2 - w.z1) / L, nx = -uz * w.thick / 2, nz = ux * w.thick / 2;
    const at = (s: number, side: 1 | -1) => P(w.x1 + ux * s + side * nx, w.z1 + uz * s + side * nz);
    for (const [a, b] of wallRuns(w)) {
      line('WALLS', at(a, 1), at(b, 1));
      line('WALLS', at(a, -1), at(b, -1));
    }
    for (const o of w.openings) {
      const a = Math.max(0, o.at - o.width / 2), b = Math.min(L, o.at + o.width / 2);
      line('WALLS', at(a, 1), at(a, -1));
      line('WALLS', at(b, 1), at(b, -1));
      const mid = (s: number) => P(w.x1 + ux * s, w.z1 + uz * s);
      if (o.kind === 'window') line('OPENINGS', mid(a), mid(b));
      else line('OPENINGS', at(a, 1), at(b, 1));
    }
  }
  for (const sl of st.slabs) {
    const p = P(sl.x, sl.z), wf = sl.w / FT, df = sl.d / FT;
    const h = Math.max(0.35, Math.min(0.9, Math.min(wf, df) / 8));
    E.push({ type: 'TEXT', layer: 'TEXT', x: p.x, y: p.y + h * 0.2, h, text: sl.name.toUpperCase(), center: true });
    E.push({ type: 'TEXT', layer: 'TEXT', x: p.x, y: p.y - h * 1.3, h: h * 0.75, text: `${fmtFtIn(wf)} x ${fmtFtIn(df)}`, center: true });
  }
  // Overall dimensions of the built area: width above it, depth to its left.
  const b = st.box, tl = P(b.x - b.w / 2, b.z - b.d / 2), br = P(b.x + b.w / 2, b.z + b.d / 2);
  const off = 3, tick = 0.5, yT = tl.y + off, xL = tl.x - off;
  line('DIMENSIONS', { x: tl.x, y: yT }, { x: br.x, y: yT });
  for (const x of [tl.x, br.x]) { line('DIMENSIONS', { x, y: yT - tick }, { x, y: yT + tick }); line('DIMENSIONS', { x, y: tl.y }, { x, y: yT - tick }); }
  E.push({ type: 'TEXT', layer: 'DIMENSIONS', x: (tl.x + br.x) / 2, y: yT + 0.4, h: 0.8, text: fmtFtIn(b.w / FT), center: true });
  line('DIMENSIONS', { x: xL, y: br.y }, { x: xL, y: tl.y });
  for (const y of [br.y, tl.y]) { line('DIMENSIONS', { x: xL - tick, y }, { x: xL + tick, y }); line('DIMENSIONS', { x: tl.x, y }, { x: xL + tick, y }); }
  E.push({ type: 'TEXT', layer: 'DIMENSIONS', x: xL - 0.4, y: (tl.y + br.y) / 2, h: 0.8, text: fmtFtIn(b.d / FT), center: true, rot: 90 });
  // Plot size and title under the plot.
  E.push({ type: 'TEXT', layer: 'TEXT', x: Wf / 2, y: -2.5, h: 1, text: `${labels.plot} ${fmtFtIn(Wf)} x ${fmtFtIn(Df)}`, center: true });
  if (labels.title) E.push({ type: 'TEXT', layer: 'TEXT', x: Wf / 2, y: -4.5, h: 1.2, text: labels.title, center: true });
  return dxfDocument(FLOOR_LAYERS, E);
}

/** A project name as a file-name stem that is safe on every OS ('plan' when nothing is left). */
export function fileStem(name: string): string {
  return name.trim().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'plan';
}

/** File name for a storey's DXF: `<project>-floor-<n>.dxf` (n from 0 = ground). */
export function dxfFileName(project: string, storey: number): string {
  return `${fileStem(project)}-floor-${storey}.dxf`;
}
