import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { createHash, randomUUID } from 'crypto';
import { promises as fs } from 'fs';
import { and, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  emailAddresses,
  emailDomains,
  emailInboundLogs,
  mailboxMessages,
} from '../../../core/database/schema/email.js';
import {
  conversations,
  messages,
} from '../../../core/database/schema/conversations.js';
import { users } from '../../../core/database/schema/users.js';
import { organizationMemberships } from '../../../core/database/schema/organization_memberships.js';
import { StorageService } from '../../../infrastructure/storage/storage.service.js';
import { queueJobId } from '../../../shared/utils/job-id.util.js';
import {
  emailCustomerId,
  emailDomainOf,
  htmlToText,
  isAutomatedMail,
  normalizeEmailAddress,
  normalizeSubject,
  stripPlusTag,
  stripQuotedReply,
  unwrapMessageId,
} from '../utils/email-address.util.js';
import { mailServerConfig } from '../utils/mail-server-config.util.js';
import { detectForwardConfirmation } from '../utils/forwarding.util.js';
import {
  EmailSenderService,
  type MailAddress,
  type OutgoingMail,
} from './email-sender.service.js';

export type InboundAttachment = {
  key: string;
  fileName: string;
  mimeType: string;
  size: number;
  cid?: string;
};

/** What infra/mail-inbound posts (one call per organization). */
export type InboundEmailPayload = {
  organizationId: string;
  envelope: {
    mailFrom: string;
    rcptTo: string[];
    remoteAddress?: string;
    clientHostname?: string;
    heloName?: string;
  };
  messageId?: string | null;
  inReplyTo?: string | null;
  references?: string[];
  date?: string | null;
  from: MailAddress;
  to: MailAddress[];
  cc?: MailAddress[];
  replyTo?: MailAddress[];
  subject?: string | null;
  text?: string | null;
  html?: string | null;
  htmlKey?: string | null;
  attachments?: InboundAttachment[];
  /** lower-case header names → value (only the few we read) */
  headers?: Record<string, string>;
  auth?: Record<string, unknown>;
  spamScore?: number;
  spamReasons?: string[];
  rawKey?: string | null;
};

export type RecipientCheck =
  | {
      accepted: true;
      address: string;
      organizationId: string;
      addressId: string;
      /** a forwarding address (<slug>-<8 hex>@ventaiq.si): mail arrives via the customer's own provider */
      forward?: boolean;
    }
  | { accepted: false; address: string; reason: string };

/**
 * Called for every non-spam inbound mail that answers an earlier mail (In-Reply-To / References).
 * Email marketing sets it (EmailTrackingService.recordReply) to mark campaign replies.
 */
export type InboundReplyHook = (p: {
  organizationId: string;
  inReplyTo: string | null;
  references: string[];
  from: string;
  snippet: string;
}) => Promise<boolean>;

/** Bigger HTML bodies go to storage, the row keeps the key. */
const INLINE_HTML_MAX = 200_000;

@Injectable()
export class EmailInboundService implements OnModuleInit {
  private readonly logger = new Logger(EmailInboundService.name);
  private replyHook: InboundReplyHook | null = null;

  constructor(
    private readonly database: DatabaseService,
    private readonly storage: StorageService,
    private readonly sender: EmailSenderService,
    @InjectQueue('message-processing')
    private readonly messageProcessingQueue: Queue,
  ) {}

  onModuleInit() {
    this.sender.setLocalDelivery((p) => this.deliverLocal(p));
  }

  /** Email marketing registers its reply tracker here (no module import cycle). */
  setReplyHook(fn: InboundReplyHook | null) {
    this.replyHook = fn;
  }

  private get db() {
    return this.database.db;
  }

  /** RCPT TO check for the SMTP service: only existing, active addresses — never an open relay. */
  async checkRecipient(raw: string): Promise<RecipientCheck> {
    const normalized = normalizeEmailAddress(raw);
    if (!normalized)
      return { accepted: false, address: raw, reason: 'bad address' };
    const address = stripPlusTag(normalized);
    const [row] = await this.db
      .select({
        id: emailAddresses.id,
        organizationId: emailAddresses.organizationId,
        active: emailAddresses.active,
        kind: emailAddresses.kind,
        domainActive: emailDomains.active,
      })
      .from(emailAddresses)
      .innerJoin(emailDomains, eq(emailDomains.id, emailAddresses.domainId))
      .where(eq(emailAddresses.address, address))
      .limit(1);
    if (!row) {
      const [domain] = await this.db
        .select({ id: emailDomains.id })
        .from(emailDomains)
        .where(eq(emailDomains.domain, emailDomainOf(address)))
        .limit(1);
      return {
        accepted: false,
        address,
        reason: domain ? 'no such mailbox' : 'relay denied',
      };
    }
    if (!row.active || !row.domainActive)
      return { accepted: false, address, reason: 'mailbox disabled' };
    return {
      accepted: true,
      address,
      organizationId: row.organizationId,
      addressId: row.id,
      forward: row.kind === 'forward',
    };
  }

  /** released = an owner marked this spam mail as not spam (mailbox copy already moved). */
  async ingest(
    payload: InboundEmailPayload,
    opts: { released?: boolean } = {},
  ): Promise<{
    status: 'delivered' | 'spam' | 'dropped';
    mailboxes: string[];
    leadQueued: boolean;
    forwarded: string[];
  }> {
    const cfg = mailServerConfig();
    const orgId = payload.organizationId;
    const fromAddress = normalizeEmailAddress(payload.from?.address) || '';
    const messageId =
      unwrapMessageId(payload.messageId) || this.syntheticMessageId(payload);
    const subject = (payload.subject || '').slice(0, 998);
    const headers = lowerKeys(payload.headers || {});

    const rcptAddresses = [
      ...new Set(
        (payload.envelope?.rcptTo || [])
          .map((r) => normalizeEmailAddress(r))
          .filter((r): r is string => !!r)
          .map(stripPlusTag),
      ),
    ];
    const boxes = rcptAddresses.length
      ? await this.db
          .select()
          .from(emailAddresses)
          .where(
            and(
              eq(emailAddresses.organizationId, orgId),
              eq(emailAddresses.active, true),
              inArray(emailAddresses.address, rcptAddresses),
            ),
          )
      : [];

    const spam = (payload.spamScore ?? 0) >= cfg.spamThreshold;
    const automated = isAutomatedMail({
      mailFrom: payload.envelope?.mailFrom,
      fromAddress,
      headers,
    });
    const internal = await this.isInternalSender(orgId, fromAddress);
    if (
      this.replyHook &&
      !spam &&
      !automated &&
      (payload.inReplyTo || payload.references?.length)
    ) {
      this.replyHook({
        organizationId: orgId,
        inReplyTo: payload.inReplyTo || null,
        references: payload.references || [],
        from: fromAddress,
        snippet: (payload.text || '').slice(0, 300),
      }).catch((err) =>
        this.logger.warn(`Reply hook failed: ${err?.message || err}`),
      );
    }

    const log = async (status: string, detail: string) => {
      await this.db.insert(emailInboundLogs).values({
        organizationId: orgId,
        messageIdHeader: messageId.slice(0, 998),
        mailFrom: (payload.envelope?.mailFrom || '').slice(0, 254),
        fromAddress: fromAddress.slice(0, 254),
        recipients: rcptAddresses,
        subject,
        spamScore: payload.spamScore ?? null,
        status,
        detail,
        payload: payload as any,
      });
    };

    if (!boxes.length) {
      await log('dropped', 'no active recipient in this organization');
      return {
        status: 'dropped',
        mailboxes: [],
        leadQueued: false,
        forwarded: [],
      };
    }

    // Same Message-ID delivered twice (SMTP retry after a timeout) → no second copy.
    const already = await this.db
      .select({ addressId: mailboxMessages.addressId })
      .from(mailboxMessages)
      .where(
        and(
          eq(mailboxMessages.organizationId, orgId),
          eq(mailboxMessages.messageIdHeader, messageId),
          eq(mailboxMessages.direction, 'in'),
        ),
      );
    const alreadyIn = new Set(already.map((r) => r.addressId));

    let html = payload.html || null;
    let htmlKey = payload.htmlKey || null;
    if (html && html.length > INLINE_HTML_MAX) {
      htmlKey = `inbound/${orgId}/email/${randomUUID()}/body.html`;
      await this.storage.uploadBuffer(
        htmlKey,
        Buffer.from(html, 'utf8'),
        'text/html',
      );
      html = null;
    }
    const text = payload.text || htmlToText(payload.html) || '';
    const threadKey = threadKeyFor(subject, fromAddress);

    // Forwarding addresses: the provider's "confirm this forward" mail is shown in Settings
    // (code + link), never made into a lead; any other mail marks the address connected.
    const forwardBoxes = boxes.filter((b) => b.kind === 'forward');
    if (forwardBoxes.length) {
      const confirm = detectForwardConfirmation({
        fromAddress,
        subject,
        text,
        html: payload.html || null,
      });
      if (confirm) {
        for (const box of forwardBoxes) {
          await this.db
            .update(emailAddresses)
            .set({
              verification: {
                provider: confirm.provider,
                code: confirm.code,
                link: confirm.link,
                subject: confirm.subject.slice(0, 300),
                receivedAt: new Date().toISOString(),
              },
              ...(confirm.sourceAddress && !box.sourceAddress
                ? { sourceAddress: confirm.sourceAddress }
                : {}),
              updatedAt: new Date(),
            })
            .where(eq(emailAddresses.id, box.id));
        }
        await log(
          'confirmation',
          `forward setup (${confirm.provider}) for ${forwardBoxes.map((b) => b.address).join(', ')}`,
        );
        return {
          status: 'delivered',
          mailboxes: [],
          leadQueued: false,
          forwarded: [],
        };
      }
      if (!spam) {
        await this.db
          .update(emailAddresses)
          .set({ lastReceivedAt: new Date(), verification: null })
          .where(
            inArray(
              emailAddresses.id,
              forwardBoxes.map((b) => b.id),
            ),
          );
      }
    }

    const mailboxes: string[] = [];
    const forwarded: string[] = [];
    for (const box of boxes) {
      if (box.mailboxEnabled && !alreadyIn.has(box.id)) {
        await this.db.insert(mailboxMessages).values({
          organizationId: orgId,
          addressId: box.id,
          folder: spam ? 'spam' : 'inbox',
          direction: 'in',
          messageIdHeader: messageId,
          inReplyTo: unwrapMessageId(payload.inReplyTo) || null,
          references: (payload.references || [])
            .map(unwrapMessageId)
            .slice(-50),
          threadKey,
          fromAddress: fromAddress || 'unknown@invalid',
          fromName: payload.from?.name?.slice(0, 255) || null,
          to: addrList(payload.to),
          cc: addrList(payload.cc),
          subject,
          text,
          html,
          htmlKey,
          attachments: payload.attachments || [],
          auth: {
            ...(payload.auth || {}),
            spamReasons: payload.spamReasons || [],
          },
          spamScore: payload.spamScore ?? null,
          rawKey: payload.rawKey || null,
          receivedAt:
            payload.date && !Number.isNaN(Date.parse(payload.date))
              ? new Date(payload.date)
              : new Date(),
        });
        mailboxes.push(box.address);
      }
      const noForward =
        headers['x-ventaiq-forwarded'] || headers['x-ventaiq-no-forward'];
      if (
        !spam &&
        !noForward &&
        box.forwardEnabled &&
        box.forwardTo &&
        (!alreadyIn.has(box.id) || opts.released)
      ) {
        try {
          await this.forward(box, payload, {
            messageId,
            subject,
            text,
            html: payload.html || null,
          });
          forwarded.push(box.forwardTo);
        } catch (err: any) {
          this.logger.warn(
            `Forward ${box.address} → ${box.forwardTo} failed: ${err?.message || err}`,
          );
        }
      }
    }

    let leadQueued = false;
    const leadBox = boxes.find((b) => b.createLeads);
    if (leadBox && !spam && !automated && !internal && fromAddress) {
      await this.enqueueForCrm(orgId, leadBox, payload, {
        messageId,
        subject,
        text,
      });
      leadQueued = true;
    }

    const status = spam ? 'spam' : 'delivered';
    await log(
      status,
      [
        mailboxes.length ? `mailbox: ${mailboxes.join(', ')}` : null,
        leadQueued
          ? `crm: ${leadBox!.address}`
          : leadBox
            ? `crm skipped (${spam ? 'spam' : automated ? 'automated' : internal ? 'internal sender' : 'no sender'})`
            : null,
        forwarded.length ? `forwarded: ${forwarded.join(', ')}` : null,
      ]
        .filter(Boolean)
        .join(' · ') || 'nothing to do',
    );
    return { status, mailboxes, leadQueued, forwarded };
  }

  /** Mark a spam log as not spam and deliver it again (owner / MCP). */
  async releaseSpam(organizationId: string | null, logId: string) {
    const [row] = await this.db
      .select()
      .from(emailInboundLogs)
      .where(
        and(
          eq(emailInboundLogs.id, logId),
          organizationId
            ? eq(emailInboundLogs.organizationId, organizationId)
            : undefined,
        ),
      )
      .limit(1);
    if (!row || row.status !== 'spam' || !row.payload) {
      throw new Error('Not a spam mail that can be released');
    }
    const payload = row.payload as unknown as InboundEmailPayload;
    // Mailbox copies already sit in Spam: move them to Inbox, then run the rest (lead, forward).
    await this.db
      .update(mailboxMessages)
      .set({ folder: 'inbox' })
      .where(
        and(
          eq(mailboxMessages.organizationId, payload.organizationId),
          eq(
            mailboxMessages.messageIdHeader,
            unwrapMessageId(payload.messageId) || '',
          ),
          eq(mailboxMessages.folder, 'spam'),
        ),
      );
    await this.db
      .update(emailInboundLogs)
      .set({ status: 'released' })
      .where(eq(emailInboundLogs.id, logId));
    return this.ingest({ ...payload, spamScore: 0 }, { released: true });
  }

  /** Mail one of our addresses sent to another of our addresses (and OTP mails). */
  async deliverLocal(p: {
    raw: Buffer;
    messageId: string;
    mail: OutgoingMail;
    recipients: string[];
  }) {
    const byOrg = new Map<string, string[]>();
    for (const rcpt of p.recipients) {
      const check = await this.checkRecipient(rcpt);
      if (!check.accepted) continue;
      byOrg.set(check.organizationId, [
        ...(byOrg.get(check.organizationId) || []),
        check.address,
      ]);
    }
    for (const [orgId, rcpts] of byOrg) {
      const base = `inbound/${orgId}/email/${randomUUID()}`;
      // Storage is best-effort here: a login code must still reach the mailbox.
      let rawKey: string | null = `${base}/message.eml`;
      try {
        await this.storage.uploadBuffer(rawKey, p.raw, 'message/rfc822');
      } catch (err: any) {
        this.logger.warn(
          `Local delivery: raw mail not stored (${err?.message || err})`,
        );
        rawKey = null;
      }
      const attachments: InboundAttachment[] = [];
      for (const a of p.mail.attachments || []) {
        try {
          const content =
            'content' in a ? a.content : await this.readKey(a.key);
          if (!content) continue;
          const key = `${base}/${safeFileName(a.fileName)}`;
          await this.storage.uploadBuffer(
            key,
            content,
            a.mimeType || 'application/octet-stream',
          );
          attachments.push({
            key,
            fileName: a.fileName,
            mimeType: a.mimeType || 'application/octet-stream',
            size: content.length,
          });
        } catch (err: any) {
          this.logger.warn(
            `Local delivery: attachment ${a.fileName} not copied (${err?.message || err})`,
          );
        }
      }
      await this.ingest({
        organizationId: orgId,
        envelope: {
          mailFrom: p.mail.from.address,
          rcptTo: rcpts,
          remoteAddress: 'local',
        },
        messageId: p.messageId,
        inReplyTo: p.mail.inReplyTo || null,
        references: p.mail.references || [],
        date: new Date().toISOString(),
        from: p.mail.from,
        to: p.mail.to,
        cc: p.mail.cc || [],
        subject: p.mail.subject,
        text: p.mail.text,
        html: p.mail.html || null,
        attachments,
        headers: lowerKeys(p.mail.headers || {}),
        auth: {
          spf: 'pass',
          dkim: 'pass',
          dmarc: 'pass',
          summary: 'local delivery',
        },
        spamScore: 0,
        rawKey,
      });
    }
  }

  private async enqueueForCrm(
    orgId: string,
    box: typeof emailAddresses.$inferSelect,
    payload: InboundEmailPayload,
    m: { messageId: string; subject: string; text: string },
  ) {
    const fromAddress = normalizeEmailAddress(payload.from.address)!;
    const threadIds = [payload.inReplyTo, ...(payload.references || [])]
      .map(unwrapMessageId)
      .filter(Boolean);
    // A reply from a colleague of the customer (cc'd, other address) stays in the same chat.
    const threadPhone = threadIds.length
      ? await this.findThreadCustomerPhone(orgId, threadIds)
      : null;
    const customerPhone = threadPhone || emailCustomerId(fromAddress);

    const body = stripQuotedReply(m.text) || m.text.trim();
    const isNewThread = !payload.inReplyTo;
    const content = (
      isNewThread && m.subject
        ? `${m.subject}\n\n${body}`
        : body || m.subject || '[Email]'
    ).slice(0, 60_000);

    const normalizedMessage = {
      id: emailNormalizedId(orgId, m.messageId),
      providerInstanceId: box.id,
      customerPhone,
      customerName: payload.from.name?.trim() || fromAddress.split('@')[0],
      customerEmail: fromAddress,
      type: 'text' as const,
      content,
      timestamp:
        payload.date && !Number.isNaN(Date.parse(payload.date))
          ? new Date(payload.date)
          : new Date(),
      fromMe: false,
      rawPayload: { email: true },
      channel: 'email',
      extraMetadata: {
        email: {
          subject: m.subject,
          messageId: m.messageId,
          inReplyTo: unwrapMessageId(payload.inReplyTo) || null,
          references: (payload.references || [])
            .map(unwrapMessageId)
            .slice(-20),
          from: { address: fromAddress, name: payload.from.name || null },
          to: payload.to || [],
          cc: payload.cc || [],
          mailbox: box.address,
          text: m.text.slice(0, 100_000),
          html:
            payload.html && payload.html.length <= INLINE_HTML_MAX
              ? payload.html
              : null,
          htmlKey: payload.htmlKey || null,
          attachments: payload.attachments || [],
          auth: payload.auth || {},
          spamScore: payload.spamScore ?? null,
          rawKey: payload.rawKey || null,
        },
      },
    };
    await this.messageProcessingQueue.add(
      'process-message',
      { organizationId: orgId, normalizedMessage },
      {
        jobId: queueJobId('msg', orgId, normalizedMessage.id),
        removeOnComplete: 1000,
        removeOnFail: 5000,
      },
    );
  }

  /** customerPhone of the chat that holds any of these Message-IDs (ours or theirs). */
  private async findThreadCustomerPhone(
    orgId: string,
    ids: string[],
  ): Promise<string | null> {
    const keys = ids.map((id) => emailNormalizedId(orgId, id));
    const [row] = await this.db
      .select({ customerPhone: conversations.customerPhone })
      .from(messages)
      .innerJoin(conversations, eq(conversations.id, messages.conversationId))
      .where(
        and(
          eq(messages.organizationId, orgId),
          isNull(messages.deletedAt),
          isNull(conversations.deletedAt),
          or(
            inArray(sql`${messages.metadata}->>'messageId'`, keys),
            inArray(sql`${messages.metadata}->>'providerMessageId'`, ids),
          ),
        ),
      )
      .orderBy(desc(messages.createdAt))
      .limit(1);
    return row?.customerPhone || null;
  }

  /** Staff writing to staff: one of the org's own addresses or a member's login email. */
  private async isInternalSender(
    orgId: string,
    fromAddress: string,
  ): Promise<boolean> {
    if (!fromAddress) return false;
    const [own] = await this.db
      .select({ id: emailAddresses.id })
      .from(emailAddresses)
      .where(
        and(
          eq(emailAddresses.organizationId, orgId),
          eq(emailAddresses.address, stripPlusTag(fromAddress)),
        ),
      )
      .limit(1);
    if (own) return true;
    if (fromAddress === mailServerConfig().systemFrom) return true;
    // The customer's own mailbox that forwards to us (sales@theirdomain.com) is "us" too.
    const [source] = await this.db
      .select({ id: emailAddresses.id })
      .from(emailAddresses)
      .where(
        and(
          eq(emailAddresses.organizationId, orgId),
          sql`lower(${emailAddresses.sourceAddress}) = ${stripPlusTag(fromAddress)}`,
        ),
      )
      .limit(1);
    if (source) return true;
    const [member] = await this.db
      .select({ id: users.id })
      .from(users)
      .innerJoin(
        organizationMemberships,
        eq(organizationMemberships.userId, users.id),
      )
      .where(
        and(
          eq(organizationMemberships.organizationId, orgId),
          sql`lower(${users.email}) = ${fromAddress}`,
        ),
      )
      .limit(1);
    return Boolean(member);
  }

  /**
   * Copy to the member's personal email. Sent as our address (DMARC-safe) with
   * Reply-To = the original sender, so replying from Gmail reaches the customer.
   */
  private async forward(
    box: typeof emailAddresses.$inferSelect,
    payload: InboundEmailPayload,
    m: {
      messageId: string;
      subject: string;
      text: string;
      html: string | null;
    },
  ) {
    const senderName = payload.from?.name || payload.from?.address || 'Someone';
    await this.sender.send({
      from: {
        address: box.address,
        name: `${senderName} via Leadhood`.slice(0, 120),
      },
      to: [{ address: box.forwardTo! }],
      replyTo: payload.from,
      subject: m.subject || '(no subject)',
      text: m.text,
      html: m.html,
      attachments: (payload.attachments || []).map((a) => ({
        key: a.key,
        fileName: a.fileName,
        mimeType: a.mimeType,
      })),
      headers: {
        'X-Leadhood-Forwarded': '1',
        'X-Original-From': payload.from?.address || '',
        'X-Original-To': box.address,
        'X-Original-Message-ID': `<${m.messageId}>`,
        'Auto-Submitted': 'auto-forwarded',
      },
    });
  }

  private async readKey(key: string): Promise<Buffer | null> {
    const obj = await this.storage.openObject(key);
    if (!obj) return null;
    if (obj.buffer) return obj.buffer;
    if (obj.path) return fs.readFile(obj.path);
    if (obj.stream) {
      const chunks: Buffer[] = [];
      for await (const c of obj.stream as any)
        chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
      return Buffer.concat(chunks);
    }
    return null;
  }

  private syntheticMessageId(payload: InboundEmailPayload): string {
    const h = createHash('sha256')
      .update(
        JSON.stringify([
          payload.from?.address,
          payload.subject,
          payload.date,
          payload.text?.slice(0, 2000),
        ]),
      )
      .digest('hex')
      .slice(0, 32);
    return `${h}@synthetic.${mailServerConfig().mxHost}`;
  }
}

/** NormalizedMessage.id / messages.metadata.messageId for an email (org-scoped, deterministic). */
export function emailNormalizedId(orgId: string, messageId: string): string {
  return `email:${orgId.slice(0, 8)}:${unwrapMessageId(messageId)}`.slice(
    0,
    900,
  );
}

export function threadKeyFor(subject: string, counterpart: string): string {
  return createHash('sha256')
    .update(
      `${normalizeSubject(subject).toLowerCase()}|${(counterpart || '').toLowerCase()}`,
    )
    .digest('hex')
    .slice(0, 32);
}

export function safeFileName(name: string): string {
  const cleaned = (name || 'file')
    // eslint-disable-next-line no-control-regex
    .replace(/[/\\?%*:|"<>\x00-\x1f]/g, '_')
    .trim();
  return (cleaned || 'file').slice(-120);
}

function addrList(
  list: MailAddress[] | undefined,
): Array<{ address: string; name?: string }> {
  return (list || []).map((a) =>
    a.name ? { address: a.address, name: a.name } : { address: a.address },
  );
}

function lowerKeys(h: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(h)) out[k.toLowerCase()] = String(v);
  return out;
}
