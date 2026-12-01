import { createPrivateKey } from 'crypto';
import { normalizeEmailAddress } from './email-address.util.js';

/** Where a domain stands in Amazon SES (kept in email_domains.ses_status). */
export type SesIdentityState =
  | 'off' // SES not configured on this server
  | 'not_created'
  | 'pending'
  | 'verified'
  | 'failed'
  | 'error';

export type SesStatus = {
  state: SesIdentityState;
  /** SES DKIM status: NOT_STARTED | PENDING | SUCCESS | FAILED | TEMPORARY_FAILURE */
  dkim: string | null;
  /** Custom MAIL FROM status: PENDING | SUCCESS | FAILED | TEMPORARY_FAILURE */
  mailFrom: string | null;
  mailFromDomain: string | null;
  verifiedForSending: boolean;
  error?: string | null;
  syncedAt: string;
};

/**
 * Our DKIM key (PKCS#8 PEM) → what SES BYODKIM takes: the base64 of the RSA key, no PEM lines.
 * PKCS#1 is the form the SES docs show (`openssl genrsa`), so convert to that.
 */
export function sesDkimPrivateKey(pem: string): string {
  return createPrivateKey(pem)
    .export({ type: 'pkcs1', format: 'der' })
    .toString('base64');
}

export function sesMailFromDomain(domain: string, subdomain: string): string {
  return `${subdomain}.${domain}`;
}

/** SES GetEmailIdentity response → our status. */
export function sesStatusFromIdentity(
  res: {
    VerifiedForSendingStatus?: boolean;
    DkimAttributes?: { Status?: string } | undefined;
    MailFromAttributes?: {
      MailFromDomain?: string;
      MailFromDomainStatus?: string;
    };
  } | null,
  now = new Date(),
): SesStatus {
  if (!res) {
    return {
      state: 'not_created',
      dkim: null,
      mailFrom: null,
      mailFromDomain: null,
      verifiedForSending: false,
      syncedAt: now.toISOString(),
    };
  }
  const dkim = res.DkimAttributes?.Status || null;
  const verified = !!res.VerifiedForSendingStatus;
  return {
    state: verified ? 'verified' : dkim === 'FAILED' ? 'failed' : 'pending',
    dkim,
    mailFrom: res.MailFromAttributes?.MailFromDomainStatus || null,
    mailFromDomain: res.MailFromAttributes?.MailFromDomain || null,
    verifiedForSending: verified,
    syncedAt: now.toISOString(),
  };
}

/** DNS records SES needs on top of the DKIM TXT we already show: the custom MAIL FROM pair. */
export function sesDnsRecords(
  domain: string,
  region: string,
  subdomain: string,
) {
  const mailFrom = sesMailFromDomain(domain, subdomain);
  return [
    {
      type: 'MX',
      name: subdomain,
      value: `feedback-smtp.${region}.amazonses.com`,
      priority: 10,
      note: `Full name: ${mailFrom}. Bounces come back here; it does not touch your normal mail.`,
    },
    {
      type: 'TXT',
      name: subdomain,
      value: 'v=spf1 include:amazonses.com ~all',
      note: `Full name: ${mailFrom}. A new record, not your main SPF.`,
    },
  ];
}

export function recommendedDmarc(domain: string) {
  return {
    type: 'TXT',
    name: '_dmarc',
    value: `v=DMARC1; p=none; rua=mailto:dmarc@${domain}; adkim=r; aspf=r`,
    note: 'Recommended (Gmail and Yahoo expect it). Skip if you already have a _dmarc record.',
  };
}

// ---------- SES error mapping ----------

/** A failed SES SendEmail: permanent (do not retry, the mail itself is refused) or not. */
export function sesErrorIsPermanent(err: any): boolean {
  const name = String(err?.name || err?.Code || '');
  if (
    [
      'MessageRejected',
      'MailFromDomainNotVerifiedException',
      'BadRequestException',
      'NotFoundException',
    ].includes(name)
  )
    return true;
  const status = Number(err?.$metadata?.httpStatusCode || 0);
  return status >= 400 && status < 500 && status !== 429;
}

// ---------- SNS ----------

export type SnsEnvelope = {
  Type: 'Notification' | 'SubscriptionConfirmation' | 'UnsubscribeConfirmation';
  MessageId: string;
  TopicArn: string;
  Subject?: string;
  Message: string;
  Timestamp: string;
  SignatureVersion: string;
  Signature: string;
  SigningCertURL: string;
  SubscribeURL?: string;
  Token?: string;
};

/** Only real SNS hosts may hand us a certificate or a subscribe link. */
export function isSnsHostUrl(url: string | undefined, pem = false): boolean {
  if (!url) return false;
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:') return false;
    if (!/^sns\.[a-z0-9-]+\.amazonaws\.com(\.cn)?$/.test(u.hostname))
      return false;
    return pem ? u.pathname.endsWith('.pem') : true;
  } catch {
    return false;
  }
}

/** The exact text SNS signed (docs: "Verifying the signatures of Amazon SNS messages"). */
export function snsStringToSign(msg: SnsEnvelope): string {
  const keys =
    msg.Type === 'Notification'
      ? ['Message', 'MessageId', 'Subject', 'Timestamp', 'TopicArn', 'Type']
      : [
          'Message',
          'MessageId',
          'SubscribeURL',
          'Timestamp',
          'Token',
          'TopicArn',
          'Type',
        ];
  let out = '';
  for (const k of keys) {
    const v = (msg as any)[k];
    if (v === undefined || v === null) continue; // Subject is optional
    out += `${k}\n${v}\n`;
  }
  return out;
}

export function snsSignatureAlgorithm(version: string): string | null {
  if (version === '1') return 'RSA-SHA1';
  if (version === '2') return 'RSA-SHA256';
  return null;
}

// ---------- SES events (via SNS) ----------

export type MailEventType =
  | 'send'
  | 'delivery'
  | 'bounce'
  | 'soft_bounce'
  | 'complaint'
  | 'reject'
  | 'delay';

export type ParsedMailEvent = {
  type: MailEventType;
  recipient: string;
  providerMessageId: string | null;
  /** Our Message-ID header, when SES passed the headers on. */
  messageId: string | null;
  fromDomain: string | null;
  organizationId: string | null;
  bounceType?: string | null;
  bounceSubType?: string | null;
  detail?: string | null;
  occurredAt: Date;
};

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * An SES notification (configuration-set event publishing `eventType`, or identity
 * notifications `notificationType`) → one event per recipient. Unknown types → [].
 */
export function parseSesEvent(payload: any): ParsedMailEvent[] {
  if (!payload || typeof payload !== 'object') return [];
  const kind = String(payload.eventType || payload.notificationType || '');
  const mail = payload.mail || {};
  const headers: Array<{ name: string; value: string }> = Array.isArray(
    mail.headers,
  )
    ? mail.headers
    : [];
  const header = (n: string) =>
    headers.find((h) => String(h?.name).toLowerCase() === n)?.value || null;
  const tagOrg = Array.isArray(mail.tags?.org) ? mail.tags.org[0] : null;
  const orgRaw = tagOrg;
  const organizationId = orgRaw && UUID_RE.test(orgRaw) ? orgRaw : null;
  const msgIdHeader = header('message-id');
  const base = {
    providerMessageId: mail.messageId || null,
    messageId: msgIdHeader ? msgIdHeader.replace(/^<|>$/g, '') : null,
    fromDomain: domainOfSource(mail.source),
    organizationId,
  };
  const at = (v: unknown) => {
    const d = new Date(typeof v === 'string' ? v : '');
    return Number.isNaN(d.getTime()) ? new Date() : d;
  };
  const addr = (v: unknown) =>
    normalizeEmailAddress(typeof v === 'string' ? v : '');
  const out: ParsedMailEvent[] = [];
  switch (kind) {
    case 'Bounce': {
      const b = payload.bounce || {};
      const permanent = b.bounceType === 'Permanent';
      for (const r of b.bouncedRecipients || []) {
        const recipient = addr(r?.emailAddress);
        if (!recipient) continue;
        out.push({
          ...base,
          type: permanent ? 'bounce' : 'soft_bounce',
          recipient,
          bounceType: b.bounceType || null,
          bounceSubType: b.bounceSubType || null,
          detail: r?.diagnosticCode || r?.status || null,
          occurredAt: at(b.timestamp),
        });
      }
      break;
    }
    case 'Complaint': {
      const c = payload.complaint || {};
      for (const r of c.complainedRecipients || []) {
        const recipient = addr(r?.emailAddress);
        if (!recipient) continue;
        out.push({
          ...base,
          type: 'complaint',
          recipient,
          detail: c.complaintFeedbackType || null,
          occurredAt: at(c.timestamp),
        });
      }
      break;
    }
    case 'Delivery': {
      const d = payload.delivery || {};
      for (const r of d.recipients || []) {
        const recipient = addr(r);
        if (!recipient) continue;
        out.push({
          ...base,
          type: 'delivery',
          recipient,
          detail: d.smtpResponse || null,
          occurredAt: at(d.timestamp),
        });
      }
      break;
    }
    case 'Reject':
    case 'DeliveryDelay': {
      const recips: unknown[] =
        kind === 'DeliveryDelay'
          ? (payload.deliveryDelay?.delayedRecipients || []).map(
              (r: any) => r?.emailAddress,
            )
          : mail.destination || [];
      for (const r of recips) {
        const recipient = addr(r);
        if (!recipient) continue;
        out.push({
          ...base,
          type: kind === 'Reject' ? 'reject' : 'delay',
          recipient,
          detail:
            kind === 'Reject'
              ? payload.reject?.reason || null
              : payload.deliveryDelay?.delayType || null,
          occurredAt: at(payload.deliveryDelay?.timestamp || mail.timestamp),
        });
      }
      break;
    }
    default:
      break;
  }
  return out;
}

function domainOfSource(source: unknown): string | null {
  const a = normalizeEmailAddress(
    (typeof source === 'string' ? source : '')
      .replace(/^.*</, '')
      .replace(/>.*$/, ''),
  );
  return a ? a.split('@')[1] : null;
}

/** Which events put an address on the org's do-not-send list. */
export function suppressionReasonFor(
  type: MailEventType,
): 'bounce' | 'complaint' | null {
  if (type === 'bounce') return 'bounce';
  if (type === 'complaint') return 'complaint';
  return null;
}

/** Bounce / complaint rate in % (2 decimals), null when nothing was sent. */
export function ratePct(count: number, sent: number): number | null {
  if (!sent) return null;
  return Math.round((count / sent) * 10000) / 100;
}
