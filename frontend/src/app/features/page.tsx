import type { Metadata } from 'next';
import MarketingPage from '@/components/marketing/MarketingPage';
import { mktFontVars } from '../marketing-fonts';
import { SKILLS } from '@/components/marketing/sections/employee/skills-data';

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_MARKETING_ORIGIN || 'https://leadhood-web.onrender.com'),
  title: `Leadhood | ${SKILLS.length} skills of your AI employee`,
  description: 'Everything the Leadhood AI employee can do across sales chats, follow-ups, social media, Meta ads, content studio and operations.',
  alternates: { canonical: '/features' },
};

export default function FeaturesPage() {
  return <MarketingPage fontVars={mktFontVars} page="features" />;
}
