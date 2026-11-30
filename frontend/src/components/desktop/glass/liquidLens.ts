'use client';

/**
 * Liquid Glass lens (docs/desktop-os/design-polish.md §7b): real refraction on at most three small
 * surfaces (dock, Quick settings, agent composer). Each gets an SVG filter
 * (feImage displacement map → feDisplacementMap) used as `backdrop-filter: url(#vq-lens-<id>)`.
 *
 * - Chromium only: other engines ignore url() in backdrop-filter, so they keep the blur recipe.
 * - The map is drawn once per size (cached), never per frame. While a surface resizes (dock
 *   magnification) the old map is stretched and the new one is drawn when the size settles.
 * - Off on low-end machines and under `localStorage['vq.glass.lens'] = 'off'` (perf checks).
 * - `<html data-vq-lens>` marks support; a surface gets `data-lens="on"` once its map is ready,
 *   and only then does the CSS switch it to the lens.
 */
import { useEffect, type RefObject } from 'react';
import { desktopMotion } from '@/theme/tokens.generated';

export type LensId = 'dock' | 'cc' | 'composer';

const G = desktopMotion.glass;
const LENS: Record<LensId, { scale: number; bezel: number }> = {
  dock: { scale: G.scaleDock, bezel: G.bezelDock },
  cc: { scale: G.scaleCc, bezel: G.bezelCc },
  composer: { scale: G.scaleComposer, bezel: G.bezelComposer },
};
const SVG_NS = 'http://www.w3.org/2000/svg';
const maps = new Map<string, string>();
let supported: boolean | null = null;

/** Chromium with url() backdrop filters, a capable machine, and not switched off. */
export function lensSupported(): boolean {
  if (supported !== null) return supported;
  if (typeof window === 'undefined') return false;
  let off = false;
  try {
    off = localStorage.getItem('vq.glass.lens') === 'off';
  } catch {
    /* storage blocked: keep the lens */
  }
  const brands = (navigator as Navigator & { userAgentData?: { brands?: Array<{ brand: string }> } }).userAgentData?.brands ?? [];
  const chromium = brands.some((b) => /Chromium/i.test(b.brand));
  const cssOk = typeof CSS !== 'undefined' && CSS.supports('backdrop-filter', 'url(#vq-lens-dock)');
  const strong = (navigator.hardwareConcurrency ?? 8) >= desktopMotion.genie.lowEndCores;
  supported = !off && chromium && cssOk && strong;
  if (supported) document.documentElement.setAttribute('data-vq-lens', '');
  return supported;
}

/**
 * Displacement map for a rounded rectangle: neutral (128,128) in the flat middle; inside the bezel
 * each pixel points back toward the centre along the edge normal, strongest at the rim (a convex
 * lens edge bends the wallpaper behind it inward). R = x shift, G = y shift.
 */
export function lensMap(w: number, h: number, radius: number, bezel: number): string {
  const key = `${w}x${h}r${radius}b${bezel}`;
  const hit = maps.get(key);
  if (hit) return hit;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  if (!ctx) return '';
  const img = ctx.createImageData(w, h);
  const d = img.data;
  const hx = w / 2;
  const hy = h / 2;
  const r = Math.min(radius, hx, hy);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const px = x + 0.5 - hx;
      const py = y + 0.5 - hy;
      const qx = Math.abs(px) - (hx - r);
      const qy = Math.abs(py) - (hy - r);
      let nx = 0;
      let ny = 0;
      let dist: number; // distance inside the edge
      if (qx > 0 && qy > 0) {
        const len = Math.hypot(qx, qy) || 1;
        dist = r - len;
        nx = (qx / len) * Math.sign(px);
        ny = (qy / len) * Math.sign(py);
      } else if (qx > qy) {
        dist = r - qx;
        nx = Math.sign(px);
      } else {
        dist = r - qy;
        ny = Math.sign(py);
      }
      const i = (y * w + x) * 4;
      let mag = 0;
      if (dist >= 0 && dist < bezel) {
        const t = 1 - dist / bezel;
        mag = t * t * (3 - 2 * t); // smooth convex profile, 1 at the rim
      }
      d[i] = Math.round(128 - nx * mag * 127);
      d[i + 1] = Math.round(128 - ny * mag * 127);
      d[i + 2] = 128;
      d[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const url = c.toDataURL('image/png');
  maps.set(key, url);
  return url;
}

function filterFor(id: LensId) {
  let svg = document.getElementById('vq-lens-defs') as SVGSVGElement | null;
  if (!svg) {
    svg = document.createElementNS(SVG_NS, 'svg');
    svg.id = 'vq-lens-defs';
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('width', '0');
    svg.setAttribute('height', '0');
    svg.style.position = 'absolute';
    svg.style.pointerEvents = 'none';
    document.body.appendChild(svg);
  }
  const fid = `vq-lens-${id}`;
  let filter = svg.querySelector<SVGFilterElement>(`#${fid}`);
  if (!filter) {
    filter = document.createElementNS(SVG_NS, 'filter');
    filter.id = fid;
    filter.setAttribute('filterUnits', 'userSpaceOnUse');
    filter.setAttribute('primitiveUnits', 'userSpaceOnUse');
    filter.setAttribute('color-interpolation-filters', 'sRGB');
    filter.setAttribute('x', '0');
    filter.setAttribute('y', '0');
    const image = document.createElementNS(SVG_NS, 'feImage');
    image.setAttribute('x', '0');
    image.setAttribute('y', '0');
    image.setAttribute('preserveAspectRatio', 'none');
    image.setAttribute('result', 'map');
    const disp = document.createElementNS(SVG_NS, 'feDisplacementMap');
    disp.setAttribute('in', 'SourceGraphic');
    disp.setAttribute('in2', 'map');
    disp.setAttribute('scale', String(LENS[id].scale));
    disp.setAttribute('xChannelSelector', 'R');
    disp.setAttribute('yChannelSelector', 'G');
    filter.append(image, disp);
    svg.appendChild(filter);
  }
  return filter;
}

/**
 * Give `ref`'s element the lens while `active`. Sizes come from layout (offsetWidth/Height, so a
 * scale transform does not redraw the map); the radius from its computed style.
 */
export function useLiquidLens(id: LensId, ref: RefObject<HTMLElement | null>, active = true) {
  useEffect(() => {
    const el = ref.current;
    if (!active || !el || !lensSupported()) return;
    const filter = filterFor(id);
    const image = filter.querySelector('feImage')!;
    let settle = 0;
    let drawn = '';
    const size = (w: number, h: number) => {
      for (const n of [filter, image]) {
        n.setAttribute('width', String(w));
        n.setAttribute('height', String(h));
      }
    };
    const draw = () => {
      settle = 0;
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      if (w < 8 || h < 8) return;
      const radius = parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0;
      const key = `${w}x${h}`;
      if (key === drawn) return;
      const url = lensMap(w, h, radius, LENS[id].bezel);
      if (!url) return;
      drawn = key;
      image.setAttribute('href', url);
      size(w, h);
      el.dataset.lens = 'on';
    };
    const ric = typeof window.requestIdleCallback === 'function';
    const idle = (fn: () => void): number => (ric ? window.requestIdleCallback(fn, { timeout: 200 }) : globalThis.setTimeout(fn, 120) as unknown as number);
    const unidle = (h: number) => (ric ? window.cancelIdleCallback(h) : globalThis.clearTimeout(h));
    draw();
    const ro = new ResizeObserver(() => {
      // stretch the current map now, draw the exact one once the size settles
      size(el.offsetWidth, el.offsetHeight);
      if (settle) unidle(settle);
      settle = idle(draw);
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
      if (settle) unidle(settle);
      delete el.dataset.lens;
    };
  }, [id, ref, active]);
}
