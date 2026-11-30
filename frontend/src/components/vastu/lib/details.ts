// Architectural details of the 3D house (Leadhood only): what makes it read as a built house rather than boxes —
// RCC pillars at the corners and along long walls, a stone plinth, a band at every floor slab, a sunshade (chajja)
// over each outside window and door, window frames with sills and mullions, the main door's frame and a wooden
// door. Pure data in metres (scene axes as lib/house3d.ts).

import { SLAB_M, STOREY_M, WALL_H, type House3D, type Wall3D } from './house3d';

export type DetailKind = 'pillar' | 'plinth' | 'band' | 'chajja' | 'frame' | 'sill' | 'door' | 'doorframe' | 'skirting' | 'innerframe' | 'innerdoor';

/** A box: centre, size (along the wall, height, out of the wall) and turn about y. */
export interface DetailBox {
  kind: DetailKind;
  storey: number;
  x: number;
  y: number;
  z: number;
  w: number;
  h: number;
  d: number;
  rotY: number;
  /** Bottom of the box above the storey floor (to hide what is above a cut). */
  base: number;
}

const PILLAR = 0.3, PLINTH_H = 0.45, BAND_H = 0.22, BAND_OUT = 0.07, CHAJJA_OUT = 0.5, CHAJJA_T = 0.08;
const FRAME = 0.06, FRAME_D = 0.09, SILL_H = 0.05, SILL_OUT = 0.07, PILLAR_STEP = 4.2;

/** Outward unit normal of an outer wall (away from the storey's built box). */
function outward(w: Wall3D, cx: number, cz: number) {
  const L = Math.hypot(w.x2 - w.x1, w.z2 - w.z1), ux = (w.x2 - w.x1) / L, uz = (w.z2 - w.z1) / L;
  let nx = -uz, nz = ux;
  const mx = (w.x1 + w.x2) / 2, mz = (w.z1 + w.z2) / 2;
  if ((mx - cx) * nx + (mz - cz) * nz < 0) { nx = -nx; nz = -nz; }
  return { L, ux, uz, nx, nz };
}

/** Details of the whole house, every storey. */
export function archDetails(m: House3D): DetailBox[] {
  const out: DetailBox[] = [], detailsOut = out;
  for (const st of m.storeys) {
    const y0 = st.y + SLAB_M, cx = st.box.x, cz = st.box.z;
    const outer = st.walls.filter(w => w.outer);
    const corners = new Map<string, { x: number; z: number }>();
    for (const w of outer) {
      const { L, ux, uz, nx, nz } = outward(w, cx, cz);
      if (L < 0.3) continue;
      const rotY = Math.atan2(-uz, ux), face = w.thick / 2;
      // a box along the wall at distance `along`, `out` metres proud of the face
      const at = (kind: DetailKind, along: number, base: number, h: number, len: number, out: number, extra = 0): DetailBox => ({
        kind, storey: st.index, rotY, w: len, h, d: out,
        x: w.x1 + ux * along + nx * (face + out / 2 - extra),
        z: w.z1 + uz * along + nz * (face + out / 2 - extra),
        y: y0 + base + h / 2, base,
      });
      corners.set(`${w.x1.toFixed(2)},${w.z1.toFixed(2)}`, { x: w.x1, z: w.z1 });
      corners.set(`${w.x2.toFixed(2)},${w.z2.toFixed(2)}`, { x: w.x2, z: w.z2 });
      // Plinth on the ground floor, a band at every slab above.
      if (st.index === 0) out.push({ ...at('plinth', L / 2, -SLAB_M, PLINTH_H, L + 0.1, 0.05), y: st.y + PLINTH_H / 2, base: -SLAB_M });
      out.push(at('band', L / 2, WALL_H, BAND_H, L + 0.2, BAND_OUT));
      // Pillars along long walls, where no opening is.
      const n = Math.floor(L / PILLAR_STEP);
      for (let k = 1; k < n + 1 && n > 0; k++) {
        const a = (L * k) / (n + 1);
        if (w.openings.some(o => Math.abs(o.at - a) < o.width / 2 + PILLAR)) continue;
        out.push(at('pillar', a, 0, WALL_H, PILLAR, 0.05));
      }
      for (const o of w.openings) {
        const top = o.top, wide = o.width;
        // Sunshade over every outside opening.
        out.push(at('chajja', o.at, top + 0.12, CHAJJA_T, wide + 0.45, CHAJJA_OUT));
        if (o.kind === 'window' || o.glass) {
          // Frame: head, jambs (and sill below a window), mullion on a wide one; set into the opening.
          out.push(at('frame', o.at, top - FRAME, FRAME, wide, FRAME_D, FRAME_D));
          if (o.bottom > 0) out.push(at('frame', o.at, o.bottom, FRAME, wide, FRAME_D, FRAME_D));
          out.push(at('frame', o.at - wide / 2 + FRAME / 2, o.bottom, top - o.bottom, FRAME, FRAME_D, FRAME_D));
          out.push(at('frame', o.at + wide / 2 - FRAME / 2, o.bottom, top - o.bottom, FRAME, FRAME_D, FRAME_D));
          if (wide > 1) out.push(at('frame', o.at, o.bottom, top - o.bottom, FRAME * 0.8, FRAME_D * 0.8, FRAME_D));
          if (o.bottom > 0) out.push(at('sill', o.at, o.bottom - SILL_H, SILL_H, wide + 0.12, SILL_OUT + 0.05, 0.05));
        } else if (o.kind === 'main') {
          // Main door: a stone frame proud of the wall and a wooden door half open inside.
          out.push(at('doorframe', o.at, top, 0.14, wide + 0.32, 0.08));
          out.push(at('doorframe', o.at - wide / 2 - 0.08, 0, top, 0.16, 0.08));
          out.push(at('doorframe', o.at + wide / 2 + 0.08, 0, top, 0.16, 0.08));
          const hinge = { x: w.x1 + ux * (o.at - wide / 2) - nx * face, z: w.z1 + uz * (o.at - wide / 2) - nz * face };
          const open = 1.48, leafW = wide * 0.96, ang = rotY + open * (nx * -uz + nz * ux >= 0 ? 1 : -1);
          out.push({
            kind: 'door', storey: st.index, base: 0, rotY: ang, w: leafW, h: top - 0.02, d: 0.05,
            x: hinge.x + Math.cos(ang) * leafW / 2, z: hinge.z - Math.sin(ang) * leafW / 2, y: y0 + (top - 0.02) / 2,
          });
        }
      }
    }
    // Inside: skirting along every wall face (not across doorways), wooden frames and an open leaf in inner doors.
    for (const w of st.walls) {
      const L = Math.hypot(w.x2 - w.x1, w.z2 - w.z1);
      if (L < 0.3) continue;
      const ux = (w.x2 - w.x1) / L, uz = (w.z2 - w.z1) / L, nx = -uz, nz = ux, rotY = Math.atan2(-uz, ux);
      const out = w.outer ? outward(w, cx, cz) : null;
      const faces = out ? [-1 * Math.sign(out.nx * nx + out.nz * nz || 1)] : [1, -1];
      const doors = w.openings.filter(o => o.bottom === 0).map(o => [o.at - o.width / 2, o.at + o.width / 2] as const).sort((a, b) => a[0] - b[0]);
      // runs of wall between doorways
      const runs: [number, number][] = [];
      let from = 0;
      for (const [a, b] of doors) { if (a > from + 0.05) runs.push([from, a]); from = Math.max(from, b); }
      if (L > from + 0.05) runs.push([from, L]);
      for (const side of faces) for (const [a, b] of runs) {
        const mid = (a + b) / 2, off = side * (w.thick / 2 + 0.006);
        detailsOut.push({ kind: 'skirting', storey: st.index, base: 0, rotY, w: b - a, h: 0.1, d: 0.012, x: w.x1 + ux * mid + nx * off, z: w.z1 + uz * mid + nz * off, y: y0 + 0.05 });
      }
      if (w.outer) continue;
      for (const o of w.openings) {
        if (o.kind !== 'door' || o.glass) continue;
        const top = o.top, at = (along: number, h: number, base: number, len: number, side: number): DetailBox => ({
          kind: 'innerframe', storey: st.index, base, rotY, w: len, h, d: 0.03,
          x: w.x1 + ux * along + nx * side * (w.thick / 2 + 0.015), z: w.z1 + uz * along + nz * side * (w.thick / 2 + 0.015), y: y0 + base + h / 2,
        });
        for (const side of [1, -1]) {
          detailsOut.push(at(o.at, 0.07, top, o.width + 0.14, side));
          detailsOut.push(at(o.at - o.width / 2 - 0.035, top, 0, 0.07, side));
          detailsOut.push(at(o.at + o.width / 2 + 0.035, top, 0, 0.07, side));
        }
        // Leaf standing open at 90° into the room on one side, hinged at the opening's start.
        const leaf = o.width - 0.04, hx = w.x1 + ux * (o.at - o.width / 2) + nx * (w.thick / 2 + 0.03), hz = w.z1 + uz * (o.at - o.width / 2) + nz * (w.thick / 2 + 0.03);
        detailsOut.push({
          kind: 'innerdoor', storey: st.index, base: 0, rotY: rotY + Math.PI / 2, w: leaf, h: top - 0.02, d: 0.035,
          x: hx + nx * leaf / 2, z: hz + nz * leaf / 2, y: y0 + (top - 0.02) / 2,
        });
      }
    }
    // Corner pillars, the full storey height (they carry the band and the next floor).
    for (const c of corners.values()) {
      out.push({ kind: 'pillar', storey: st.index, base: 0, rotY: 0, w: PILLAR + 0.12, h: STOREY_M - SLAB_M, d: PILLAR + 0.12, x: c.x, z: c.z, y: y0 + (STOREY_M - SLAB_M) / 2 });
    }
  }
  return out;
}

/** Entrance portico at the main door: a canopy slab on two round columns, with two steps up to the door. */
export interface Porch {
  /** Centre of the canopy on the ground plan, metres; `rotY` turns local x along the front wall. */
  x: number;
  z: number;
  rotY: number;
  /** Way out (unit, scene x / z). */
  nx: number;
  nz: number;
  w: number;
  d: number;
  /** Canopy underside above the ground floor, metres. */
  h: number;
  columns: { x: number; z: number }[];
  steps: { x: number; z: number; w: number; d: number; h: number }[];
}

export function porchOf(m: House3D): Porch | null {
  const d = m.door, st = m.storeys[0];
  if (!d || !st) return null;
  const w = 2.6, depth = 1.6, h = 2.75, rotY = Math.atan2(d.nx, d.nz);
  // along the wall (local x) and out of it
  const ax = d.nz, az = -d.nx;
  const cx = d.x + d.nx * depth / 2, cz = d.z + d.nz * depth / 2;
  const colOut = depth - 0.2, colSide = w / 2 - 0.2;
  return {
    x: cx, z: cz, rotY, nx: d.nx, nz: d.nz, w, d: depth, h: SLAB_M + h,
    columns: [-1, 1].map(s => ({ x: d.x + d.nx * colOut + ax * s * colSide, z: d.z + d.nz * colOut + az * s * colSide })),
    steps: [0, 1].map(k => ({ x: d.x + d.nx * (0.35 + k * 0.32), z: d.z + d.nz * (0.35 + k * 0.32), w: w - 0.3 - k * 0.0, d: 0.7 - k * 0.32, h: SLAB_M - k * 0.07 })),
  };
}
