import React from 'react';
import { interpolate, staticFile, useCurrentFrame } from 'remotion';
import { Background, C, Card, prog, rise } from '../kit';

export const HUNT = 'Dental clinics in Pune with weak websites and low Google ratings';

/** Typing a plain-English hunt, then pressing Start hunt. */
export const TypeHunt: React.FC = () => {
  const frame = useCurrentFrame();
  const chars = Math.floor(interpolate(frame, [24, 24 + HUNT.length * 1.4], [0, HUNT.length], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }));
  const press = prog(frame, 128, 6) - prog(frame, 134, 8);
  const cursorOn = Math.floor(frame / 15) % 2 === 0 || chars < HUNT.length;
  return (
    <Background>
      <div style={{ position: 'absolute', left: 160, right: 160, top: 220 }}>
        <div style={{ ...rise(frame, 0), display: 'flex', alignItems: 'center', gap: 22, marginBottom: 46 }}>
          <img src={staticFile('leadhood-wordmark.svg')} style={{ height: 76, width: 'auto' }} />
        </div>
        <div style={{ ...rise(frame, 6), fontSize: 30, color: C.dim, marginBottom: 18 }}>Who should Leadhood find?</div>
        <Card style={{ ...rise(frame, 10), padding: '34px 40px', borderColor: chars ? C.brand : C.border, boxShadow: chars ? '0 0 0 6px rgba(9,208,239,0.22)' : 'none' }}>
          <span style={{ fontSize: 50, fontWeight: 500 }}>
            {HUNT.slice(0, chars)}
            <span style={{ opacity: cursorOn ? 1 : 0, color: C.brand }}>|</span>
          </span>
        </Card>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 34, ...rise(frame, 20) }}>
          <span style={{ fontSize: 28, color: C.dim }}>Google country: India · Most companies: 15 · Credit budget: 350</span>
          <span
            style={{
              background: C.brand,
              color: C.onBrand,
              fontSize: 34,
              fontWeight: 700,
              padding: '20px 40px',
              borderRadius: 16,
              scale: `${1 - press * 0.06}`,
              opacity: interpolate(frame, [100, 118], [0.45, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }),
            }}
          >
            Start hunt →
          </span>
        </div>
      </div>
    </Background>
  );
};
