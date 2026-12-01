import type { Metadata, Viewport } from 'next';
import localFont from 'next/font/local';
import '@mantine/core/styles.css';
import '@mantine/notifications/styles.css';
import './globals.css';
import { ColorSchemeScript } from '@mantine/core';
import Providers from '@/providers';
import { color } from '@/theme/tokens.generated';

// Fonts ship in npm packages (Fontsource), not fetched from Google at build time: a single
// timed-out Google download used to fail the whole Turbopack build.
const inter = localFont({
  variable: '--font-inter',
  src: '../../node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2',
  weight: '100 900',
  display: 'swap',
});

const fraunces = localFont({
  variable: '--font-fraunces',
  src: '../../node_modules/@fontsource-variable/fraunces/files/fraunces-latin-wght-normal.woff2',
  weight: '100 900',
  display: 'swap',
  adjustFontFallback: 'Times New Roman',
});

// Monospace for ff="monospace" (ids, keys, numbers in tables).
const mono = localFont({
  variable: '--font-mono',
  src: '../../node_modules/@fontsource-variable/geist-mono/files/geist-mono-latin-wght-normal.woff2',
  weight: '100 900',
  display: 'swap',
  adjustFontFallback: false,
});

export const metadata: Metadata = {
  title: {
    default: 'Leadhood | Find businesses ready to grow, and show them how',
    template: '%s | Leadhood',
  },
  description:
    'Leadhood hunts live Google data through Scrapingdog and scores every company by real buying signals: hiring, funding, weak websites, missing from Google and AI answers.',
  applicationName: 'Leadhood',
  // Declared here (not as app/icon.png files) so org websites can still set their own logo:
  // file-based icons would override every page's `icons`.
  icons: {
    icon: [
      { url: '/brand/leadhood-logo.svg', type: 'image/svg+xml' },
      { url: '/icons/icon-192-transparent.png', type: 'image/png', sizes: '192x192' },
    ],
    apple: [{ url: '/icons/apple-touch-icon.png', sizes: '180x180' }],
  },
  manifest: '/manifest.webmanifest',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 5,
  userScalable: true,
  viewportFit: 'cover',
  themeColor: color.brand.logoBg,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${inter.variable} ${fraunces.variable} ${mono.variable}`}
      suppressHydrationWarning
    >
      <head>
        <ColorSchemeScript forceColorScheme="light" />
        {/* Desktop mode: paint the wallpaper colour before React runs (no white flash on reload). */}
        <script
          dangerouslySetInnerHTML={{
            __html: `try{var v=localStorage.getItem('vq.desktop.paint');if(v&&/^var\\(--color-desk-[a-z-]+\\)$/.test(v)&&location.pathname.indexOf('/dashboard')===0){var r=document.documentElement;r.style.setProperty('--vq-first-paint',v);r.setAttribute('data-vq-desk-paint',/makrana|light/.test(v)?'light':'dark')}}catch(e){}`,
          }}
        />
      </head>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}

