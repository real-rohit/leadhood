import type { Metadata } from 'next';
import { canonical } from '@/lib/marketing-origin';
import { TopicHub } from '@/components/marketing/TopicPage';

export const metadata: Metadata = {
  title: 'Leadhood for your industry',
  description: 'How stone and marble, granite, tiles, manufacturing and wholesale businesses use Leadhood to sell on WhatsApp.',
  alternates: canonical('/industries'),
};

export default function Page() {
  return <TopicHub kind="industries" title="Leadhood for your industry" lead="How businesses in different trades use Leadhood to answer WhatsApp enquiries faster and follow up every one." />;
}
