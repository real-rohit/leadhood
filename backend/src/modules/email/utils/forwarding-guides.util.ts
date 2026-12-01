/** Step-by-step forward setup per provider. Same text on the web Settings page and over MCP. */
export type ForwardGuide = {
  provider: string;
  title: string;
  steps: string[];
  note?: string;
};

export function forwardingGuides(forwardAddress: string): ForwardGuide[] {
  const a = forwardAddress;
  return [
    {
      provider: 'gmail',
      title: 'Gmail (personal @gmail.com)',
      steps: [
        'Open Gmail on a computer → ⚙ Settings → See all settings → "Forwarding and POP/IMAP".',
        `Click "Add a forwarding address" and paste ${a}. Click Next → Proceed.`,
        'Gmail sends a confirmation mail to that address. Within a minute the code and the confirm link show up here in Leadhood.',
        'Open the link (or type the code in Gmail), then come back to "Forwarding and POP/IMAP".',
        `Choose "Forward a copy of incoming mail to ${a}" and "keep Gmail's copy in the Inbox". Save Changes.`,
      ],
      note: 'Gmail only forwards mail that arrives after you switch it on.',
    },
    {
      provider: 'google_workspace',
      title: 'Google Workspace (your own domain on Gmail)',
      steps: [
        'Same steps as Gmail, in the mailbox you want in Leadhood (e.g. sales@yourdomain.com).',
        'If "Add a forwarding address" is greyed out: an admin opens admin.google.com → Apps → Google Workspace → Gmail → End User Access → turn on "Automatic forwarding".',
        `For a whole team address, an admin can instead add ${a} as a recipient: Gmail → Routing → Add route (Also deliver to).`,
      ],
    },
    {
      provider: 'hostinger',
      title: 'Hostinger email',
      steps: [
        'hPanel → Emails → pick your domain → Forwarders (Email forwarding) → Create forwarder.',
        `Forward from: your mailbox (e.g. sales@yourdomain.com). Forward to: ${a}. Save.`,
        'Keep "Keep a copy" on if you also read mail in Hostinger webmail.',
        'If Hostinger asks to confirm, the confirmation shows up here in Leadhood.',
      ],
    },
    {
      provider: 'zoho',
      title: 'Zoho Mail',
      steps: [
        'Zoho Mail → ⚙ Settings → Mail Forwarding and POP/IMAP → Mail Forwarding → Add forwarding address.',
        `Enter ${a}. Zoho sends a verification mail — its code/link appears here in Leadhood; enter or open it.`,
        'Switch forwarding on and keep a copy in Zoho.',
      ],
    },
    {
      provider: 'other',
      title: 'Outlook / Microsoft 365 / any other',
      steps: [
        `Find "Forwarding" or "Redirect" in your mail settings and forward to ${a} (keep a copy).`,
        'Outlook.com: Settings → Mail → Forwarding. Microsoft 365 admins may need to allow external forwarding.',
      ],
    },
  ];
}
