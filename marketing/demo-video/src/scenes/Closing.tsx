import React from 'react';
import { staticFile, useCurrentFrame } from 'remotion';
import { ApiChip, Background, C, rise } from '../kit';

const APIS = [
  'Google Maps',
  'Google Maps Reviews',
  'Google Search',
  'Google AI Overview',
  'Google AI Mode',
  'Google Jobs',
  'Google News',
  'Company Profile',
  'Web Scraping',
];

/** Logo, tagline, the nine Scrapingdog APIs a hunt uses. */
export const Closing: React.FC = () => {
  const frame = useCurrentFrame();
  return (
    <Background>
      <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 34 }}>
        <div style={{ ...rise(frame, 0), display: 'flex', alignItems: 'center', gap: 26 }}>
          <img src={staticFile('leadhood-wordmark.svg')} style={{ height: 130, width: 'auto' }} />
        </div>
        <div style={{ ...rise(frame, 10), fontSize: 50, color: C.dim, textAlign: 'center' }}>Find businesses ready to grow — and show them how.</div>
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: 14, maxWidth: 1400, marginTop: 20 }}>
          {APIS.map((a, i) => (
            <span key={a} style={rise(frame, 24 + i * 4, 12)}>
              <ApiChip name={a} style={{ fontSize: 26, padding: '8px 20px' }} />
            </span>
          ))}
        </div>
        <div style={{ ...rise(frame, 80), fontSize: 30, color: C.dim, marginTop: 24 }}>
          Built on <span style={{ color: C.brandInk, fontWeight: 700 }}>Scrapingdog</span> · agent on Gemini or Claude · runs on a Scrapingdog key alone
        </div>
      </div>
    </Background>
  );
};
