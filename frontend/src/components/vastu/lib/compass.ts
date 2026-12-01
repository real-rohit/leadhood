// Vastu compass as an SVG string (16 zones · 32 padas · degree scale), the plain spoke rings, and the
// hover lookup that tells which ring / zone / pada is under a point.
/* eslint-disable no-restricted-syntax -- SVG colours of the exported vastu compass (same output as the standalone app), not Leadhood UI */

import { D2R, R2D, adiff, norm, r1 } from './geo';
import { DIR8_INFO, D8, FXLABEL, PADAS, PADA_RING, ROOMS, Z16, ZATTR, ZNAME, pada, zone16 } from './vastu';
import type { Dir8, Fx, PadaSide, Zone16 } from './types';

/** Compass rings / marks that can be hidden one by one (inside → outside). */
export const COMPASS_LAYERS = ['padas', 'codes', 'zones', 'dirs', 'degrees', 'lines', 'marks'] as const;
export type CompassLayer = (typeof COMPASS_LAYERS)[number];

export interface CompassOptions {
  /** Layers not to draw (the rings keep their place, so the others do not move). */
  hide?: readonly CompassLayer[];
  /** Facing bearing (compass) → orange zone highlight + pointer. */
  face?: number | null;
  /** Main door bearing (compass) → blue pada outline + pointer. */
  door?: number | null;
  /** Magnetic declination; the whole compass is turned by it. */
  decl?: number;
  /** Opaque background, no spokes into the middle (for the downloadable compass). */
  solid?: boolean;
}

/** Ring widths (compass units at COMPASS_REF), inside → outside. A hidden ring takes no room: the rings outside it move in. */
const RING_W = { padas: 62, codes: 18, zones: 32, dirs: 24, degrees: 30 } as const;
type Ring = keyof typeof RING_W;

/** Where each shown ring sits, as [from, to] offsets from the inner radius, plus the total width. */
export function compassLayout(hide: readonly CompassLayer[] = []): { rings: Partial<Record<Ring, [number, number]>>; span: number } {
  const rings: Partial<Record<Ring, [number, number]>> = {};
  let at = 0;
  for (const ring of Object.keys(RING_W) as Ring[]) {
    if (hide.includes(ring)) continue;
    rings[ring] = [at, at + RING_W[ring]];
    at += RING_W[ring];
  }
  return { rings, span: at };
}

/** Ring radii for inner radius r0 (rings sit outside the plan so the plan stays visible); null = ring hidden. */
export const compassRings = (r0: number, hide: readonly CompassLayer[] = []) => {
  const { rings, span } = compassLayout(hide);
  const at = (k: Ring): [number, number] | null => (rings[k] ? [r0 + rings[k]![0], r0 + rings[k]![1]] : null);
  /** First start / last end of a group of neighbouring rings that are shown. */
  const band = (...ks: Ring[]): [number, number] | null => {
    const got = ks.map(at).filter((x): x is [number, number] => !!x);
    return got.length ? [got[0][0], got[got.length - 1][1]] : null;
  };
  return { padas: at('padas'), codes: at('codes'), zones: at('zones'), dirs: at('dirs'), degrees: at('degrees'), pada: band('padas', 'codes'), zone: band('zones', 'dirs'), outer: r0 + span };
};

/** The compass is drawn once at this inner radius and scaled with the plan, so rings and text zoom with the map. */
export const COMPASS_REF = 150;
/** Width of the compass rings in units of the inner radius' reference (`r0 + 166` at r0 = COMPASS_REF, all shown). */
export const compassSpan = (hide: readonly CompassLayer[] = []) => compassLayout(hide).span;

/** Inner radius used around a plan of w × h screen px (the plan's half-diagonal + 4 %). */
export const compassInnerRadius = (w: number, h: number): number => Math.max(Math.hypot(w, h) / 2 * 1.04, 4);

/**
 * The map overlay: the compass at COMPASS_REF wrapped in `translate(cx cy) scale(k)` with k = r0 / COMPASS_REF,
 * plus the geometry `compassHit` needs. w × h = plan size in screen px.
 */
export function compassOverlay(cx: number, cy: number, w: number, h: number, opts: CompassOptions = {}): { svg: string; geom: CompassGeom } {
  const r0 = compassInnerRadius(w, h), k = r0 / COMPASS_REF;
  return {
    svg: `<g transform="translate(${cx.toFixed(1)} ${cy.toFixed(1)}) scale(${k.toFixed(4)})">${compassSvg(0, 0, COMPASS_REF, opts)}</g>`,
    geom: { cx, cy, r0, k },
  };
}

/**
 * Map zoom that makes the whole house + compass fill the view (`fitHouse`): quarter-step zoom between 16 and 23.
 * `zoom` = current map zoom, `view` = map size in px, `pxPerM` = screen px per metre at the current zoom,
 * `Wm`/`Dm` = plan size in metres.
 */
export function fitZoom(zoom: number, view: { x: number; y: number }, pxPerM: number, Wm: number, Dm: number, chakra: string, hide: readonly CompassLayer[] = []): number {
  const outer = Math.hypot(Wm, Dm) * pxPerM * 1.04 * (chakra === 'compass' ? 1 + Math.max(compassSpan(hide), 20) / COMPASS_REF : 1.2);
  return Math.min(23, Math.max(16, Math.round((zoom + Math.log2(0.86 * Math.min(view.x, view.y) / outer)) * 4) / 4));
}

/**
 * Full vastu compass centred on (cx, cy) with inner radius r0. All bearings are compass bearings;
 * the whole compass is turned by the declination. Returns a `<g class="compass">` SVG fragment.
 */
export function compassSvg(cx: number, cy: number, r0: number, opts: CompassOptions = {}): string {
  const d = +(opts.decl || 0) || 0, f = (v: number) => v.toFixed(1);
  const on = (l: CompassLayer) => !opts.hide?.includes(l);
  const R = compassRings(r0, opts.hide), Rmax = R.outer;
  const P = (b: number, r: number): [number, number] => [cx + r * Math.sin((b + d) * D2R), cy - r * Math.cos((b + d) * D2R)];
  const sector = (r1_: number, r2: number, b1: number, b2: number, fill: string, extra = '') => {
    const [x1, y1] = P(b1, r2), [x2, y2] = P(b2, r2), [x3, y3] = P(b2, r1_), [x4, y4] = P(b1, r1_);
    return `<path d="M${f(x1)} ${f(y1)}A${f(r2)} ${f(r2)} 0 0 1 ${f(x2)} ${f(y2)}L${f(x3)} ${f(y3)}A${f(r1_)} ${f(r1_)} 0 0 0 ${f(x4)} ${f(y4)}Z" fill="${fill}" ${extra}/>`;
  };
  // Tangential text (upright where possible) or radial text along the spoke.
  const txt = (b: number, r: number, str: string | number, size: number, weight = 600, radial = false, color = '#111') => {
    const [x, y] = P(b, r), a = norm(b + d);
    const rot = radial ? (a < 180 ? a - 90 : a + 90) : (a > 90 && a < 270 ? a + 180 : a);
    return `<text transform="translate(${f(x)} ${f(y)}) rotate(${f(rot)})" font-size="${size}" font-weight="${weight}" fill="${color}" text-anchor="middle" dominant-baseline="central" font-family="Arial, Helvetica, sans-serif">${str}</text>`;
  };
  let s = `<g class="compass">`;
  s += `<path d="M${f(cx - Rmax)} ${f(cy)}a${Rmax} ${Rmax} 0 1 0 ${2 * Rmax} 0a${Rmax} ${Rmax} 0 1 0 ${-2 * Rmax} 0ZM${f(cx - r0)} ${f(cy)}a${r0} ${r0} 0 1 0 ${2 * r0} 0a${r0} ${r0} 0 1 0 ${-2 * r0} 0Z" fill="rgba(255,255,255,${opts.solid ? 1 : 0.9})" fill-rule="evenodd"/>`;
  // Pada cells tinted by effect.
  for (let k = 0; R.pada && k < 32; k++) {
    const fx = PADAS['NESW'[k >> 3] as PadaSide][k % 8][2];
    if (fx !== 'ok') s += sector(R.pada[0], R.pada[1], 315 + k * 11.25, 315 + (k + 1) * 11.25, fx === 'good' ? 'rgba(34,197,94,.17)' : 'rgba(239,68,68,.09)');
  }
  // Highlight the facing zone and the door's pada.
  if (opts.face != null && on('marks') && R.zone) { const z = Math.floor(norm(opts.face + 11.25) / 22.5); s += sector(R.zone[0], R.zone[1], z * 22.5 - 11.25, z * 22.5 + 11.25, 'rgba(249,115,22,.28)'); }
  if (opts.door != null && on('marks') && R.pada) { const k = Math.floor(norm(opts.door - 315) / 11.25); s += sector(R.pada[0], R.pada[1], 315 + k * 11.25, 315 + (k + 1) * 11.25, 'none', 'stroke="#2563eb" stroke-width="3"'); }
  // Circles, spokes, ticks — one path each.
  let lines = '';
  for (let k = 0; R.pada && k < 32; k++) { const b = 315 + k * 11.25, [a1, b1] = P(b, R.pada[0]), [a2, b2] = P(b, R.pada[1]); lines += `M${f(a1)} ${f(b1)}L${f(a2)} ${f(b2)}`; }
  for (let i = 0; R.zone && i < 16; i++) { const b = 11.25 + i * 22.5, [a1, b1] = P(b, R.zone[0]), [a2, b2] = P(b, R.zone[1]); lines += `M${f(a1)} ${f(b1)}L${f(a2)} ${f(b2)}`; }
  let ticks = '';
  for (let t = 0; R.degrees && t < 360; t++) { const L = t % 10 === 0 ? 11 : t % 5 === 0 ? 7 : 4, [a1, b1] = P(t, R.degrees[1]), [a2, b2] = P(t, R.degrees[1] - L); ticks += `M${f(a1)} ${f(b1)}L${f(a2)} ${f(b2)}`; }
  let spokes = '';
  if (!opts.solid && on('lines')) for (let i = 0; i < 16; i++) { const b = 11.25 + i * 22.5, [a2, b2] = P(b, r0); spokes += `M${f(cx)} ${f(cy)}L${f(a2)} ${f(b2)}`; }
  s += `<path d="${spokes}" stroke="#fff" stroke-width="1" opacity=".8" fill="none"/>`;
  s += `<path d="${lines}" stroke="#222" stroke-width="1" fill="none"/><path d="${ticks}" stroke="#222" stroke-width="1" fill="none"/>`;
  // Ring borders: the inner circle, where each shown ring starts, and the outer edge.
  const borders = [r0, ...[R.padas, R.codes, R.zones, R.dirs, R.degrees].filter((x): x is [number, number] => !!x).map(x => x[0]).filter(x => x > r0), Rmax];
  for (const r of borders.filter((x, i) => i === 0 || x > borders[i - 1])) s += `<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(r)}" fill="none" stroke="#222" stroke-width="${r === Rmax || r === r0 ? 1.6 : 1}"/>`;
  // Labels.
  for (let k = 0; k < 32; k++) {
    const side = 'NESW'[k >> 3] as PadaSide, i = k % 8, b = 315 + k * 11.25 + 5.625;
    if (R.codes) s += txt(b, (R.codes[0] + R.codes[1]) / 2, side + (i + 1), 9, 700);
    if (R.padas) s += txt(b, (R.padas[0] + R.padas[1]) / 2, PADA_RING[side][i], PADA_RING[side][i].length > 9 ? 7 : 8, 600, true);
  }
  for (let i = 0; i < 16; i++) {
    const b = i * 22.5, z = Z16[i], a = norm(b + d), flip = a > 90 && a < 270, lines2 = ZATTR[z], mid = R.zones ? (R.zones[0] + R.zones[1]) / 2 : 0;
    if (R.zones) lines2.forEach((ln, j) => { const off = lines2.length === 1 ? 0 : (0.5 - j) * 9 * (flip ? -1 : 1); s += txt(b, mid + off, ln, 7, 600); });
    if (R.dirs) s += txt(b, (R.dirs[0] + R.dirs[1]) / 2, z.length === 1 ? ZNAME[z].toUpperCase() : z, z.length === 1 ? 12 : 11.5, 800, false, z === 'N' ? '#c2410c' : '#111');
  }
  for (let t = 10; R.degrees && t < 360; t += 10) s += txt(t, R.degrees[0] + 11, t, 8.5, 700);
  // Pointers on the degree scale: facing (orange) and main door (blue).
  const pointer = (b: number, color: string, label: string, out = 0) => {
    const [tx, ty] = P(b, Rmax + 1), [l1x, l1y] = P(b - 2.2, Rmax + 15), [l2x, l2y] = P(b + 2.2, Rmax + 15);
    return `<polygon points="${f(tx)},${f(ty)} ${f(l1x)},${f(l1y)} ${f(l2x)},${f(l2y)}" fill="${color}" stroke="#fff" stroke-width="1.5"/>` +
      `<g>${txt(b, Rmax + 27 + out, label, 11, 800, false, color).replace('<text ', '<text stroke="#fff" stroke-width="3" paint-order="stroke" ')}</g>`;
  };
  const close = opts.door != null && opts.face != null && adiff(opts.door, opts.face) < 15; // stack labels instead of overlapping
  if (opts.door != null && on('marks')) s += pointer(opts.door, '#2563eb', `DOOR ${r1(opts.door)}°`, close ? 16 : 0);
  if (opts.face != null && on('marks')) s += pointer(opts.face, '#ea580c', `FACING ${r1(opts.face)}°`);
  s += `<circle cx="${f(cx)}" cy="${f(cy)}" r="3" fill="#fde047"/>`;
  return s + '</g>';
}

/**
 * Plain chakra rings (8 / 16 / 32 spokes with labels and a red north needle) around a plan of w × h px.
 * Uses the SVG classes `ring`, `zl`, `lbl`, `sm` of the original stylesheet.
 */
export function chakraSvg(cx: number, cy: number, w: number, h: number, n: 8 | 16 | 32, decl: number): string {
  const R = Math.max(Math.hypot(w, h) / 2 * 1.18, 80), step = 360 / n, off = n === 32 ? 0 : step / 2, d = +decl || 0;
  const pt = (b: number, r: number): [number, number] => [cx + r * Math.sin(b * D2R), cy - r * Math.cos(b * D2R)];
  let s = `<circle class="ring" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${R.toFixed(1)}"/>`;
  for (let i = 0; i < n; i++) {
    const [x, y] = pt(off + i * step + d, R);
    s += `<line class="zl" x1="${cx.toFixed(1)}" y1="${cy.toFixed(1)}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}"/>`;
  }
  for (let i = 0; i < n; i++) {
    let b: number, t: string;
    if (n === 32) { b = i * step + step / 2; const k = (i + 4) % 32; t = 'NESW'[k >> 3] + (k % 8 + 1); }
    else { b = i * step; t = n === 16 ? Z16[i] : D8[i]; }
    const [x, y] = pt(b + d, R + (n === 32 ? 11 : 15));
    s += `<text class="lbl${n === 32 ? ' sm' : ''}" x="${x.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="middle" dominant-baseline="middle">${t}</text>`;
  }
  const [nx, ny] = pt(d, R), [ax, ay] = pt(d - 4, R - 14), [bx, by] = pt(d + 4, R - 14);
  s += `<line x1="${cx.toFixed(1)}" y1="${cy.toFixed(1)}" x2="${nx.toFixed(1)}" y2="${ny.toFixed(1)}" stroke="#ef4444" stroke-width="2"/>`;
  s += `<polygon points="${nx.toFixed(1)},${ny.toFixed(1)} ${ax.toFixed(1)},${ay.toFixed(1)} ${bx.toFixed(1)},${by.toFixed(1)}" fill="#ef4444"/>`;
  s += `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="3" fill="#fde047"/>`;
  return s;
}

export interface CompassGeom {
  cx: number;
  cy: number;
  r0: number;
  /** Scale of the drawn compass (r0 / COMPASS_REF); ring widths scale with it. Default 1 (unscaled `compassSvg`). */
  k?: number;
}

/** What the mouse is over (the original `tipAt` compass part, as data). Bearings are compass bearings. */
export type CompassHit =
  | { ring: 'inside'; b: number; zone: Zone16; attrs: string[] }
  | { ring: 'pada'; b: number; code: string; deity: string; start: number; end: number; fx: Fx; fxLabel: string; note: string }
  | { ring: 'zone'; b: number; zone: Zone16; name: string; start: number; end: number; attrs: string[]; dirInfo: string | null; ideal: string[] }
  | { ring: 'degree'; b: number; zone: Zone16; padaCode: string };

/** Which compass ring / zone / pada is at screen point (x, y); null outside the compass. */
export function compassHit(x: number, y: number, geom: CompassGeom | null, decl: number, hide: readonly CompassLayer[] = []): CompassHit | null {
  const c = geom;
  if (!c) return null;
  const dx = x - c.cx, dy = y - c.cy, rr = Math.hypot(dx, dy), b = norm(Math.atan2(dx, -dy) * R2D - (+decl || 0)), r0 = c.r0, k = c.k ?? 1;
  const L = compassRings(0, hide), at = (band: [number, number] | null) => !!band && rr >= r0 + band[0] * k && rr < r0 + band[1] * k;
  if (rr > r0 + L.outer * k) return null;
  const z = zone16(b), zi = Z16.indexOf(z), zs = norm(zi * 22.5 - 11.25);
  if (rr < r0) return { ring: 'inside', b: r1(b), zone: z, attrs: ZATTR[z] };
  if (at(L.pada)) {
    const pk = Math.floor(norm(b - 315) / 11.25), sd = 'NESW'[pk >> 3] as PadaSide, [, note, fx] = PADAS[sd][pk % 8], st = norm(315 + pk * 11.25);
    return { ring: 'pada', b: r1(b), code: `${sd}${pk % 8 + 1}`, deity: PADA_RING[sd][pk % 8], start: r1(st), end: r1(norm(st + 11.25)), fx, fxLabel: FXLABEL[fx], note };
  }
  if (at(L.zone)) {
    const ideal = Object.values(ROOMS).filter(r => r.best.includes(z)).map(r => r.label);
    return { ring: 'zone', b: r1(b), zone: z, name: ZNAME[z], start: r1(zs), end: r1(norm(zs + 22.5)), attrs: ZATTR[z], dirInfo: DIR8_INFO[z as Dir8] ?? null, ideal };
  }
  if (!L.degrees || rr < r0 + L.degrees[0] * k) return null;
  return { ring: 'degree', b: r1(b), zone: z, padaCode: pada(b).code };
}

/** The compass hit as a few lines of text (side panel). */
export function compassHitText(h: CompassHit | null): string {
  if (!h) return '';
  switch (h.ring) {
    case 'inside': return `${h.b}° · ${h.zone} zone\n${h.attrs.join(' / ')}`;
    case 'pada': return `${h.code} · ${h.deity}  ${h.start}°–${h.end}°\n${h.fxLabel} — ${h.note}\nFor the main door`;
    case 'zone': return `${h.zone} · ${h.name}  ${h.start}°–${h.end}°\n${h.attrs.join(' / ')}${h.dirInfo ? `\n${h.dirInfo}` : ''}${h.ideal.length ? `\nIdeal: ${h.ideal.join(', ')}` : ''}`;
    default: return `${h.b}° · ${h.zone} · ${h.padaCode}`;
  }
}
