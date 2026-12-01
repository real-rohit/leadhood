import React from 'react';
import { useCurrentFrame } from 'remotion';
import { ApiChip, Background, C, Card, Heading, MONO, prog, rise } from '../kit';

/** Lines from the live dental hunt's step log (business names replaced with letters). */
const STEPS: Array<{ text: string; api: string; thought?: boolean }> = [
  { text: 'Collecting dental clinics in Pune first.', api: '', thought: true },
  { text: 'Google Maps: 15 businesses for "dental clinic Pune"', api: 'Google Maps' },
  { text: 'Google: "best dental clinic in Pune": 0 of 15 in the top results', api: 'Google Search' },
  { text: 'AI Mode: "best dental clinic in Pune": 3 of 15 named or cited', api: 'Google AI Mode' },
  { text: 'Website audit, Clinic A: no meta description, thin home page (14 words)', api: 'Web Scraping' },
  { text: 'Google reviews, Clinic A: 10 read, 2 recent 1–2 star reviews', api: 'Google Maps Reviews' },
  { text: 'Google Jobs, Google News, LinkedIn: size and hiring checked', api: 'Jobs · News · Profile' },
  { text: '12 openers written, waiting for your approval', api: '' },
];
const GAP = 26;

/** The agent plans the Scrapingdog calls; each step streams in. */
export const AgentSteps: React.FC = () => {
  const frame = useCurrentFrame();
  return (
    <Background>
      <Heading frame={frame} eyebrow="The agent hunts" title="One tool per Scrapingdog API. Every step, live." />
      <Card style={{ position: 'absolute', left: 120, right: 120, top: 290, bottom: 90, padding: '34px 44px', overflow: 'hidden' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 22, opacity: prog(frame, 8) }}>
          <span style={{ width: 14, height: 14, borderRadius: 7, background: C.hot, opacity: 0.6 + 0.4 * Math.sin(frame / 4) }} />
          <span style={{ fontSize: 26, color: C.dim, fontWeight: 600 }}>Agent steps · live</span>
        </div>
        {STEPS.map((s, i) => {
          const at = 18 + i * GAP;
          const done = frame > at + GAP - 4;
          return (
            <div key={i} style={{ ...rise(frame, at, 14), display: 'flex', alignItems: 'center', gap: 22, height: 58 }}>
              <span
                style={{
                  width: 30,
                  height: 30,
                  borderRadius: 15,
                  flexShrink: 0,
                  display: 'grid',
                  placeItems: 'center',
                  fontSize: 18,
                  background: s.thought ? C.coldBg : done ? C.hotBg : C.brandSoft,
                  color: s.thought ? C.dim : done ? C.hot : C.brandInk,
                }}
              >
                {s.thought ? '…' : done ? '✓' : '•'}
              </span>
              <span style={{ fontSize: 30, flex: 1, fontStyle: s.thought ? 'italic' : 'normal', color: s.thought ? C.dim : C.text, fontFamily: s.thought ? undefined : MONO, letterSpacing: s.thought ? 0 : -0.5 }}>
                {s.text}
              </span>
              {s.api && <ApiChip name={s.api} />}
            </div>
          );
        })}
      </Card>
    </Background>
  );
};
