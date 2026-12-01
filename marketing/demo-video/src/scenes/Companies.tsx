import React from 'react';
import { interpolate, useCurrentFrame } from 'remotion';
import { Background, C, Card, Heading, Score, SignalChip, rise } from '../kit';

/** Scores and signals from the live dental hunt (names replaced with letters). */
const ROWS: Array<{ name: string; score: number; signals: Array<[string, number, 'good' | 'warn' | 'info' | 'bad']> }> = [
  { name: 'Clinic A', score: 43, signals: [['weak website', 15, 'warn'], ['not on Google', 10, 'info'], ['not in AI answers', 10, 'info'], ['review complaints', 8, 'bad']] },
  { name: 'Clinic B', score: 35, signals: [['no website', 15, 'warn'], ['not on Google', 10, 'info'], ['not in AI answers', 10, 'info']] },
  { name: 'Clinic C', score: 35, signals: [['weak website', 15, 'warn'], ['not on Google', 10, 'info'], ['not in AI answers', 10, 'info']] },
  { name: 'Clinic D', score: 20, signals: [['not on Google', 10, 'info'], ['not in AI answers', 10, 'info']] },
];

/** Companies ranked by intent; every point is a signal with a source. */
export const Companies: React.FC = () => {
  const frame = useCurrentFrame();
  return (
    <Background>
      <Heading frame={frame} eyebrow="Intent score 0–100" title="Every point is a signal you can click through." />
      <div style={{ position: 'absolute', left: 120, right: 120, top: 300, display: 'flex', flexDirection: 'column', gap: 22 }}>
        {ROWS.map((r, i) => {
          const at = 14 + i * 14;
          const value = interpolate(frame, [at + 6, at + 36], [0, r.score], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
          return (
            <Card key={r.name} style={{ ...rise(frame, at), padding: '26px 34px', display: 'flex', alignItems: 'center', gap: 36 }}>
              <Score value={value} />
              <div style={{ width: 260, fontSize: 38, fontWeight: 700 }}>{r.name}</div>
              <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', flex: 1 }}>
                {r.signals.map(([label, pts, tone], j) => (
                  <span key={label} style={rise(frame, at + 20 + j * 6, 10)}>
                    <SignalChip label={label} pts={pts} tone={tone} />
                  </span>
                ))}
              </div>
            </Card>
          );
        })}
        <div style={{ ...rise(frame, 110), fontSize: 28, color: C.dim, marginTop: 10 }}>
          Scores are computed from Scrapingdog's answers, never by the AI. 15 clinics checked · 87 credits.
        </div>
      </div>
    </Background>
  );
};
