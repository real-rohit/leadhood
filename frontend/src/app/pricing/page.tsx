import type { Metadata } from 'next';
import MarketingPage from '@/components/marketing/MarketingPage';
import { mktFontVars } from '../marketing-fonts';

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_MARKETING_ORIGIN || 'https://leadhood-web.onrender.com'),
  title: 'Leadhood | Pricing',
  description: 'Leadhood plans for Indian MSMEs, with AI credits every month. Start a free trial of the AI employee for WhatsApp, Instagram and Meta ads.',
  alternates: { canonical: '/pricing' },
};

export default function PricingPage() {
  return <MarketingPage fontVars={mktFontVars} page="pricing" />;
}
