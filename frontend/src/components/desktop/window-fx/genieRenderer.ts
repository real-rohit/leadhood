'use client';

/**
 * Draws a snapshot through the genie curve on an overlay canvas that covers window ∪ icon.
 *
 * WebGL (WebGL2 when available, for mipmaps on a non-power-of-two snapshot):
 * - one textured mesh, about one row per 6 px of window height (60–128 rows), with positions
 *   updated on the CPU every frame. Every side is one continuous curve, with no facets.
 * - a soft shadow pass under it, the window shadow travelling with the ghost
 *   (≈ `0 20px 40px` black at 35 %, fading as the window pours into the icon).
 * - linear filtering + mipmaps, so squeezed rows do not shimmer or smear.
 *
 * No WebGL → a 2D canvas. It clips to the anti-aliased outline of the curve, draws the snapshot in
 * 2 px slices with smoothing (1 px overlap, no seams) and puts the same shadow under it.
 * Canvas pixels follow devicePixelRatio (capped at 2), so the ghost is as sharp as the window.
 */
import {
  createMesh,
  frameUvs,
  genieFrame,
  meshRowsFor,
  type GenieExtent,
  type GenieGeometry,
  type GenieMesh,
  type Rect,
} from './genieMath';
import { mantineColors } from '@/theme/tokens.generated';

export interface GenieRenderer {
  readonly canvas: HTMLCanvasElement;
  readonly kind: 'webgl' | '2d';
  draw(g: GenieGeometry, p: number): void;
  dispose(): void;
}

/* Shadow: offset, blur reach (px at full window size) and opacity, like `0 20px 40px #0000005a`. */
const SHADOW_DY = 20;
const SHADOW_REACH = 40;
const SHADOW_ALPHA = 0.35;
/** Far-away offset for the 2D shadow-only fill. */
const OFF = 20000;
/** Room around window ∪ icon for the shadow. */
const PAD = SHADOW_REACH + SHADOW_DY + 4;

const VS = `
attribute vec2 a_pos;
attribute vec2 a_uv;
uniform vec2 u_view;
uniform vec2 u_origin;
varying vec2 v_uv;
void main() {
  vec2 clip = ((a_pos - u_origin) / u_view) * 2.0 - 1.0;
  gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
  v_uv = a_uv;
}`;

const FS = `
precision mediump float;
uniform sampler2D u_tex;
uniform float u_alpha;
uniform float u_shadow;
uniform vec2 u_margin;
varying vec2 v_uv;
void main() {
  if (u_shadow > 0.5) {
    // Distance outside the window box, in units of the blur reach; rounded at the corners.
    vec2 o = max(max(-v_uv, v_uv - 1.0), 0.0) / u_margin;
    float d = clamp(length(o), 0.0, 1.0);
    float a = u_alpha * (1.0 - smoothstep(0.0, 1.0, d)) * (1.0 - 0.5 * d);
    gl_FragColor = vec4(0.0, 0.0, 0.0, a);
  } else {
    gl_FragColor = texture2D(u_tex, v_uv) * u_alpha;
  }
}`;

/** The area the effect can touch: window ∪ icon, padded for the shadow, inside the viewport (CSS px). */
export function effectBounds(a: Rect, b: Rect): Rect {
  const x = Math.max(0, Math.floor(Math.min(a.x, b.x) - PAD));
  const y = Math.max(0, Math.floor(Math.min(a.y, b.y) - PAD));
  const r = Math.min(window.innerWidth, Math.ceil(Math.max(a.x + a.width, b.x + b.width) + PAD));
  const btm = Math.min(window.innerHeight, Math.ceil(Math.max(a.y + a.height, b.y + b.height) + PAD));
  return { x, y, width: Math.max(1, r - x), height: Math.max(1, btm - y) };
}

/** A canvas over just the effect's bounds (fewer pixels to clear and composite each frame). */
function overlayCanvas(bounds: Rect): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.className = 'vq-fx-canvas';
  c.setAttribute('aria-hidden', 'true');
  c.dataset.testid = 'fx-canvas';
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  c.width = Math.round(bounds.width * dpr);
  c.height = Math.round(bounds.height * dpr);
  c.style.left = `${bounds.x}px`;
  c.style.top = `${bounds.y}px`;
  c.style.width = `${bounds.width}px`;
  c.style.height = `${bounds.height}px`;
  return c;
}

/** Shadow mesh extent + strength for this frame. */
function shadowFor(g: GenieGeometry, slide: number, squeeze: number): { ext: GenieExtent; alpha: number; mu: number; mv: number } {
  const mu = SHADOW_REACH / Math.max(1, g.win.width);
  const mv = SHADOW_REACH / Math.max(1, g.win.height);
  return {
    ext: { u0: -mu, u1: 1 + mu, v0: -mv, v1: 1 + mv, dx: 0, dy: SHADOW_DY * (1 - slide) },
    alpha: SHADOW_ALPHA * (1 - 0.75 * slide) * (1 - squeeze),
    mu,
    mv,
  };
}

function compile(gl: WebGLRenderingContext, type: number, src: string): WebGLShader | null {
  const s = gl.createShader(type);
  if (!s) return null;
  gl.shaderSource(s, src);
  gl.compileShader(s);
  return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null;
}

function webglRenderer(source: HTMLCanvasElement, bounds: Rect, rows: number): GenieRenderer | null {
  const canvas = overlayCanvas(bounds);
  // No MSAA: the mesh edges are the window's own (rounded, anti-aliased) edges in the texture.
  const attrs: WebGLContextAttributes = { premultipliedAlpha: true, alpha: true, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance' };
  const gl2 = canvas.getContext('webgl2', attrs);
  const gl = (gl2 ?? canvas.getContext('webgl', attrs)) as WebGLRenderingContext | null;
  if (!gl) return null;
  const vs = compile(gl, gl.VERTEX_SHADER, VS);
  const fs = compile(gl, gl.FRAGMENT_SHADER, FS);
  const prog = gl.createProgram();
  if (!vs || !fs || !prog) return null;
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
  gl.useProgram(prog);

  // x is linear across a row, so a few columns are enough; rows carry the curve.
  const mesh: GenieMesh = createMesh(4, rows);
  const shadowMesh: GenieMesh = createMesh(4, 24);
  const buffers = {
    pos: gl.createBuffer(),
    uv: gl.createBuffer(),
    idx: gl.createBuffer(),
    sPos: gl.createBuffer(),
    sUv: gl.createBuffer(),
    sIdx: gl.createBuffer(),
  };
  const aPos = gl.getAttribLocation(prog, 'a_pos');
  const aUv = gl.getAttribLocation(prog, 'a_uv');
  gl.enableVertexAttribArray(aPos);
  gl.enableVertexAttribArray(aUv);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buffers.idx);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buffers.sIdx);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, shadowMesh.indices, gl.STATIC_DRAW);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffers.pos);
  gl.bufferData(gl.ARRAY_BUFFER, mesh.positions.byteLength, gl.DYNAMIC_DRAW);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffers.sPos);
  gl.bufferData(gl.ARRAY_BUFFER, shadowMesh.positions.byteLength, gl.DYNAMIC_DRAW);

  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
  const pot = (n: number) => (n & (n - 1)) === 0;
  if (gl2 || (pot(source.width) && pot(source.height))) {
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  } else {
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  }

  const u = (name: string) => gl.getUniformLocation(prog, name);
  const uAlpha = u('u_alpha');
  const uShadow = u('u_shadow');
  const uMargin = u('u_margin');
  gl.uniform2f(u('u_view'), bounds.width, bounds.height);
  gl.uniform2f(u('u_origin'), bounds.x, bounds.y);
  gl.viewport(0, 0, canvas.width, canvas.height);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  gl.clearColor(0, 0, 0, 0);

  let uvFor: GenieGeometry | null = null;
  const attach = (pos: WebGLBuffer | null, uv: WebGLBuffer | null, idx: WebGLBuffer | null) => {
    gl.bindBuffer(gl.ARRAY_BUFFER, pos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, uv);
    gl.vertexAttribPointer(aUv, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idx);
  };
  return {
    canvas,
    kind: 'webgl',
    draw(g, p) {
      const st = genieFrame(mesh, g, p);
      const sh = shadowFor(g, st.slide, st.squeeze);
      if (uvFor !== g) {
        // Per geometry, not per frame: texture coordinates, and the shadow's (extended) window
        // coordinates. No allocation inside the animation loop.
        gl.bindBuffer(gl.ARRAY_BUFFER, buffers.uv);
        gl.bufferData(gl.ARRAY_BUFFER, frameUvs(mesh, g), gl.STATIC_DRAW);
        const sUv = new Float32Array(shadowMesh.uvs.length);
        for (let k = 0; k < sUv.length; k += 2) {
          sUv[k] = sh.ext.u0 + (sh.ext.u1 - sh.ext.u0) * shadowMesh.uvs[k];
          sUv[k + 1] = sh.ext.v0 + (sh.ext.v1 - sh.ext.v0) * shadowMesh.uvs[k + 1];
        }
        gl.bindBuffer(gl.ARRAY_BUFFER, buffers.sUv);
        gl.bufferData(gl.ARRAY_BUFFER, sUv, gl.STATIC_DRAW);
        uvFor = g;
      }
      genieFrame(shadowMesh, g, p, sh.ext);
      gl.clear(gl.COLOR_BUFFER_BIT);

      gl.bindBuffer(gl.ARRAY_BUFFER, buffers.sPos);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, shadowMesh.positions);
      attach(buffers.sPos, buffers.sUv, buffers.sIdx);
      gl.uniform1f(uShadow, 1);
      gl.uniform1f(uAlpha, sh.alpha);
      gl.uniform2f(uMargin, sh.mu, sh.mv);
      gl.drawElements(gl.TRIANGLES, shadowMesh.indices.length, gl.UNSIGNED_SHORT, 0);

      gl.bindBuffer(gl.ARRAY_BUFFER, buffers.pos);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, mesh.positions);
      attach(buffers.pos, buffers.uv, buffers.idx);
      gl.uniform1f(uShadow, 0);
      gl.uniform1f(uAlpha, st.alpha);
      gl.drawElements(gl.TRIANGLES, mesh.indices.length, gl.UNSIGNED_SHORT, 0);
    },
    dispose() {
      gl.deleteTexture(tex);
      Object.values(buffers).forEach((b) => gl.deleteBuffer(b));
      gl.deleteProgram(prog);
      canvas.remove();
    },
  };
}

/**
 * 2D fallback. One mesh column (left / right edge per row), ~2 px rows. Each row of the snapshot
 * is drawn into its slice of the curve, inside an anti-aliased clip of the whole outline.
 */
function canvas2dRenderer(source: HTMLCanvasElement, bounds: Rect, g0Height: number): GenieRenderer | null {
  const canvas = overlayCanvas(bounds);
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const dpr = canvas.width / bounds.width;
  const slices = Math.max(48, Math.min(400, Math.ceil(g0Height / 2)));
  const mesh = createMesh(1, slices);
  const sw = source.width;
  const sh = source.height;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  /** The outline (left edge down, right edge up) as one path. */
  const outline = (pos: Float32Array) => {
    const path = new Path2D();
    for (let j = 0; j <= slices; j++) {
      const k = j * 4;
      if (j === 0) path.moveTo(pos[k], pos[k + 1]);
      else path.lineTo(pos[k], pos[k + 1]);
    }
    for (let j = slices; j >= 0; j--) {
      const k = j * 4 + 2;
      path.lineTo(pos[k], pos[k + 1]);
    }
    path.closePath();
    return path;
  };

  return {
    canvas,
    kind: '2d',
    draw(g, p) {
      const st = genieFrame(mesh, g, p);
      const shade = shadowFor(g, st.slide, st.squeeze);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.setTransform(dpr, 0, 0, dpr, -bounds.x * dpr, -bounds.y * dpr);
      const pos = mesh.positions;
      const path = outline(pos);

      // Shadow only: the outline is filled far off-canvas and its shadow is offset back into place
      // (the window's rounded corners are transparent, so a visible fill would show behind them).
      ctx.save();
      // Shadow colour from the theme (the deepest ink); its strength is the global alpha.
      ctx.globalAlpha = shade.alpha;
      ctx.shadowColor = mantineColors.ink[9];
      ctx.shadowBlur = SHADOW_REACH * dpr * (1 - 0.6 * st.slide);
      ctx.shadowOffsetX = OFF * dpr;
      ctx.shadowOffsetY = shade.ext.dy * dpr;
      ctx.fillStyle = mantineColors.ink[9];
      ctx.translate(-OFF, 0);
      ctx.fill(path);
      ctx.restore();

      ctx.save();
      ctx.globalAlpha = st.alpha;
      ctx.clip(path);
      const vertical = g.side === 'down' || g.side === 'up';
      for (let j = 0; j < slices; j++) {
        const a = j * 4; // row j, left
        const b = a + 2; // row j, right
        const c = a + 4; // row j+1, left
        const d = a + 6; // row j+1, right
        const [s0, t0] = g.frame.uv(0, j / slices);
        const [s1, t1] = g.frame.uv(1, (j + 1) / slices);
        const sx = Math.min(s0, s1) * sw;
        const sy = Math.min(t0, t1) * sh;
        const sWid = Math.max(1, Math.abs(s1 - s0) * sw);
        const sHei = Math.max(1, Math.abs(t1 - t0) * sh);
        if (vertical) {
          const l = Math.min(pos[a], pos[c]);
          const r = Math.max(pos[b], pos[d]);
          const y0 = Math.min(pos[a + 1], pos[c + 1]);
          const y1 = Math.max(pos[a + 1], pos[c + 1]);
          // 1 px overlap downwards: no seams between slices.
          ctx.drawImage(source, sx, sy, sWid, sHei, l, y0, r - l, y1 - y0 + 1);
        } else {
          const t = Math.min(pos[a + 1], pos[c + 1]);
          const bt = Math.max(pos[b + 1], pos[d + 1]);
          const x0 = Math.min(pos[a], pos[c]);
          const x1 = Math.max(pos[a], pos[c]);
          ctx.drawImage(source, sx, sy, sWid, sHei, x0, t, x1 - x0 + 1, bt - t);
        }
      }
      ctx.restore();
    },
    dispose() {
      canvas.remove();
    },
  };
}

export function createGenieRenderer(
  source: HTMLCanvasElement,
  bounds: Rect,
  g: GenieGeometry,
  opts: { forceCanvas2d?: boolean } = {},
): GenieRenderer | null {
  return (!opts.forceCanvas2d && webglRenderer(source, bounds, meshRowsFor(g))) || canvas2dRenderer(source, bounds, g.win.height);
}
