'use client';

/**
 * The desktop wallpaper: polished stone made in code. SVG fractal noise → banded alpha (thin contour
 * lines of the noise read as marble veins) → a token colour flooded through them. Every colour is a
 * `--color-desk-*` token, read once from CSS; the SVG is rasterised once by the browser as a CSS
 * background (a data URI), so it costs nothing while things move on top of it.
 */
import { useEffect, useMemo, useState } from 'react';
import type { WallpaperId } from './look';
import { FluidMesh, FluidWallpaper } from './wallpaper/fluid/FluidWallpaper';

type Palette = Record<string, string>;

const TOKENS = [
  'dusk', 'navy', 'navy-mid', 'navy-glow', 'vein', 'vein-bright', 'vein-soft', 'glow-warm',
  'makrana-base', 'makrana-shade', 'makrana-vein', 'makrana-gold',
  'jade-base', 'jade-mid', 'jade-vein', 'sand-base', 'sand-mid', 'sand-vein',
  'galaxy-base', 'galaxy-mid', 'galaxy-fleck',
] as const;

function readPalette(): Palette {
  const css = getComputedStyle(document.documentElement);
  return Object.fromEntries(TOKENS.map((k) => [k, css.getPropertyValue(`--color-desk-${k}`).trim()]));
}

/** Thin vein bands: a spike at a few noise levels (linear table → lines ~1/20 of the range wide). */
const BANDS = '0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0';
const FINE = '0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0.8 0 0 0 0 0 0 0 0 0 0 0 0';

function veinFilter(id: string, freq: string, seed: number, table: string, blur: number) {
  return `<filter id='${id}' x='0' y='0' width='100%' height='100%' color-interpolation-filters='sRGB'>
<feTurbulence type='fractalNoise' baseFrequency='${freq}' numOctaves='5' seed='${seed}'/>
<feColorMatrix type='matrix' values='0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  1 0 0 0 0'/>
<feComponentTransfer><feFuncA type='table' tableValues='${table}'/></feComponentTransfer>
<feGaussianBlur stdDeviation='${blur}'/>
<feComposite in='SourceGraphic' operator='in'/></filter>`;
}

function cloudFilter(id: string, seed: number) {
  return `<filter id='${id}' x='0' y='0' width='100%' height='100%'>
<feTurbulence type='fractalNoise' baseFrequency='0.0022 0.0034' numOctaves='4' seed='${seed}'/>
<feColorMatrix type='matrix' values='0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  1.6 0 0 0 -0.6'/>
<feComposite in='SourceGraphic' operator='in'/></filter>`;
}

function flecks(id: string) {
  return `<filter id='${id}' x='0' y='0' width='100%' height='100%'>
<feTurbulence type='fractalNoise' baseFrequency='0.75' numOctaves='1' seed='3'/>
<feColorMatrix type='matrix' values='0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  9 0 0 0 -6.1'/>
<feComposite in='SourceGraphic' operator='in'/></filter>`;
}

type Recipe = { base: string; mid: string; glowA: string; cloud: string; vein: string; veinFine: string; veinOpacity: number; fineOpacity: number; glowB: string; glowBOpacity: number; vignette: string; flecks?: string };

function recipe(id: WallpaperId, p: Palette): Recipe {
  switch (id) {
    case 'makrana':
      return { base: p['makrana-base'], mid: p['makrana-shade'], glowA: p['makrana-base'], glowB: p['makrana-gold'], cloud: p['makrana-shade'], vein: p['makrana-vein'], veinFine: p['makrana-gold'], veinOpacity: 0.42, fineOpacity: 0.4, glowBOpacity: 0.35, vignette: p['makrana-shade'] };
    case 'jade':
      return { base: p['jade-base'], mid: p['jade-mid'], glowA: p['jade-mid'], glowB: p['glow-warm'], cloud: p['jade-mid'], vein: p['jade-vein'], veinFine: p['vein'], veinOpacity: 0.38, fineOpacity: 0.3, glowBOpacity: 0.6, vignette: p['dusk'] };
    case 'sandstone':
      return { base: p['sand-base'], mid: p['sand-mid'], glowA: p['sand-mid'], glowB: p['glow-warm'], cloud: p['sand-mid'], vein: p['sand-vein'], veinFine: p['vein-bright'], veinOpacity: 0.34, fineOpacity: 0.26, glowBOpacity: 0.7, vignette: p['dusk'] };
    case 'galaxy':
      return { base: p['galaxy-base'], mid: p['galaxy-mid'], glowA: p['galaxy-mid'], glowB: p['navy-glow'], cloud: p['galaxy-mid'], vein: p['vein'], veinFine: p['vein-bright'], veinOpacity: 0.07, fineOpacity: 0.06, glowBOpacity: 0.8, vignette: p['dusk'], flecks: p['galaxy-fleck'] };
    default:
      return { base: p['dusk'], mid: p['navy'], glowA: p['navy-glow'], glowB: p['glow-warm'], cloud: p['navy-mid'], vein: p['vein'], veinFine: p['vein-bright'], veinOpacity: 0.3, fineOpacity: 0.2, glowBOpacity: 0.55, vignette: p['dusk'] };
  }
}

export function wallpaperSvg(id: WallpaperId, p: Palette, blur = 0): string {
  const r = recipe(id, p);
  const W = 1600;
  const H = 1000;
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${W} ${H}' preserveAspectRatio='xMidYMid slice'>
<defs>
<radialGradient id='ga' cx='0.82' cy='0.12' r='0.75'><stop offset='0' stop-color='${r.glowA}'/><stop offset='1' stop-color='${r.glowA}' stop-opacity='0'/></radialGradient>
<radialGradient id='gb' cx='0.14' cy='0.96' r='0.6'><stop offset='0' stop-color='${r.glowB}'/><stop offset='1' stop-color='${r.glowB}' stop-opacity='0'/></radialGradient>
<radialGradient id='vg' cx='0.5' cy='0.45' r='0.85'><stop offset='0.55' stop-color='${r.vignette}' stop-opacity='0'/><stop offset='1' stop-color='${r.vignette}' stop-opacity='0.55'/></radialGradient>
<linearGradient id='lg' x1='0' y1='0' x2='1' y2='1'><stop offset='0' stop-color='${r.base}'/><stop offset='0.55' stop-color='${r.mid}'/><stop offset='1' stop-color='${r.base}'/></linearGradient>
${cloudFilter('cl', 11)}
${veinFilter('v1', '0.0011 0.0042', 7, BANDS, 0.45)}
${veinFilter('v2', '0.0024 0.009', 19, FINE, 0.3)}
${veinFilter('vg1', '0.0011 0.0042', 7, BANDS, 6)}
${r.flecks ? flecks('fl') : ''}
${blur ? `<filter id='bl' x='-5%' y='-5%' width='110%' height='110%'><feGaussianBlur stdDeviation='${blur}'/></filter>` : ''}
</defs>
<g${blur ? " filter='url(#bl)'" : ''}>
<rect width='${W}' height='${H}' fill='url(#lg)'/>
<rect width='${W}' height='${H}' fill='${r.cloud}' filter='url(#cl)' opacity='0.55'/>
<rect width='${W}' height='${H}' fill='url(#ga)' opacity='0.7'/>
<rect width='${W}' height='${H}' fill='url(#gb)' opacity='${r.glowBOpacity}'/>
<g transform='rotate(-24 ${W / 2} ${H / 2}) scale(1.35)' transform-origin='${W / 2} ${H / 2}'>
<rect x='-200' y='-200' width='${W + 400}' height='${H + 400}' fill='${r.vein}' filter='url(#vg1)' opacity='${r.veinOpacity * 0.45}'/>
<rect x='-200' y='-200' width='${W + 400}' height='${H + 400}' fill='${r.vein}' filter='url(#v1)' opacity='${r.veinOpacity}'/>
<rect x='-200' y='-200' width='${W + 400}' height='${H + 400}' fill='${r.veinFine}' filter='url(#v2)' opacity='${r.fineOpacity}'/>
</g>
${r.flecks ? `<rect width='${W}' height='${H}' fill='${r.flecks}' filter='url(#fl)' opacity='0.6'/>` : ''}
<rect width='${W}' height='${H}' fill='url(#vg)'/>
</g>
</svg>`;
  return `url("data:image/svg+xml;utf8,${encodeURIComponent(svg.replace(/\n/g, ''))}")`;
}

/** The wallpaper layer. `thumb` renders a small swatch (preferences picker). */
export function Wallpaper({
  id,
  className = 'vq-wallpaper',
  thumb,
  blur = 0,
  appearance = 'dark',
  paused,
}: {
  id: WallpaperId;
  className?: string;
  thumb?: boolean;
  blur?: number;
  /** Fluid only: its light or dark colours. */
  appearance?: 'light' | 'dark';
  /** Fluid only: something covers the desktop, stop the frames. */
  paused?: boolean;
}) {
  if (id === 'fluid') {
    if (thumb || blur) {
      return (
        <div className={className} data-wallpaper="fluid" data-thumb={thumb ? 'true' : undefined} aria-hidden>
          <FluidMesh appearance={appearance} className={blur ? 'is-veil' : ''} />
        </div>
      );
    }
    return <FluidWallpaper appearance={appearance} paused={paused} className={className} />;
  }
  return <StoneWallpaper id={id} className={className} thumb={thumb} blur={blur} />;
}

function StoneWallpaper({ id, className, thumb, blur }: { id: Exclude<WallpaperId, 'fluid'>; className: string; thumb?: boolean; blur: number }) {
  const [palette, setPalette] = useState<Palette | null>(null);
  useEffect(() => setPalette(readPalette()), []);
  const image = useMemo(() => (palette ? wallpaperSvg(id, palette, blur) : undefined), [id, palette, blur]);
  return <div className={className} data-wallpaper={id} data-thumb={thumb ? 'true' : undefined} style={image ? { backgroundImage: image } : undefined} aria-hidden />;
}
