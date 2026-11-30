'use client';

import React, { useEffect, useId, useState } from 'react';
import { palette } from '@/theme/tokens.generated';
import { artFor, type TileHue } from './specs';
import { GLYPHS } from './glyphs';

/** The superellipse (n = 5) of every tile, on a 100 × 100 box (same curve as the CSS mask). */
export const SQUIRCLE =
  'M100 50L99.9 68.8L99.7 74.8L99.3 79.1L98.8 82.6L98.1 85.4L97.2 87.9L96.2 90L94.9 91.9L93.5 93.5L91.9 94.9L90 96.2L87.9 97.2L85.4 98.1L82.6 98.8L79.1 99.3L74.8 99.7L68.8 99.9L50 100L31.2 99.9L25.2 99.7L20.9 99.3L17.4 98.8L14.6 98.1L12.1 97.2L10 96.2L8.1 94.9L6.5 93.5L5.1 91.9L3.8 90L2.8 87.9L1.9 85.4L1.2 82.6L0.7 79.1L0.3 74.8L0.1 68.8L0 50L0.1 31.2L0.3 25.2L0.7 20.9L1.2 17.4L1.9 14.6L2.8 12.1L3.8 10L5.1 8.1L6.5 6.5L8.1 5.1L10 3.8L12.1 2.8L14.6 1.9L17.4 1.2L20.9 0.7L25.2 0.3L31.2 0.1L50 0L68.8 0.1L74.8 0.3L79.1 0.7L82.6 1.2L85.4 1.9L87.9 2.8L90 3.8L91.9 5.1L93.5 6.5L94.9 8.1L96.2 10L97.2 12.1L98.1 14.6L98.8 17.4L99.3 20.9L99.7 25.2L99.9 31.2Z';

/** One appearance of a tile: gradient top → bottom, the glyph colour, a faint hue wash, the bezel line. */
type Face = { top: string; bottom: string; glyph: string; wash: string; bezel?: string };

/**
 * The tile's material. `tinted`: the hue in a quiet two-step gradient. `jewel`: deep jewel tones,
 * champagne glyph and a fine gold bezel. `porcelain`: white porcelain tiles, the hue in the glyph.
 * `glass`: the hue under a frosted glass plate that holds the glyph.
 */
export type ArtLook = 'tinted' | 'jewel' | 'porcelain' | 'glass';
export const ART_LOOKS: ArtLook[] = ['tinted', 'jewel', 'porcelain', 'glass'];
export const DEFAULT_ART_LOOK: ArtLook = 'porcelain';

/** Dark appearance: every tile is the same warm graphite, the glyph carries the app's hue. */
const graphite = { top: palette.ink[7], bottom: palette.ink[9] };

/**
 * Light: the hue as a deep, narrow gradient (two steps apart, so tiles stay quiet side by side) with
 * a porcelain glyph. Dark: graphite with a tinted glyph, the way the system's dark icons look.
 */
/** The ramp an app's hue maps to (neutral tiles get a ramp too, for the looks that need one). */
const rampOf = (hue: TileHue) => (hue === 'stoneLight' ? palette.navy : hue === 'slate' ? palette.stone : palette[hue]);

function facesOf(hue: TileHue, id: string, look: ArtLook): { light: Face; dark: Face } {
  const porcelain = palette.stone[0];
  const d0 = WARM.has(hue) ? 1 : 0;
  if (look === 'jewel') {
    const r = hue === 'ink' ? palette.ink : rampOf(hue);
    const top = Math.min(7 + d0, 8);
    const face: Face = { top: r[top], bottom: r[9], glyph: palette.gold[1], wash: r[6], bezel: palette.gold[3] };
    return { light: face, dark: face };
  }
  if (look === 'porcelain') {
    const r = hue === 'ink' ? palette.ink : rampOf(hue);
    // neutral apps (slate, ink) need a deeper ink to hold on porcelain, and gold on graphite
    const lightGlyph = id === 'agent' ? palette.gold[6] : hue === 'slate' ? palette.stone[8] : hue === 'ink' ? palette.ink[7] : r[6 + d0];
    const darkGlyph = id === 'agent' ? palette.gold[2] : hue === 'slate' ? palette.stone[2] : hue === 'ink' ? palette.gold[3] : r[2];
    return {
      light: { top: palette.stone[0], bottom: palette.stone[2], glyph: lightGlyph, wash: palette.stone[0], bezel: palette.stone[4] },
      dark: { ...graphite, glyph: darkGlyph, wash: r[6], bezel: palette.stone[6] },
    };
  }
  if (look === 'glass') {
    const r = hue === 'ink' ? palette.ink : rampOf(hue);
    return {
      light: { top: r[4 + d0], bottom: r[6 + d0], glyph: id === 'agent' ? palette.gold[1] : porcelain, wash: r[3] },
      dark: { top: r[6], bottom: r[8], glyph: id === 'agent' ? palette.gold[2] : palette.stone[1], wash: r[5] },
    };
  }
  if (hue === 'stoneLight')
    return {
      light: { top: palette.stone[0], bottom: palette.stone[2], glyph: palette.navy[6], wash: palette.stone[0] },
      dark: { ...graphite, glyph: palette.stone[1], wash: palette.stone[6] },
    };
  if (hue === 'slate')
    return {
      light: { top: palette.stone[7], bottom: palette.stone[9], glyph: porcelain, wash: palette.stone[6] },
      dark: { ...graphite, glyph: palette.stone[3], wash: palette.stone[7] },
    };
  if (hue === 'ink')
    return {
      light: { top: palette.ink[6], bottom: palette.ink[9], glyph: palette.gold[3], wash: palette.ink[5] },
      dark: { ...graphite, glyph: palette.gold[3], wash: palette.ink[5] },
    };
  const r = palette[hue];
  // the Agent's sparkle is gold on its navy tile, in both appearances
  const accent = id === 'agent' ? palette.gold[2] : null;
  // the yellow-to-green ramps are lighter at the same step: one step deeper evens the set out
  const d = WARM.has(hue) ? 1 : 0;
  return {
    light: { top: r[5 + d], bottom: r[7 + d], glyph: accent ?? porcelain, wash: r[4 + d] },
    dark: { ...graphite, glyph: accent ?? r[2], wash: r[6] },
  };
}

const WARM = new Set<TileHue>(['gold', 'ochre', 'olive', 'brass']);

/** Stroke on the 24 px grid: a touch heavier when the tile is small, so the glyph never goes hairline. */
const strokeFor = (size?: number) => (size && size <= 24 ? 2 : size && size <= 40 ? 1.8 : 1.6);

/**
 * One Desktop app icon: a superellipse tile in a quiet two-step gradient, a soft top light, a 1px
 * inner rim, and a crisp line glyph. Both appearances live in CSS variables on the element
 * (`--art-*-l` / `--art-*-d`); desktop.css picks one from `.vq-desk[data-appearance]`. Self-contained,
 * so it looks the same in the dock, the Launchpad, a window title, a menu and the phone tab bar.
 * `children` (optional) replaces the glyph, for apps whose symbol the user picks (custom dashboards).
 */
export function AppArt({
  id,
  size,
  children,
  dashboardIcon,
  look = DEFAULT_ART_LOOK,
}: {
  id: string;
  size?: number;
  children?: React.ReactNode;
  dashboardIcon?: string | null;
  look?: ArtLook;
}) {
  const spec = artFor(id, dashboardIcon);
  const uid = `vqa${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const [today, setToday] = useState<number | null>(null);
  const isCalendar = spec.sym === 'calendar';
  useEffect(() => {
    if (isCalendar) setToday(new Date().getDate());
  }, [isCalendar]);

  const { light, dark } = facesOf(spec.hue, id, look);
  const Glyph = GLYPHS[spec.sym] ?? GLYPHS.window;
  const vars = {
    '--art-top-l': light.top,
    '--art-bottom-l': light.bottom,
    '--art-glyph-l': light.glyph,
    '--art-wash-l': light.wash,
    '--art-top-d': dark.top,
    '--art-bottom-d': dark.bottom,
    '--art-glyph-d': dark.glyph,
    '--art-wash-d': dark.wash,
    '--art-bezel-l': light.bezel ?? 'transparent',
    '--art-bezel-d': dark.bezel ?? 'transparent',
    ...(size ? { width: size, height: size } : {}),
  } as React.CSSProperties;
  const stop = (v: string, opacity?: number) => ({ stopColor: `var(${v})`, ...(opacity !== undefined ? { stopOpacity: opacity } : {}) });

  return (
    <span className="vq-art" data-art={spec.sym} data-look={look} style={vars}>
      <svg viewBox="0 0 100 100" aria-hidden focusable="false">
        <defs>
          <clipPath id={`${uid}clip`}>
            <path d={SQUIRCLE} />
          </clipPath>
          <linearGradient id={`${uid}tile`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" style={stop('--art-top')} />
            <stop offset="1" style={stop('--art-bottom')} />
          </linearGradient>
          {/* the hue, faintly, pooled at the top: keeps graphite tiles from reading as identical */}
          <radialGradient id={`${uid}wash`} cx="0.5" cy="0" r="0.9">
            <stop offset="0" style={stop('--art-wash', 0.34)} />
            <stop offset="1" style={stop('--art-wash', 0)} />
          </radialGradient>
          {/* soft top light (no specular hotspot) */}
          <linearGradient id={`${uid}light`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" style={stop('--art-sheen', 0.22)} />
            <stop offset="0.5" style={stop('--art-sheen', 0)} />
          </linearGradient>
          {/* 1px inner rim: lit at the top, a shade at the bottom */}
          <linearGradient id={`${uid}rim`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" style={stop('--art-sheen', 0.42)} />
            <stop offset="0.45" style={stop('--art-sheen', 0.06)} />
            <stop offset="0.8" style={stop('--art-shade', 0)} />
            <stop offset="1" style={stop('--art-shade', 0.28)} />
          </linearGradient>
          <filter id={`${uid}drop`} x="-20%" y="-20%" width="140%" height="150%" colorInterpolationFilters="sRGB">
            <feDropShadow dx="0" dy="1.2" stdDeviation="1.1" style={{ floodColor: 'var(--art-shade)', floodOpacity: 0.32 }} />
          </filter>
        </defs>
        <g clipPath={`url(#${uid}clip)`}>
          <rect width="100" height="100" fill={`url(#${uid}tile)`} />
          <rect width="100" height="100" fill={`url(#${uid}wash)`} />
          <rect width="100" height="100" fill={`url(#${uid}light)`} />
          {look === 'glass' ? (
            // the frosted plate: a smaller squircle of white glass with a lit top edge
            <g transform="translate(17 17) scale(0.66)">
              <path d={SQUIRCLE} className="vq-art__plate" />
              <path d={SQUIRCLE} fill="none" stroke={`url(#${uid}rim)`} strokeWidth="2.4" />
            </g>
          ) : null}
          {look === 'jewel' || look === 'porcelain' ? (
            // a fine bezel line just inside the edge
            <path d={SQUIRCLE} transform="translate(5 5) scale(0.9)" fill="none" className="vq-art__bezel" />
          ) : null}
          {children ? null : (
            <g className="vq-art__sym" filter={`url(#${uid}drop)`}>
              <Glyph x={24} y={24} width={52} height={52} stroke={strokeFor(size)} />
              {isCalendar && today !== null ? (
                <text x="50" y="65" textAnchor="middle" className="vq-art__date">
                  {today}
                </text>
              ) : null}
            </g>
          )}
          <path d={SQUIRCLE} fill="none" stroke={`url(#${uid}rim)`} strokeWidth="2.2" />
        </g>
      </svg>
      {children ? <span className="vq-art__glyph">{children}</span> : null}
    </span>
  );
}
