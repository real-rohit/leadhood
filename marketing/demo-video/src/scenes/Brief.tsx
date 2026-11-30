import React from 'react';
import { interpolate, useCurrentFrame } from 'remotion';
import { ApiChip, Background, C, Card, Heading, Score, prog, rise } from '../kit';

const OPENER =
  'Since your website currently lacks a contact form and a meta description, I am reaching out to share how we can improve your patient reach.';

const SOURCES: Array<[string, string]> = [
  ['Website audit: no meta description, no main heading, thin home page (14 words)', 'Web Scraping'],
  ['Not in Google’s top 10 for “best dental clinic in Pune”', 'Google Search'],
  ['Missing from Google AI Mode for “best dental clinic in Pune”', 'Google AI Mode'],
  ['2 recent 1–2 star reviews', 'Google Maps Reviews'],
];

/** The research brief and an opener that cites one real signal, then Approve. */
export const Brief: React.FC = () => {
  const frame = useCurrentFrame();
  const chars = Math.floor(interpolate(frame, [70, 70 + OPENER.length * 0.55], [0, OPENER.length], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }));
  const approved = prog(frame, 200, 10);
  const press = prog(frame, 192, 5) - prog(frame, 197, 8);
  return (
    <Background>
      <Heading frame={frame} eyebrow="Research brief" title="An opener that cites what it found." />
      <div style={{ position: 'absolute', left: 120, right: 120, top: 290, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 34 }}>
        <Card style={{ ...rise(frame, 8), padding: '30px 36px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 22, marginBottom: 26 }}>
            <Score value={43} size={30} />
            <span style={{ fontSize: 38, fontWeight: 700 }}>Clinic A</span>
          </div>
          {SOURCES.map(([t, api], i) => (
            <div key={t} style={{ ...rise(frame, 16 + i * 8, 10), display: 'flex', flexDirection: 'column', gap: 8, padding: '14px 0', borderTop: `1px solid ${C.border}` }}>
              <span style={{ fontSize: 26, lineHeight: 1.35 }}>{t}</span>
              <span>
                <ApiChip name={api} style={{ fontSize: 18, padding: '4px 12px' }} />
              </span>
            </div>
          ))}
        </Card>
        <Card style={{ ...rise(frame, 40), padding: '30px 36px', display: 'flex', flexDirection: 'column' }}>
          <div style={{ fontSize: 24, color: C.dim, fontWeight: 600, marginBottom: 18 }}>Clinic A team · opener</div>
          <div style={{ fontSize: 36, lineHeight: 1.45, fontStyle: 'italic', minHeight: 330 }}>
            “{OPENER.slice(0, chars)}
            {chars >= OPENER.length ? '”' : ''}
          </div>
          <div style={{ ...rise(frame, 150, 10), fontSize: 24, color: C.dim, marginTop: 10 }}>
            Cites: Website audit: no meta description… (Web Scraping)
          </div>
          <div style={{ marginTop: 'auto', display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: 26 }}>
            <span
              style={{
                fontSize: 24,
                fontWeight: 700,
                padding: '8px 18px',
                borderRadius: 999,
                background: approved > 0.5 ? C.hotBg : C.coldBg,
                color: approved > 0.5 ? C.hot : C.dim,
              }}
            >
              {approved > 0.5 ? 'APPROVED' : 'WAITING FOR APPROVAL'}
            </span>
            <span
              style={{
                fontSize: 30,
                fontWeight: 700,
                padding: '16px 34px',
                borderRadius: 14,
                background: approved > 0.5 ? C.hotBg : C.brand,
                color: approved > 0.5 ? C.hot : C.onBrand,
                scale: `${1 - press * 0.07}`,
                opacity: prog(frame, 160, 12),
              }}
            >
              {approved > 0.5 ? '✓ Approved' : 'Approve'}
            </span>
          </div>
        </Card>
      </div>
      <div style={{ position: 'absolute', left: 120, bottom: 70, fontSize: 28, color: C.dim, ...rise(frame, 214) }}>
        Nothing is sent until you approve it. Or set Automatic with a daily cap.
      </div>
    </Background>
  );
};
