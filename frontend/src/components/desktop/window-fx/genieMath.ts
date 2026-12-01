/**
 * The genie curve, as pure math (no DOM), so it can be drawn by WebGL or a 2D canvas.
 *
 * Frame by frame (macOS "Genie", ~500 ms):
 *   1. Stretch (0 → 45 %): the edge facing the Dock is pulled to the icon and narrows to the
 *      icon's width; the sides bend into an S-curve (smoothstep funnel). The far edge stays put.
 *   2. Slide (30 → 85 %, overlapping): the far edge slides down the funnel, so every row of the
 *      window is squeezed through the neck and poured into the icon.
 *   3. Squeeze (85 → 100 %): the last strip shrinks into the icon's centre and fades.
 * Everything is worked out in a frame where the flow runs "down" (+y); a Dock on the left,
 * right or top is handled by rotating into that frame and back.
 */

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type GenieSide = 'down' | 'up' | 'left' | 'right';

/** Which way the window must pour to reach the target. */
export function genieSide(from: Rect, to: Rect): GenieSide {
  const fx = from.x + from.width / 2;
  const fy = from.y + from.height / 2;
  const tx = to.x + to.width / 2;
  const ty = to.y + to.height / 2;
  // Below / above the window wins over sideways unless the target is clearly to one side.
  if (to.y >= from.y + from.height * 0.6) return 'down';
  if (to.y + to.height <= from.y + from.height * 0.4) return 'up';
  if (Math.abs(tx - fx) > Math.abs(ty - fy)) return tx > fx ? 'right' : 'left';
  return ty > fy ? 'down' : 'up';
}

/* ---- frame rotation: map a screen rect into the "flow down" frame and points back ---- */

interface Frame {
  toLocal(r: Rect): Rect;
  toScreen(x: number, y: number): [number, number];
  /** Texture coordinate (u, v) in local frame → texture (s, t) of the real snapshot. */
  uv(u: number, v: number): [number, number];
}

function frameFor(side: GenieSide, vw: number, vh: number): Frame {
  switch (side) {
    case 'up': // flip y
      return {
        toLocal: (r) => ({ x: r.x, y: vh - (r.y + r.height), width: r.width, height: r.height }),
        toScreen: (x, y) => [x, vh - y],
        uv: (u, v) => [u, 1 - v],
      };
    case 'right': // local y = screen x
      return {
        toLocal: (r) => ({ x: r.y, y: r.x, width: r.height, height: r.width }),
        toScreen: (x, y) => [y, x],
        uv: (u, v) => [v, u],
      };
    case 'left': // local y = vw - screen x
      return {
        toLocal: (r) => ({ x: r.y, y: vw - (r.x + r.width), width: r.height, height: r.width }),
        toScreen: (x, y) => [vw - y, x],
        uv: (u, v) => [1 - v, u],
      };
    default:
      return { toLocal: (r) => r, toScreen: (x, y) => [x, y], uv: (u, v) => [u, v] };
  }
}

const clamp01 = (n: number) => (n < 0 ? 0 : n > 1 ? 1 : n);
const smooth = (t: number) => t * t * (3 - 2 * t);
/** easeInOutCubic: the "slight ease" of the macOS effect. */
export const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export const STRETCH_END = 0.45;
export const SLIDE_START = 0.3;

export interface GenieMesh {
  cols: number;
  rows: number;
  /** Screen positions, (cols+1)*(rows+1) vertices, x,y pairs, CSS px. */
  positions: Float32Array;
  /** Texture coordinates for the same vertices (0..1, origin top-left). */
  uvs: Float32Array;
  /** Triangle indices. */
  indices: Uint16Array;
}

/** A grid with fixed texture coordinates; `genieFrame` fills the positions each frame. */
export function createMesh(cols = 40, rows = 40): GenieMesh {
  const n = (cols + 1) * (rows + 1);
  const uvs = new Float32Array(n * 2);
  for (let j = 0; j <= rows; j++) {
    for (let i = 0; i <= cols; i++) {
      const k = (j * (cols + 1) + i) * 2;
      uvs[k] = i / cols;
      uvs[k + 1] = j / rows;
    }
  }
  const indices = new Uint16Array(cols * rows * 6);
  let q = 0;
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const a = j * (cols + 1) + i;
      const b = a + 1;
      const c = a + cols + 1;
      const d = c + 1;
      indices.set([a, b, c, b, d, c], q);
      q += 6;
    }
  }
  return { cols, rows, positions: new Float32Array(n * 2), uvs, indices };
}

export interface GenieGeometry {
  side: GenieSide;
  frame: Frame;
  win: Rect; // local frame
  icon: Rect; // local frame
}

export function genieGeometry(from: Rect, to: Rect, vw: number, vh: number): GenieGeometry {
  const side = genieSide(from, to);
  const frame = frameFor(side, vw, vh);
  return { side, frame, win: frame.toLocal(from), icon: frame.toLocal(to) };
}

/** Phases, as fractions of the whole effect. */
export const SLIDE_END = 0.85;
/** From here the last strip is squeezed fully into the icon and fades, so the icon ends clean. */
export const SQUEEZE_START = 0.85;

/** Mesh rows for a window: about one row per 6 px of height (60–128), so every edge is one curve. */
export function meshRowsFor(g: GenieGeometry): number {
  return Math.max(60, Math.min(128, Math.ceil(g.win.height / 6)));
}

/**
 * Left / right edge of the funnel at local y, for funnel strength k (0 = straight window sides,
 * 1 = full S-curve into the icon). Computed per vertex row: smoothstep between the window top and
 * the icon's top edge, so the side is one continuous curve.
 */
function edges(g: GenieGeometry, icon: Rect, y: number, k: number): [number, number] {
  const { win } = g;
  const top = win.y;
  const neck = g.icon.y;
  const s = smooth(clamp01((y - top) / Math.max(1, neck - top)));
  const l = lerp(win.x, icon.x, s);
  const r = lerp(win.x + win.width, icon.x + icon.width, s);
  return [lerp(win.x, l, k), lerp(win.x + win.width, r, k)];
}

export interface GenieState {
  /** Ghost opacity (1 until the final squeeze). */
  alpha: number;
  /** Slide progress 0..1 (the shadow fades with it). */
  slide: number;
  /** Squeeze progress 0..1. */
  squeeze: number;
}

export function genieState(p: number): GenieState {
  const slide = easeInOut(clamp01((p - SLIDE_START) / (SLIDE_END - SLIDE_START)));
  const squeeze = smooth(clamp01((p - SQUEEZE_START) / (1 - SQUEEZE_START)));
  return { alpha: 1 - squeeze, slide, squeeze };
}

/** Optional mesh extent (the shadow uses a mesh a little larger than the window) and offset. */
export interface GenieExtent {
  u0: number;
  u1: number;
  v0: number;
  v1: number;
  /** Screen-space offset, px. */
  dx: number;
  dy: number;
}

const FULL: GenieExtent = { u0: 0, u1: 1, v0: 0, v1: 1, dx: 0, dy: 0 };

/**
 * Fill `mesh.positions` (screen px) for progress p (0 = window, 1 = inside the icon).
 *   0 → 45 %   stretch: the edge facing the Dock is pulled onto the icon and narrows;
 *   30 → 85 %  slide: the far edge pours down the funnel;
 *   85 → 100 % squeeze: what is left shrinks into the icon's centre and fades, so the icon is
 *              fully visible again on the last frame.
 */
export function genieFrame(mesh: GenieMesh, g: GenieGeometry, p: number, ext: GenieExtent = FULL): GenieState {
  const { cols, rows, positions } = mesh;
  const { win, frame } = g;
  const st = genieState(p);
  const k1 = easeInOut(clamp01(p / STRETCH_END));
  // The target shrinks to its centre during the squeeze.
  const sc = 1 - st.squeeze;
  const icon: Rect = {
    x: g.icon.x + (g.icon.width * (1 - sc)) / 2,
    y: g.icon.y + (g.icon.height * (1 - sc)) / 2,
    width: g.icon.width * sc,
    height: g.icon.height * sc,
  };
  const nearEdge = lerp(win.y + win.height, icon.y + icon.height, k1); // edge facing the Dock
  const farEdge = lerp(win.y, g.icon.y, st.slide) + (icon.y - g.icon.y); // edge away from the Dock
  for (let j = 0; j <= rows; j++) {
    const v = lerp(ext.v0, ext.v1, j / rows);
    const y = lerp(farEdge, nearEdge, v);
    const [l, r] = edges(g, icon, y, k1);
    for (let i = 0; i <= cols; i++) {
      const u = lerp(ext.u0, ext.u1, i / cols);
      const x = lerp(l, r, u);
      const [sx, sy] = frame.toScreen(x, y);
      const k = (j * (cols + 1) + i) * 2;
      positions[k] = sx + ext.dx;
      positions[k + 1] = sy + ext.dy;
    }
  }
  return st;
}

/** Texture coordinates for the rotated frame (local u, v → snapshot s, t). */
export function frameUvs(mesh: GenieMesh, g: GenieGeometry): Float32Array {
  const out = new Float32Array(mesh.uvs.length);
  for (let k = 0; k < mesh.uvs.length; k += 2) {
    const [s, t] = g.frame.uv(mesh.uvs[k], mesh.uvs[k + 1]);
    out[k] = s;
    out[k + 1] = t;
  }
  return out;
}
