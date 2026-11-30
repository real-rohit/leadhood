import React from 'react';
import { interpolate, useCurrentFrame } from 'remotion';
import { Background, C, Card, Heading, prog, rise } from '../kit';

/** Credits per Scrapingdog API across the three live demo hunts (Leadhood's usage panel, 2026-11-30). */
const BARS: Array<[string, number]> = [
  ['Google News', 125],
  ['Google Jobs', 100],
  ['Google Search', 75],
  ['Google Maps', 55],
  ['Company Profile', 50],
  ['Maps Reviews', 45],
  ['Google AI Mode', 40],
  ['Web Scraping', 13],
];
const MAX = 125;

/** Every credit counted per API, answers cached, and monitors that keep watching. */
export const Usage: React.FC = () => {
  const frame = useCurrentFrame();
  return (
    <Background>
      <Heading frame={frame} eyebrow="Scrapingdog usage" title="Every credit counted. Nothing paid for twice." />
      <div style={{ position: 'absolute', left: 120, right: 120, top: 290, display: 'grid', gridTemplateColumns: '1.35fr 1fr', gap: 34 }}>
        <Card style={{ ...rise(frame, 8), padding: '30px 36px' }}>
          {BARS.map(([name, credits], i) => {
            const w = interpolate(frame, [14 + i * 5, 44 + i * 5], [0, credits / MAX], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
            return (
              <div key={name} style={{ display: 'flex', alignItems: 'center', gap: 20, height: 56 }}>
                <span style={{ width: 250, fontSize: 26, color: C.dim }}>{name}</span>
                <div style={{ flex: 1, height: 22, background: C.coldBg, borderRadius: 11, overflow: 'hidden' }}>
                  <div style={{ width: `${w * 100}%`, height: '100%', background: C.brand, borderRadius: 11 }} />
                </div>
                <span style={{ width: 70, textAlign: 'right', fontSize: 26, fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{Math.round(w * MAX)}</span>
              </div>
            );
          })}
        </Card>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
          {[
            ['3 hunts · 45 companies', 'about 11 credits per company'],
            ['503 credits', 'about 1% of a 50,000-credit plan'],
            ['Cached answers', 'the same question is never paid for twice'],
          ].map(([big, small], i) => (
            <Card key={big} style={{ ...rise(frame, 40 + i * 10), padding: '24px 30px' }}>
              <div style={{ fontSize: 40, fontWeight: 750 }}>{big}</div>
              <div style={{ fontSize: 26, color: C.dim, marginTop: 6 }}>{small}</div>
            </Card>
          ))}
          <Card style={{ ...rise(frame, 90), padding: '24px 30px', borderColor: C.brand }}>
            <div style={{ fontSize: 26, color: C.brandInk, fontWeight: 700, letterSpacing: 1.5 }}>MONITOR</div>
            <div style={{ fontSize: 32, fontWeight: 650, marginTop: 6 }}>Re-runs every 24 h</div>
            <div style={{ fontSize: 26, color: C.dim, marginTop: 4 }}>
              New company above your score → in-app alert + email
            </div>
            <div style={{ marginTop: 12, height: 6, background: C.coldBg, borderRadius: 3, overflow: 'hidden' }}>
              <div style={{ width: `${prog(frame, 100, 90) * 100}%`, height: '100%', background: C.hot }} />
            </div>
          </Card>
        </div>
      </div>
    </Background>
  );
};
