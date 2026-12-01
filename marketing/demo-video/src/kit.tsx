import React from 'react';
import { loadFont } from '@remotion/fonts';
import { AbsoluteFill, Easing, interpolate, staticFile } from 'remotion';

export const FPS = 30;

export const C = {
  bg: '#E7FEFF', // Bubbles
  bg2: '#D2FBFF',
  card: '#FFFFFF',
  border: '#B3F5FD',
  text: '#06303A', // deep teal
  dim: '#4F7880',
  brand: '#09D0EF', // Bright Cyan: fills (buttons, bars, focus)
  brandInk: '#087C8F', // cyan for text on light backgrounds
  brandSoft: 'rgba(9,208,239,0.14)',
  onBrand: '#06303A',
  hot: '#157A3B',
  hotBg: '#DDF7E6',
  warm: '#8A6100',
  warmBg: '#FFF1C2',
  cold: '#5E7F85',
  coldBg: '#EEF6F7',
  red: '#B42318',
  redBg: '#FDE4E1',
};

export const SANS = 'Inter, system-ui, sans-serif';
export const MONO = '"Geist Mono", ui-monospace, monospace';

loadFont({ family: 'Inter', url: staticFile('fonts/inter-latin-wght-normal.woff2'), weight: '100 900' });
loadFont({ family: 'Geist Mono', url: staticFile('fonts/geist-mono-latin-wght-normal.woff2'), weight: '100 900' });

export const EASE = Easing.bezier(0.16, 1, 0.3, 1);

/** 0 → 1 between two frames, eased. */
export const prog = (frame: number, start: number, dur = 18) =>
  interpolate(frame, [start, start + dur], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: EASE });

/** Fade + rise in, starting at `start`. */
export const rise = (frame: number, start: number, dist = 24): React.CSSProperties => {
  const p = prog(frame, start);
  return { opacity: p, translate: `0 ${(1 - p) * dist}px` };
};

export const Background: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <AbsoluteFill
    style={{
      background: `radial-gradient(1200px 700px at 85% -10%, rgba(9,208,239,0.28), transparent 60%), radial-gradient(900px 600px at -10% 110%, rgba(9,208,239,0.14), transparent 60%), ${C.bg}`,
      fontFamily: SANS,
      color: C.text,
    }}
  >
    {children}
  </AbsoluteFill>
);

export const Card: React.FC<{ children: React.ReactNode; style?: React.CSSProperties }> = ({ children, style }) => (
  <div style={{ background: C.card, border: `1px solid ${C.border}`, borderRadius: 22, boxShadow: '0 18px 50px rgba(6,48,58,0.08)', ...style }}>{children}</div>
);

/** A Scrapingdog API name chip. */
export const ApiChip: React.FC<{ name: string; style?: React.CSSProperties }> = ({ name, style }) => (
  <span
    style={{
      display: 'inline-block',
      background: C.brandSoft,
      color: C.brandInk,
      border: '1px solid rgba(9,208,239,0.45)',
      borderRadius: 999,
      padding: '6px 16px',
      fontSize: 22,
      fontWeight: 600,
      whiteSpace: 'nowrap',
      ...style,
    }}
  >
    {name}
  </span>
);

export const scoreColors = (n: number) => (n >= 40 ? [C.hot, C.hotBg] : n >= 25 ? [C.warm, C.warmBg] : [C.cold, C.coldBg]);

export const Score: React.FC<{ value: number; size?: number }> = ({ value, size = 34 }) => {
  const [fg, bg] = scoreColors(value);
  return (
    <div
      style={{
        width: size * 2.3,
        height: size * 1.7,
        borderRadius: 14,
        display: 'grid',
        placeItems: 'center',
        fontWeight: 800,
        fontSize: size,
        color: fg,
        background: bg,
        fontVariantNumeric: 'tabular-nums',
      }}
    >
      {Math.round(value)}
    </div>
  );
};

export const SignalChip: React.FC<{ label: string; pts: number; tone?: 'good' | 'warn' | 'info' | 'bad' }> = ({ label, pts, tone = 'info' }) => {
  const t = { good: [C.hot, C.hotBg], warn: [C.warm, C.warmBg], info: [C.brandInk, C.brandSoft], bad: [C.red, C.redBg] }[tone];
  return (
    <span style={{ background: t[1], color: t[0], borderRadius: 8, padding: '4px 12px', fontSize: 20, fontWeight: 700, letterSpacing: 0.3, whiteSpace: 'nowrap' }}>
      {label.toUpperCase()} +{pts}
    </span>
  );
};

/** Scene eyebrow + title, top left. */
export const Heading: React.FC<{ frame: number; eyebrow: string; title: string }> = ({ frame, eyebrow, title }) => (
  <div style={{ position: 'absolute', left: 120, top: 90 }}>
    <div style={{ ...rise(frame, 0), fontSize: 26, fontWeight: 700, color: C.brandInk, letterSpacing: 2, textTransform: 'uppercase' }}>{eyebrow}</div>
    <div style={{ ...rise(frame, 4), fontSize: 64, fontWeight: 750, letterSpacing: -1.5, marginTop: 10 }}>{title}</div>
  </div>
);
