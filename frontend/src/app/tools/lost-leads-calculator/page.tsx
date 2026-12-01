import type { Metadata } from 'next';
import { canonical } from '@/lib/marketing-origin';
import { MarketingShell } from '@/components/marketing/TopicPage';
import { LostLeadsTool } from '@/components/marketing/FreeTools';
import { ToolJsonLd } from '@/components/marketing/ToolJsonLd';

const TITLE = 'How much are missed WhatsApp follow-ups costing you?';
const DESCRIPTION =
  'A free calculator: put in your WhatsApp enquiries, close rate and order value to see roughly what enquiries without a follow-up cost you each month.';

export const metadata: Metadata = { title: TITLE, description: DESCRIPTION, alternates: canonical('/tools/lost-leads-calculator') };

export default function Page() {
  return (
    <MarketingShell>
      <ToolJsonLd name={TITLE} description={DESCRIPTION} path="/tools/lost-leads-calculator" />
      <p className="mkt-kicker">Free tool</p>
      <h1 className="mkt-legal-title">What missed follow-ups cost you</h1>
      <p className="mkt-section-lead">
        Most WhatsApp enquiries need a second message before they order. Put in your own numbers to see roughly what the ones nobody followed up
        are worth.
      </p>
      <LostLeadsTool />
    </MarketingShell>
  );
}
