import type { Metadata } from 'next';
import MarketingPage from '@/components/marketing/MarketingPage';
import { mktFontVars } from '../marketing-fonts';

export const metadata: Metadata = {
  metadataBase: new URL('https://app.ventaiq.ai'),
  title: 'Leadhood | A day at work with your AI employee',
  description: 'One night of the Leadhood AI employee: WhatsApp replies at 11:40 pm, a proforma by midnight, an expensive ad paused at 2 am and your morning brief at 8 am.',
  alternates: { canonical: '/how-it-works' },
};

export default function HowItWorksPage() {
  return <MarketingPage fontVars={mktFontVars} page="how" />;
}
