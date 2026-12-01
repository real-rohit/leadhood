import type { Metadata } from 'next';
import MarketingPage from '@/components/marketing/MarketingPage';
import { mktFontVars } from '../marketing-fonts';

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_MARKETING_ORIGIN || 'https://leadhood-web.onrender.com'),
  title: 'Leadhood | FAQ',
  description: 'Answers to common questions about Leadhood, the AI employee for Indian MSMEs: credits, control, WhatsApp numbers, languages and teams.',
  alternates: { canonical: '/faq' },
};

export default function FaqPage() {
  return <MarketingPage fontVars={mktFontVars} page="faq" />;
}
