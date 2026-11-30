import localFont from 'next/font/local';

/*
 * Marketing fonts (homepage + /privacy). Latin text uses the design-token fonts loaded in
 * app/layout.tsx (Fraunces headings, Inter body). This adds the Hindi face only; marketing.css
 * reads it through --mkt-font-display / --mkt-font-body.
 */
/** Hindi. Not preloaded: only downloaded when Devanagari glyphs render. */
export const mktDeva = localFont({
  src: '../../node_modules/@fontsource-variable/noto-sans-devanagari/files/noto-sans-devanagari-devanagari-wght-normal.woff2',
  weight: '100 900',
  variable: '--font-mkt-deva',
  display: 'swap',
  preload: false,
});

export const mktFontVars = mktDeva.variable;
