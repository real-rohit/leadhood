import localFont from 'next/font/local';

/*
 * Fonts for public org websites (G3.1). Each design style picks its pair through CSS variables
 * in site.module.css. Not preloaded: a browser downloads only the faces its style uses. next/font needs literal
 * options, hence the repetition. Files come from Fontsource npm packages, so the build never
 * downloads from Google (one timed-out font file used to fail the whole build).
 */
const manrope = localFont({
  src: '../../../node_modules/@fontsource-variable/manrope/files/manrope-latin-wght-normal.woff2',
  weight: '200 800',
  display: 'swap',
  preload: false,
  variable: '--site-font-manrope',
});
const jakarta = localFont({
  src: '../../../node_modules/@fontsource-variable/plus-jakarta-sans/files/plus-jakarta-sans-latin-wght-normal.woff2',
  weight: '200 800',
  display: 'swap',
  preload: false,
  variable: '--site-font-jakarta',
});
const archivo = localFont({
  src: '../../../node_modules/@fontsource-variable/archivo/files/archivo-latin-wght-normal.woff2',
  weight: '100 900',
  display: 'swap',
  preload: false,
  variable: '--site-font-archivo',
});
const playfair = localFont({
  src: '../../../node_modules/@fontsource-variable/playfair-display/files/playfair-display-latin-wght-normal.woff2',
  weight: '400 900',
  display: 'swap',
  preload: false,
  adjustFontFallback: 'Times New Roman',
  variable: '--site-font-playfair',
});
const poppins = localFont({
  src: [
    { path: '../../../node_modules/@fontsource/poppins/files/poppins-latin-400-normal.woff2', weight: '400' },
    { path: '../../../node_modules/@fontsource/poppins/files/poppins-latin-600-normal.woff2', weight: '600' },
    { path: '../../../node_modules/@fontsource/poppins/files/poppins-latin-700-normal.woff2', weight: '700' },
  ],
  display: 'swap',
  preload: false,
  variable: '--site-font-poppins',
});
const cormorant = localFont({
  src: '../../../node_modules/@fontsource-variable/cormorant-garamond/files/cormorant-garamond-latin-wght-normal.woff2',
  weight: '300 700',
  display: 'swap',
  preload: false,
  adjustFontFallback: 'Times New Roman',
  variable: '--site-font-cormorant',
});
const grotesk = localFont({
  src: '../../../node_modules/@fontsource-variable/space-grotesk/files/space-grotesk-latin-wght-normal.woff2',
  weight: '300 700',
  display: 'swap',
  preload: false,
  variable: '--site-font-grotesk',
});
const dmSerif = localFont({
  src: '../../../node_modules/@fontsource/dm-serif-display/files/dm-serif-display-latin-400-normal.woff2',
  weight: '400',
  display: 'swap',
  preload: false,
  adjustFontFallback: 'Times New Roman',
  variable: '--site-font-dmserif',
});
const oswald = localFont({
  src: '../../../node_modules/@fontsource-variable/oswald/files/oswald-latin-wght-normal.woff2',
  weight: '200 700',
  display: 'swap',
  preload: false,
  variable: '--site-font-oswald',
});

export const siteFontVars = [
  manrope,
  jakarta,
  archivo,
  playfair,
  poppins,
  cormorant,
  grotesk,
  dmSerif,
  oswald,
]
  .map((f) => f.variable)
  .join(' ');
