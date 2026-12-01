import { randomBytes } from 'crypto';

/**
 * Forwarding addresses: a customer forwards their own mailbox (Gmail, Google Workspace,
 * Hostinger, Zoho …) to <slug>-<8 hex>@ventaiq.si. The random part makes it unguessable,
 * the slug makes it recognisable in their provider's settings.
 */
export function forwardLocalPart(
  label: string,
  random = randomBytes(4).toString('hex'),
): string {
  const slug =
    (label || 'mail')
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 24)
      .replace(/-+$/g, '') || 'mail';
  return `${slug}-${random.toLowerCase().slice(0, 8)}`;
}

/** True for names shaped like a forwarding address (<slug>-<8 hex>), kept off team mailboxes. */
export function looksLikeForwardLocalPart(local: string): boolean {
  return /-[0-9a-f]{8}$/.test((local || '').toLowerCase());
}

export type ForwardConfirmation = {
  provider: 'gmail' | 'zoho' | 'hostinger' | 'outlook' | 'other';
  code: string | null;
  link: string | null;
  /** the mailbox that will forward to us, when the mail says it (Gmail: "Receive Mail from x@y") */
  sourceAddress: string | null;
  subject: string;
};

const URL_RE = /https?:\/\/[^\s"'<>)]+/gi;

/**
 * The "please confirm forwarding" mail a provider sends to the new forwarding target.
 * Shown to the user in Settings (code + link) instead of becoming a lead.
 */
export function detectForwardConfirmation(mail: {
  fromAddress: string;
  subject?: string | null;
  text?: string | null;
  html?: string | null;
}): ForwardConfirmation | null {
  const from = (mail.fromAddress || '').toLowerCase();
  const subject = (mail.subject || '').trim();
  const body = `${mail.text || ''}\n${(mail.html || '').replace(/<[^>]+>/g, ' ')}`;
  const links = [
    ...new Set(
      (`${mail.text || ''} ${mail.html || ''}`.match(URL_RE) || []).map((u) =>
        u.replace(/&amp;/g, '&'),
      ),
    ),
  ];

  let provider: ForwardConfirmation['provider'] | null = null;
  if (
    from === 'forwarding-noreply@google.com' ||
    /gmail forwarding confirmation/i.test(subject)
  )
    provider = 'gmail';
  else if (
    /@zoho(mail)?\.(com|in|eu)$/.test(from) &&
    /forward/i.test(`${subject} ${body}`)
  )
    provider = 'zoho';
  else if (/hostinger/i.test(from) && /forward/i.test(`${subject} ${body}`))
    provider = 'hostinger';
  else if (
    /@(microsoft|outlook|office365)\.com$/.test(from) &&
    /forward/i.test(subject)
  )
    provider = 'outlook';
  else if (/forward/i.test(subject) && /(confirm|verif)/i.test(subject))
    provider = 'other';
  if (!provider) return null;

  // Gmail puts the code in the subject: "(#123456789) Gmail Forwarding Confirmation …".
  const code =
    /\(#(\d{6,12})\)/.exec(subject)?.[1] ||
    /(?:confirmation|verification)\s*code\s*[:-]?\s*([A-Z0-9]{4,12})/i.exec(
      body,
    )?.[1] ||
    null;
  const preferred =
    links.find((l) =>
      /mail-settings\.google\.com|mail\.google\.com\/mail\/vf/i.test(l),
    ) ||
    links.find((l) => /(confirm|verif|forward)/i.test(l)) ||
    null;
  const sourceAddress =
    /receive mail from\s+([^\s<>]+@[^\s<>]+)/i
      .exec(subject)?.[1]
      ?.toLowerCase() ||
    /([^\s<>]+@[^\s<>]+)\s+has requested to automatically forward mail/i
      .exec(body)?.[1]
      ?.toLowerCase() ||
    null;
  return { provider, code, link: preferred, sourceAddress, subject };
}
