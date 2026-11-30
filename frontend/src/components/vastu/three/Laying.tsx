'use client';

import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { Group, NumberInput, SegmentedControl, Select, Stack, Text } from '@mantine/core';
import { useT } from '@/i18n/app';
import { LAYING_DEFAULT, TILE_SIZES, patternAngle, patternTiles, type FloorLaying, type LayPattern, type Slab3D } from '../lib';
import { polishTexture } from './stones';

// Joint and highlight colours (3D texture / material, not app UI).
const GROUT = { light: 0xe9e4da, dark: 0x3b3833 };
const SELECTED = 0xffe2b8;

const cache = new Map<string, THREE.CanvasTexture>();

/**
 * Joints of one repeat of the pattern (transparent elsewhere). A mipmapped texture rather than gaps in the mesh, so a
 * 2 mm joint fades smoothly in the distance instead of flickering. A seamless laying (0 mm) still shows a hairline,
 * as slabs laid edge to edge do.
 */
function groutTexture(l: FloorLaying): THREE.CanvasTexture {
  const key = `${l.pattern}|${l.tile.join('x')}|${l.groutMm}|${l.groutTone}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const p = patternTiles(l), [pw, ph] = p.period;
  const W = 1024, H = Math.max(64, Math.min(2048, Math.round((W * ph) / pw))), kx = W / pw, ky = H / ph;
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const x = cv.getContext('2d')!;
  const line = l.groutMm > 0 ? Math.max(1.5, (l.groutMm / 1000) * kx) : 1;
  // Two passes: the slight shadow of the tiles' eased edges either side of the joint, then the joint itself.
  const passes: [number, number, number][] = [
    [GROUT.dark, line + 4, 0.07],
    [l.groutMm > 0 ? GROUT[l.groutTone] : GROUT.dark, line, l.groutMm > 0 ? 0.95 : 0.35],
  ];
  for (const [col, lw, alpha] of passes) {
    x.strokeStyle = new THREE.Color(col).getStyle();
    x.globalAlpha = alpha;
    x.lineWidth = lw;
    for (const [tx, ty, tw, th] of p.tiles) {
      // Each tile is drawn in the repeats around too, so tiles running over the edge wrap.
      for (const ox of [-pw, 0, pw]) for (const oy of [-ph, 0, ph]) {
        const rx = (tx + ox) * kx, ry = (ty + oy) * ky, rw = tw * kx, rh = th * ky;
        if (rx > W || ry > H || rx + rw < 0 || ry + rh < 0) continue;
        x.strokeRect(rx, ry, rw, rh);
      }
    }
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 16;
  cache.set(key, tex);
  return tex;
}

/** A room's floor rectangle: centre and size, metres. */
type Rect = Pick<Slab3D, 'x' | 'z' | 'w' | 'd'>;

/** Room rectangle ∩ convex polygon (Sutherland–Hodgman), points [x, z] in world metres. */
function clipToRect(poly: [number, number][], x0: number, z0: number, x1: number, z1: number): [number, number][] {
  let out = poly;
  const edges: [number, number, boolean][] = [[0, x0, true], [0, x1, false], [1, z0, true], [1, z1, false]];
  for (const [axis, lim, min] of edges) {
    const inp = out;
    out = [];
    const inside = (p: [number, number]) => (min ? p[axis] >= lim - 1e-9 : p[axis] <= lim + 1e-9);
    for (let i = 0; i < inp.length; i++) {
      const a = inp[i], b = inp[(i + 1) % inp.length], ia = inside(a), ib = inside(b);
      if (ia) out.push(a);
      if (ia !== ib) {
        const t = (lim - a[axis]) / (b[axis] - a[axis]);
        out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      }
    }
    if (out.length < 3) return [];
  }
  return out;
}

/** Stable random numbers for one tile, from where it lies (the same tile looks the same on every visit). */
function tileRandom(x: number, y: number) {
  let h = (Math.round(x * 1000) * 73856093) ^ (Math.round(y * 1000) * 19349663);
  return () => { h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d); h = Math.imul(h ^ (h >>> 12), 0x297a2d39); h ^= h >>> 15; return (h >>> 0) / 4294967296; };
}

/**
 * The floor of one room as real tiles: each tile of the laying pattern, cut at the room's edges, takes its own part
 * of the stone texture (random offset, sometimes turned round), a slight shade of its own and a tiny tilt (lippage),
 * so the floor reads as separate slabs and reflections break at the joints. Without a pattern: one seamless sheet,
 * lined up with the rooms around. Positions are relative to the room centre; uv = stone, uv1 = world metres / 2.
 */
function floorGeometry(sl: Rect, laying: FloorLaying | null, repeatM: number): THREE.BufferGeometry {
  const x0 = sl.x - sl.w / 2, x1 = sl.x + sl.w / 2, z0 = sl.z - sl.d / 2, z1 = sl.z + sl.d / 2;
  const pos: number[] = [], uv: number[] = [], uv1: number[] = [], col: number[] = [], nor: number[] = [];
  const add = (poly: [number, number][], toUv: (wx: number, wz: number) => [number, number], shade: [number, number, number], n: [number, number, number]) => {
    // Faces up: in x/z, a counter-clockwise turn seen from above has a negative cross product.
    let area = 0;
    for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length]; area += a[0] * b[1] - b[0] * a[1]; }
    const pts = area > 0 ? poly : [...poly].reverse();
    for (let i = 1; i < pts.length - 1; i++) for (const p of [pts[0], pts[i + 1], pts[i]]) {
      pos.push(p[0] - sl.x, 0, p[1] - sl.z);
      uv.push(...toUv(p[0], p[1]));
      uv1.push(p[0] / 2, p[1] / 2);
      col.push(...shade);
      nor.push(...n);
    }
  };
  const rect: [number, number][] = [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
  if (!laying) add(rect, (wx, wz) => [wx / repeatM, wz / repeatM], [1, 1, 1], [0, 1, 0]);
  else {
    const p = patternTiles(laying), [pw, ph] = p.period, a = patternAngle(laying.pattern), c = Math.cos(a), s = Math.sin(a);
    const toP = (wx: number, wz: number): [number, number] => [wx * c + wz * s, -wx * s + wz * c];
    const toW = (u: number, v: number): [number, number] => [u * c - v * s, u * s + v * c];
    const cs = rect.map(([wx, wz]) => toP(wx, wz)), us = cs.map(q => q[0]), vs = cs.map(q => q[1]);
    const u0 = Math.min(...us), u1 = Math.max(...us), v0 = Math.min(...vs), v1 = Math.max(...vs);
    const seen = new Set<string>();
    for (let i = Math.floor(u0 / pw) - 1; i <= Math.ceil(u1 / pw); i++) for (let j = Math.floor(v0 / ph) - 1; j <= Math.ceil(v1 / ph); j++) {
      for (const [tx, ty, tw, th] of p.tiles) {
        const X = tx + i * pw, Y = ty + j * ph;
        if (X > u1 || Y > v1 || X + tw < u0 || Y + th < v0) continue;
        // A tile running over the edge of a repeat is listed in both repeats: keep it once.
        const key = `${Math.round(X * 1000)},${Math.round(Y * 1000)},${Math.round(tw * 1000)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const poly = clipToRect([toW(X, Y), toW(X + tw, Y), toW(X + tw, Y + th), toW(X, Y + th)], x0, z0, x1, z1);
        if (!poly.length) continue;
        const r = tileRandom(X, Y), turn = r() < 0.5, ou = r() * 7, ov = r() * 7, v = 0.95 + r() * 0.08, warm = (r() - 0.5) * 0.02;
        const tilt = 0.0035, nx = (r() - 0.5) * tilt, nz = (r() - 0.5) * tilt, nl = Math.hypot(nx, 1, nz);
        add(poly, (wx, wz) => {
          const [pu, pv] = toP(wx, wz), lu = turn ? X + tw - pu : pu - X, lv = turn ? Y + th - pv : pv - Y;
          return [lu / repeatM + ou, lv / repeatM + ov];
        }, [v + warm, v, v - warm], [nx / nl, 1 / nl, nz / nl]);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('uv1', new THREE.Float32BufferAttribute(uv1, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeBoundingSphere();
  return g;
}

/** The grout sheet: the room's rectangle with the pattern's uv (world metres turned to the pattern's angle). */
function groutGeometry(sl: Rect, laying: FloorLaying): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(sl.w, sl.d);
  g.rotateX(-Math.PI / 2);
  const { period: [pw, ph] } = patternTiles(laying), a = patternAngle(laying.pattern), c = Math.cos(a), s = Math.sin(a);
  const pos = g.attributes.position, uv = g.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    const wx = sl.x + pos.getX(i), wz = sl.z + pos.getZ(i);
    uv.setXY(i, (wx * c + wz * s) / pw, (-wx * s + wz * c) / ph);
  }
  uv.needsUpdate = true;
  return g;
}

// ── Planar reflection ────────────────────────────────────────────────────────────────────────────────────────────
// Polished stone mirrors the room. One reflection is rendered per frame, for the floor of the room the camera stands
// in (walk mode), and fed to that floor's clear coat and specular light in place of the generic environment. The
// other floors, the outside view and phones keep the environment reflection only.

const MIRROR_LOD = 7;
/** Reflections past this distance (metres) are too faint on a floor to be worth drawing. */
const MIRROR_FAR = 60;
const blank = new THREE.DataTexture(new Uint8Array(4), 1, 1);
blank.needsUpdate = true;
/** Frame time (s) above which the reflection is dropped for the session: the GPU cannot keep up. */
const MIRROR_SLOW = 1 / 28;
const mirror = {
  rt: null as THREE.WebGLRenderTarget | null,
  ok: null as boolean | null,
  /** Smoothed frame time while the reflection is drawn, and how many frames went into it. */
  avg: 0, frames: 0,
  cam: new THREE.PerspectiveCamera(),
  uTex: { value: blank as THREE.Texture },
  uMatrix: { value: new THREE.Matrix4() },
  n: new THREE.Vector3(0, 1, 0), at: new THREE.Vector3(), eye: new THREE.Vector3(), view: new THREE.Vector3(),
  look: new THREE.Vector3(), target: new THREE.Vector3(), rot: new THREE.Matrix4(), plane: new THREE.Plane(),
  clip: new THREE.Vector4(), q: new THREE.Vector4(), size: new THREE.Vector2(),
};

/**
 * Track the frame time while the reflection is drawn; when it stays slow (after a settling second), turn the
 * reflection off for the rest of the visit. Hidden tabs and long stalls (tab switch, a picker opening) do not count.
 */
function mirrorPace(delta: number) {
  const m = mirror;
  if (delta > 0.25 || (typeof document !== 'undefined' && document.hidden)) return;
  m.frames++;
  m.avg = m.frames === 1 ? delta : m.avg * 0.97 + delta * 0.03;
  if (m.frames > 90 && m.avg > MIRROR_SLOW) m.ok = false;
}

/** Planar reflections only on a WebGL2 desktop-class GPU (not phones / tablets, not low-core laptops). */
function mirrorAllowed(gl: THREE.WebGLRenderer): boolean {
  if (mirror.ok == null) {
    const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
    const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency ?? 4 : 4;
    mirror.ok = gl.capabilities.isWebGL2 && !coarse && cores > 4 && gl.capabilities.maxTextureSize >= 8192
      && (gl.extensions.has('EXT_color_buffer_float') || gl.extensions.has('EXT_color_buffer_half_float'));
  }
  return mirror.ok;
}

/** Render the scene mirrored in the horizontal plane at height `y` (oblique near plane = the floor), `hide` hidden. */
function renderMirror(gl: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, hide: THREE.Object3D, y: number) {
  const m = mirror, src = camera as THREE.PerspectiveCamera;
  if (!src.isPerspectiveCamera) return false;
  gl.getDrawingBufferSize(m.size);
  // Half the screen, at most 1024 wide: the reflection is blurred by the polish anyway.
  const k = Math.min(0.5, 1024 / m.size.x), w = Math.max(128, Math.round(m.size.x * k)), h = Math.max(128, Math.round(m.size.y * k));
  if (!m.rt) {
    m.rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter });
  } else if (m.rt.width !== w || m.rt.height !== h) m.rt.setSize(w, h);
  m.at.set(0, y, 0);
  m.eye.setFromMatrixPosition(camera.matrixWorld);
  m.view.subVectors(m.at, m.eye);
  if (m.view.dot(m.n) > 0) return false;
  m.view.reflect(m.n).negate().add(m.at);
  m.rot.extractRotation(camera.matrixWorld);
  m.look.set(0, 0, -1).applyMatrix4(m.rot).add(m.eye);
  m.target.subVectors(m.at, m.look).reflect(m.n).negate().add(m.at);
  const cam = m.cam;
  cam.position.copy(m.view);
  cam.up.set(0, 1, 0).applyMatrix4(m.rot).reflect(m.n);
  cam.lookAt(m.target);
  cam.fov = src.fov; cam.aspect = src.aspect; cam.near = src.near; cam.far = Math.min(src.far, MIRROR_FAR);
  cam.updateMatrixWorld();
  cam.updateProjectionMatrix();
  m.uMatrix.value.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(cam.projectionMatrix).multiply(cam.matrixWorldInverse);
  // Oblique near plane on the floor (Lengyel), so nothing under the floor shows in the reflection.
  m.plane.setFromNormalAndCoplanarPoint(m.n, m.at).applyMatrix4(cam.matrixWorldInverse);
  m.clip.set(m.plane.normal.x, m.plane.normal.y, m.plane.normal.z, m.plane.constant);
  const e = cam.projectionMatrix.elements;
  m.q.set((Math.sign(m.clip.x) + e[8]) / e[0], (Math.sign(m.clip.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14]);
  m.clip.multiplyScalar(2 / m.clip.dot(m.q));
  e[2] = m.clip.x; e[6] = m.clip.y; e[10] = m.clip.z + 1; e[14] = m.clip.w;
  const prev = gl.getRenderTarget(), shadows = gl.shadowMap.autoUpdate;
  hide.visible = false;
  gl.shadowMap.autoUpdate = false;
  // Other floors must not have the target bound while it is drawn into (a WebGL feedback loop).
  m.uTex.value = blank;
  gl.setRenderTarget(m.rt);
  if (!gl.autoClear) gl.clear();
  gl.render(scene, cam);
  gl.setRenderTarget(prev);
  m.uTex.value = m.rt.texture;
  gl.shadowMap.autoUpdate = shadows;
  hide.visible = true;
  return true;
}

type FloorMat = THREE.MeshPhysicalMaterial & { userData: { mirrorOn: { value: number } } };

/**
 * Floor material. Polished (marble / granite): a clear coat over the stone, its smoothness a little uneven (polish
 * marks), able to take the planar reflection. Matt (Kota, sandstone, wood): no coat, the stone's own texture as a
 * fine relief.
 */
function floorMaterial(tex: THREE.Texture | null, rough: number, polished: boolean, selected: boolean): FloorMat {
  const m = new THREE.MeshPhysicalMaterial({
    map: tex, vertexColors: true, color: selected ? SELECTED : 0xffffff, metalness: 0,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  }) as FloorMat;
  m.userData.mirrorOn = { value: 0 };
  if (!polished) {
    m.roughness = Math.max(0.5, rough);
    m.bumpMap = tex;
    m.bumpScale = 0.6;
    return m;
  }
  m.roughness = Math.max(0.28, rough * 1.6);
  m.clearcoat = 1;
  m.clearcoatRoughness = Math.min(0.14, rough * 0.55);
  const polish = polishTexture();
  polish.channel = 1;
  m.clearcoatRoughnessMap = polish;
  const on = m.userData.mirrorOn;
  m.onBeforeCompile = sh => {
    sh.uniforms.uMirror = mirror.uTex;
    sh.uniforms.uMirrorMatrix = mirror.uMatrix;
    sh.uniforms.uMirrorOn = on;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform mat4 uMirrorMatrix;\nvarying vec4 vMirrorUv;\nvarying vec2 vTilt;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvMirrorUv = uMirrorMatrix * modelMatrix * vec4( transformed, 1.0 );\nvTilt = objectNormal.xz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D uMirror;\nuniform float uMirrorOn;\nvarying vec4 vMirrorUv;\nvarying vec2 vTilt;')
      // A light stone's own brightness hides a 4 % reflection: the coat reflects a little more on light stone
      // (0.07 on black granite … 0.12 on white marble), taking that light from the stone under it.
      .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\n#ifdef USE_CLEARCOAT\nmaterial.clearcoatF0 = vec3( 0.07 + 0.05 * luminance( diffuseColor.rgb ) );\n#endif')
      .replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>
#if defined( RE_IndirectSpecular )
if ( uMirrorOn > 0.5 ) {
  // The tile's tilt shifts what it mirrors, so the reflection steps at the joints like on a real floor.
  vec2 muv = vMirrorUv.xy / vMirrorUv.w + vTilt * 3.0;
  radiance = mix( radiance, textureLod( uMirror, muv, material.roughness * ${MIRROR_LOD}.0 ).rgb, 0.85 );
  #ifdef USE_CLEARCOAT
  clearcoatRadiance = mix( clearcoatRadiance, textureLod( uMirror, muv, material.clearcoatRoughness * ${MIRROR_LOD}.0 ).rgb, 0.9 );
  #endif
}
#endif`);
  };
  m.customProgramCacheKey = () => 'vastu-stone-mirror';
  return m;
}

const setMirror = (m: FloorMat, on: boolean) => { m.userData.mirrorOn.value = on ? 1 : 0; };

/**
 * A room's stone floor as laid: real tiles of the chosen pattern and size (or one seamless sheet), the joints on a
 * thin sheet above, polished or matt by the stone. Sits just above the slab, which stays for clicks and the edges.
 */
export function LayingOverlay({ sl, y, laying, tex, look, selected = false }: {
  sl: Slab3D; y: number; laying: FloorLaying | null; tex: THREE.Texture | null;
  look: { repeatM: number; rough: number; polished?: boolean }; selected?: boolean;
}) {
  const polished = look.polished ?? look.rough < 0.3;
  const { x, z, w, d } = sl;
  const geo = useMemo(() => floorGeometry({ x, z, w, d }, laying, look.repeatM), [x, z, w, d, laying, look.repeatM]);
  const mat = useMemo(() => floorMaterial(tex, look.rough, polished, selected), [tex, look.rough, polished, selected]);
  const grout = useMemo(() => (laying ? { geo: groutGeometry({ x, z, w, d }, laying), tex: groutTexture(laying) } : null), [x, z, w, d, laying]);
  const mesh = useRef<THREE.Mesh>(null);
  useEffect(() => () => geo.dispose(), [geo]);
  useEffect(() => () => mat.dispose(), [mat]);
  useEffect(() => () => grout?.geo.dispose(), [grout]);
  const top = y + 0.002;
  useFrame(({ gl, scene, camera }, delta) => {
    const p = camera.position, inside = polished && mesh.current != null
      && Math.abs(p.x - x) < w / 2 && Math.abs(p.z - z) < d / 2 && p.y > top + 0.2 && p.y < top + 3.6;
    const on = inside && mirrorAllowed(gl) && renderMirror(gl, scene, camera, mesh.current!, top);
    if (on) mirrorPace(delta);
    setMirror(mat, on);
  });
  return (
    <>
      <mesh ref={mesh} geometry={geo} material={mat} position={[x, top, z]} receiveShadow />
      {grout && (
        <mesh geometry={grout.geo} position={[x, top + 0.0005, z]} receiveShadow renderOrder={1}>
          <meshStandardMaterial map={grout.tex} transparent depthWrite={false} roughness={0.9} polygonOffset polygonOffsetFactor={-3} polygonOffsetUnits={-3} />
        </mesh>
      )}
    </>
  );
}

const PATTERNS: (LayPattern | 'none')[] = ['none', 'straight', 'diagonal', 'brick', 'herringbone'];

/** Pattern, tile size and grout of a room's floor (in the floor stone picker). */
export function LayingControls({ value, onChange }: { value: FloorLaying | null; onChange: (l: FloorLaying | null) => void }) {
  const { t } = useT();
  const cur = value ?? LAYING_DEFAULT;
  const sizeKey = TILE_SIZES.find(z => z.tile[0] === cur.tile[0] && z.tile[1] === cur.tile[1])?.key ?? TILE_SIZES[1].key;
  return (
    <Stack gap={6}>
      <Text size="xs" fw={600}>{t('webVastu.ed.layTitle')}</Text>
      <Select size="xs" allowDeselect={false} value={value ? value.pattern : 'none'}
        data={PATTERNS.map(p => ({ value: p, label: t(`webVastu.ed.lay_${p}` as never) }))}
        onChange={v => onChange(!v || v === 'none' ? null : { ...cur, pattern: v as LayPattern })} />
      {value && (
        <Group gap={6} grow wrap="nowrap">
          <Select size="xs" allowDeselect={false} value={sizeKey} aria-label={t('webVastu.ed.laySize')}
            data={TILE_SIZES.map(z => ({ value: z.key, label: t(`webVastu.ed.laySize_${z.key}` as never) }))}
            onChange={v => { const z = TILE_SIZES.find(s => s.key === v); if (z) onChange({ ...cur, tile: z.tile }); }} />
          <NumberInput size="xs" min={0} max={12} suffix=" mm" value={cur.groutMm} aria-label={t('webVastu.ed.layGrout')}
            onChange={v => typeof v === 'number' && onChange({ ...cur, groutMm: v })} />
          <SegmentedControl size="xs" value={cur.groutTone} onChange={v => onChange({ ...cur, groutTone: v as FloorLaying['groutTone'] })}
            data={[{ value: 'light', label: t('webVastu.ed.layLight') }, { value: 'dark', label: t('webVastu.ed.layDark') }]} />
        </Group>
      )}
    </Stack>
  );
}
