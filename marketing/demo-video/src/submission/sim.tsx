import React from 'react';
import { Img, interpolate, staticFile } from 'remotion';
import { C, EASE, MONO } from '../kit';

/**
 * Website-simulation building blocks: a browser and a phone frame around real app screenshots, a
 * camera that zooms into a point of the screenshot, an animated cursor with click pulses, typed text
 * and callouts. Screenshots are 2880×1800 (1440×900 @2x) and the phone one is a Pixel 7 capture.
 */

export const SHOT_W = 2880;
export const SHOT_H = 1800;

export type Key = { f: number; x: number; y: number; s: number };

/** Camera keyframes: x/y = the point of the screenshot (0–1) at the centre, s = zoom. */
export function camera(frame: number, keys: Key[]) {
  if (frame <= keys[0].f) return keys[0];
  for (let i = 1; i < keys.length; i++) {
    const a = keys[i - 1];
    const b = keys[i];
    if (frame <= b.f) {
      const t = interpolate(frame, [a.f, b.f], [0, 1], { easing: EASE, extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
      return { f: frame, x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, s: a.s + (b.s - a.s) * t };
    }
  }
  return keys[keys.length - 1];
}

/** One screenshot shown through a viewport, panned and zoomed by camera keys; crossfades to `next`. */
export const Shot: React.FC<{
  src: string;
  next?: string;
  mix?: number;
  w: number;
  h: number;
  cam: { x: number; y: number; s: number };
  children?: React.ReactNode;
}> = ({ src, next, mix = 0, w, h, cam, children }) => {
  const imgW = w * cam.s;
  const imgH = imgW * (SHOT_H / SHOT_W);
  const left = w / 2 - cam.x * imgW;
  const top = h / 2 - cam.y * imgH;
  const clampLeft = Math.min(0, Math.max(w - imgW, left));
  const clampTop = Math.min(0, Math.max(h - imgH, top));
  const style: React.CSSProperties = { position: 'absolute', left: clampLeft, top: clampTop, width: imgW, height: imgH };
  return (
    <div style={{ position: 'absolute', inset: 0, overflow: 'hidden', background: '#F6FEFF' }}>
      <Img src={staticFile(`shots/${src}`)} style={style} />
      {next && mix > 0 && <Img src={staticFile(`shots/${next}`)} style={{ ...style, opacity: mix }} />}
      {/* Overlays drawn in screenshot space (0–1 coordinates), so they move with the camera. */}
      <div style={{ ...style, pointerEvents: 'none' }}>{children}</div>
    </div>
  );
};

/** A calm browser window around a Shot. */
export const BrowserFrame: React.FC<{ x: number; y: number; w: number; h: number; url: string; children: React.ReactNode; style?: React.CSSProperties }> = ({
  x,
  y,
  w,
  h,
  url,
  children,
  style,
}) => (
  <div
    style={{
      position: 'absolute',
      left: x,
      top: y,
      width: w,
      height: h + 46,
      borderRadius: 18,
      overflow: 'hidden',
      background: '#fff',
      border: `1px solid ${C.border}`,
      boxShadow: '0 40px 90px -24px rgba(14,62,96,.38), 0 10px 26px rgba(14,62,96,.08)',
      ...style,
    }}
  >
    <div style={{ height: 46, display: 'flex', alignItems: 'center', gap: 9, padding: '0 18px', background: '#F3FBFD', borderBottom: '1px solid #E0F4F8' }}>
      {['#FF6B6B', '#FFC94D', '#3DD68C'].map((c) => (
        <span key={c} style={{ width: 13, height: 13, borderRadius: 7, background: c }} />
      ))}
      <span
        style={{
          marginLeft: 22,
          flex: 1,
          maxWidth: 760,
          height: 28,
          borderRadius: 9,
          background: '#fff',
          border: '1px solid #E0F4F8',
          fontSize: 16,
          color: C.dim,
          display: 'flex',
          alignItems: 'center',
          padding: '0 14px',
          fontFamily: MONO,
        }}
      >
        🔒 {url}
      </span>
    </div>
    <div style={{ position: 'relative', width: w, height: h }}>{children}</div>
  </div>
);

/** An Android phone around a phone screenshot (scrolls by `scroll` 0–1). */
export const PhoneFrame: React.FC<{ x: number; y: number; w: number; src: string; scroll?: number; style?: React.CSSProperties }> = ({ x, y, w, src, scroll = 0, style }) => {
  const h = w * 2.06;
  const inner = w - 22;
  const imgH = inner * (2400 / 1080); // Pixel 7 capture is 1080×2400 (412×915 @2.625)
  return (
    <div style={{ position: 'absolute', left: x, top: y, width: w, height: h, borderRadius: w * 0.15, background: '#0B1F30', padding: 11, boxShadow: '0 50px 90px -20px rgba(14,62,96,.55)', ...style }}>
      <div style={{ position: 'relative', width: '100%', height: '100%', borderRadius: w * 0.12, overflow: 'hidden', background: '#fff' }}>
        <Img src={staticFile(`shots/${src}`)} style={{ position: 'absolute', left: 0, top: -(imgH - (h - 22)) * scroll, width: inner }} />
        <div style={{ position: 'absolute', top: 10, left: '50%', translate: '-50% 0', width: w * 0.28, height: 24, borderRadius: 14, background: '#0B1F30' }} />
      </div>
    </div>
  );
};

type CursorKey = { f: number; x: number; y: number; click?: boolean };

/** A cursor moving between points (px in the parent) with a pulse on each click. */
export const Cursor: React.FC<{ frame: number; keys: CursorKey[] }> = ({ frame, keys }) => {
  let x = keys[0].x;
  let y = keys[0].y;
  for (let i = 1; i < keys.length; i++) {
    const a = keys[i - 1];
    const b = keys[i];
    if (frame >= a.f) {
      const t = interpolate(frame, [a.f, b.f], [0, 1], { easing: EASE, extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
      x = a.x + (b.x - a.x) * t;
      y = a.y + (b.y - a.y) * t;
    }
  }
  const visible = interpolate(frame, [keys[0].f - 8, keys[0].f], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  return (
    <>
      {keys
        .filter((k) => k.click)
        .map((k) => {
          const t = frame - k.f;
          if (t < 0 || t > 18) return null;
          const p = t / 18;
          return (
            <div
              key={k.f}
              style={{
                position: 'absolute',
                left: k.x - 30,
                top: k.y - 30,
                width: 60,
                height: 60,
                borderRadius: 30,
                border: `3px solid ${C.brand}`,
                opacity: 1 - p,
                scale: String(0.4 + p * 0.9),
              }}
            />
          );
        })}
      <svg width="34" height="40" viewBox="0 0 24 28" style={{ position: 'absolute', left: x - 4, top: y - 2, opacity: visible, filter: 'drop-shadow(0 4px 6px rgba(0,0,0,.25))' }}>
        <path d="M2 2 L2 22 L7.5 17 L11 25 L14.5 23.5 L11 15.8 L18 15.8 Z" fill="#0B1F30" stroke="#fff" strokeWidth="1.6" strokeLinejoin="round" />
      </svg>
    </>
  );
};

/** A label with a short pointer, e.g. "Tested with /account before it is saved". */
export const Callout: React.FC<{ x: number; y: number; frame: number; at: number; children: React.ReactNode; side?: 'left' | 'right'; style?: React.CSSProperties }> = ({
  x,
  y,
  frame,
  at,
  children,
  side = 'right',
  style,
}) => {
  const p = interpolate(frame, [at, at + 14], [0, 1], { easing: EASE, extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  return (
    <div
      style={{
        position: 'absolute',
        left: x,
        top: y,
        opacity: p,
        translate: `${(1 - p) * (side === 'right' ? 18 : -18)}px 0`,
        background: C.text,
        color: '#fff',
        fontSize: 24,
        fontWeight: 600,
        lineHeight: 1.35,
        padding: '14px 20px',
        borderRadius: 14,
        boxShadow: '0 18px 40px rgba(6,48,58,.3)',
        maxWidth: 520,
        ...style,
      }}
    >
      {children}
    </div>
  );
};

/** Reveals typed text left to right by covering it, with a blinking caret (overlay in screenshot space). */
export const TypeReveal: React.FC<{ frame: number; start: number; dur: number; x: number; y: number; w: number; h: number; bg?: string }> = ({
  frame,
  start,
  dur,
  x,
  y,
  w,
  h,
  bg = '#fff',
}) => {
  const p = interpolate(frame, [start, start + dur], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  const caretOn = Math.floor(frame / 8) % 2 === 0 || p < 1;
  return (
    <div style={{ position: 'absolute', left: `${x * 100}%`, top: `${y * 100}%`, width: `${w * 100}%`, height: `${h * 100}%` }}>
      <div style={{ position: 'absolute', top: 0, bottom: 0, right: 0, width: `${(1 - p) * 100}%`, background: bg }} />
      {caretOn && <div style={{ position: 'absolute', top: '15%', bottom: '15%', left: `${p * 100}%`, width: 3, background: C.brand }} />}
    </div>
  );
};

/** A soft highlight ring around a region of the screenshot (0–1 coordinates). */
export const Ring: React.FC<{ frame: number; at: number; x: number; y: number; w: number; h: number }> = ({ frame, at, x, y, w, h }) => {
  const p = interpolate(frame, [at, at + 12], [0, 1], { easing: EASE, extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  return (
    <div
      style={{
        position: 'absolute',
        left: `${x * 100}%`,
        top: `${y * 100}%`,
        width: `${w * 100}%`,
        height: `${h * 100}%`,
        borderRadius: 14,
        border: `5px solid ${C.brand}`,
        boxShadow: '0 0 0 9999px rgba(6,48,58,0.18)',
        opacity: p,
      }}
    />
  );
};
