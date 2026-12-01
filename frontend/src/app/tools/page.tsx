import type { Metadata } from 'next';
import Link from 'next/link';
import { canonical } from '@/lib/marketing-origin';
import { MarketingShell } from '@/components/marketing/TopicPage';
import { FREE_TOOLS } from '@/lib/marketing-pages';

export const metadata: Metadata = {
  title: 'Free tools for selling on WhatsApp',
  description: 'Free tools for small businesses that sell on WhatsApp: a WhatsApp link and QR code generator and a missed follow-up calculator.',
  alternates: canonical('/tools'),
};

export default function Page() {
  return (
    <MarketingShell>
      <p className="mkt-kicker">Free tools</p>
      <h1 className="mkt-legal-title">Free tools for selling on WhatsApp</h1>
      <p className="mkt-section-lead">No login, and nothing you type is sent anywhere.</p>
      {FREE_TOOLS.map((tool) => (
        <section key={tool.path} className="mkt-legal-section">
          <h2>
            <Link href={tool.path}>{tool.name}</Link>
          </h2>
          <p>{tool.text}</p>
        </section>
      ))}
    </MarketingShell>
  );
}
