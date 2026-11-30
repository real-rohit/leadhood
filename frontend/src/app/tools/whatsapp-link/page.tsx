import type { Metadata } from 'next';
import { canonical } from '@/lib/marketing-origin';
import { MarketingShell } from '@/components/marketing/TopicPage';
import { WhatsAppLinkTool } from '@/components/marketing/FreeTools';
import { ToolJsonLd } from '@/components/marketing/ToolJsonLd';

const TITLE = 'Free WhatsApp link and QR code generator';
const DESCRIPTION =
  'Make a wa.me link and a printable QR code that opens a WhatsApp chat with your business, with your own starting message. Free, no login.';

export const metadata: Metadata = { title: TITLE, description: DESCRIPTION, alternates: canonical('/tools/whatsapp-link') };

export default function Page() {
  return (
    <MarketingShell>
      <ToolJsonLd name={TITLE} description={DESCRIPTION} path="/tools/whatsapp-link" />
      <p className="mkt-kicker">Free tool</p>
      <h1 className="mkt-legal-title">WhatsApp link and QR code</h1>
      <p className="mkt-section-lead">
        Type your number and a starting message. You get a link for your website, Instagram bio or ads, and a QR code to print. Nothing you type
        leaves this page.
      </p>
      <WhatsAppLinkTool />
    </MarketingShell>
  );
}
