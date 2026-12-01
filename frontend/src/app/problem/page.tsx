import type { Metadata } from 'next';
import MarketingPage from '@/components/marketing/MarketingPage';
import { mktFontVars } from '../marketing-fonts';

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_MARKETING_ORIGIN || 'https://leadhood-web.onrender.com'),
  title: 'Leadhood | Why Leadhood',
  description: 'A CRM waits for your team to type. Leadhood is an AI employee that does the work on WhatsApp, Instagram and Meta ads, and you decide how much it may do on its own.',
  alternates: { canonical: '/problem' },
};

export default function ProblemPage() {
  return <MarketingPage fontVars={mktFontVars} page="problem" />;
}
