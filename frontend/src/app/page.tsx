import type { Metadata } from 'next';
import SignedInRedirect from '@/components/marketing/SignedInRedirect';
import LeadhoodLanding from '@/components/leadhood/LeadhoodLanding';

const TITLE = 'Leadhood | Find businesses ready to grow, and show them how';
const DESCRIPTION =
  'An AI agent on Scrapingdog’s live Google data: it finds businesses with real gaps and real momentum, shows what to improve with the proof, and writes openers that offer the fix.';
// Share preview image: marketing/landing-og/og.html → node render.mjs. Bump ?v= when it changes.
const OG_IMAGE = '/marketing/leadhood-og.jpg?v=2026-11-30f';

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_MARKETING_ORIGIN || 'http://localhost:3000'),
  title: TITLE,
  description: DESCRIPTION,
  openGraph: {
    title: TITLE,
    description: DESCRIPTION,
    type: 'website',
    images: [{ url: OG_IMAGE, width: 1200, height: 630, alt: 'Leadhood: find businesses ready to grow, and show them how' }],
  },
  twitter: { card: 'summary_large_image', title: TITLE, description: DESCRIPTION, images: [OG_IMAGE] },
};

export default function Home() {
  return (
    <>
      <SignedInRedirect />
      <LeadhoodLanding />
    </>
  );
}
