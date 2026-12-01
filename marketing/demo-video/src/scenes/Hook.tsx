import React from 'react';
import { useCurrentFrame } from 'remotion';
import { Background, C, prog, rise } from '../kit';

/** "Your next customers are showing buying signals right now." */
export const Hook: React.FC = () => {
  const frame = useCurrentFrame();
  const strike = prog(frame, 70, 20);
  return (
    <Background>
      <div style={{ position: 'absolute', left: 160, right: 160, top: 290 }}>
        <div style={{ ...rise(frame, 4), fontSize: 92, fontWeight: 800, letterSpacing: -2.5, lineHeight: 1.05 }}>
          Some businesses are ready
          <br />
          to grow <span style={{ color: C.brandInk }}>right now.</span>
        </div>
        <div style={{ ...rise(frame, 40), fontSize: 46, color: C.dim, marginTop: 48 }}>
          Most sales teams find them{' '}
          <span style={{ position: 'relative', color: C.text }}>
            by guessing.
            <span style={{ position: 'absolute', left: 0, top: '55%', height: 5, width: `${strike * 100}%`, background: C.red, borderRadius: 3 }} />
          </span>
        </div>
        <div style={{ ...rise(frame, 94), fontSize: 46, marginTop: 18, fontWeight: 700, color: C.hot }}>Leadhood finds them by their gaps, and shows how to fix them.</div>
      </div>
    </Background>
  );
};
