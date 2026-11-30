import { Injectable, Logger } from '@nestjs/common';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  conversations,
  messages,
} from '../../../core/database/schema/conversations.js';
import { leads } from '../../../core/database/schema/leads.js';
import {
  emailAddresses,
  emailDomains,
  mailboxMessages,
} from '../../../core/database/schema/email.js';
import { emailDomainOf } from '../utils/email-address.util.js';
import {
  EMAIL_CUSTOMER_PREFIX,
  normalizeEmailAddress,
  replySubject,
  textToHtml,
} from '../utils/email-address.util.js';
import { EmailSenderService, type SendResult } from './email-sender.service.js';
import { emailNormalizedId, threadKeyFor } from './email-inbound.service.js';

export type EmailOutboundJob = {
  organizationId: string;
  conversationId: string;
  crmMessageId: string;
  /** email_addresses.id we send from (the chat's providerInstanceId) */
  providerInstanceId: string;
  to: string;
  text: string;
  subject?: string | null;
  attachments?: Array<{ key: string; fileName: string; mimeType?: string }>;
};

/** Agent / AI replies in an email chat → a real mail on the same thread. */
@Injectable()
export class EmailOutboundService {
  private readonly logger = new Logger(EmailOutboundService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly sender: EmailSenderService,
  ) {}

  private get db() {
    return this.database.db;
  }

  async sendConversationMessage(
    job: EmailOutboundJob,
  ): Promise<SendResult & { error?: string }> {
    const [box] = await this.db
      .select()
      .from(emailAddresses)
      .where(
        and(
          eq(emailAddresses.id, job.providerInstanceId),
          eq(emailAddresses.organizationId, job.organizationId),
        ),
      )
      .limit(1);
    if (!box || !box.active) {
      return {
        messageId: '',
        ok: false,
        results: [],
        error: 'Email address is missing or switched off',
      };
    }

    const last = await this.lastEmailInThread(
      job.organizationId,
      job.conversationId,
      job.crmMessageId,
    );
    const toAddress = await this.customerAddress(job, last);
    if (!toAddress) {
      return {
        messageId: '',
        ok: false,
        results: [],
        error: 'No email address for this customer',
      };
    }

    const lastMeta = (last?.email || {}) as Record<string, any>;
    const lastId: string | null =
      last?.providerMessageId || lastMeta.messageId || null;
    const references: string[] = [
      ...((lastMeta.references as string[]) || []),
      ...(lastId ? [lastId] : []),
    ].slice(-20);
    const subject =
      job.subject?.trim() ||
      (lastMeta.subject ? replySubject(lastMeta.subject) : 'Your enquiry');

    const identity = await this.senderIdentity(box);
    const result = await this.sender.send({
      from: identity.from,
      replyTo: identity.replyTo,
      to: [{ address: toAddress }],
      subject,
      text: box.signature?.trim()
        ? `${job.text}\n\n${box.signature.trim()}`
        : job.text,
      html: textToHtml(job.text, box.signature),
      inReplyTo: lastId,
      references,
      attachments: job.attachments,
    });
    const failure = result.results.find((r) => !r.ok);

    // Keep the email fields on the chat message (subject, ids) — threading + the inbox card.
    await this.db
      .update(messages)
      .set({
        metadata: sql`${messages.metadata} || ${JSON.stringify({
          email: {
            subject,
            messageId: result.messageId,
            inReplyTo: lastId,
            references,
            from: identity.from,
            to: [{ address: toAddress }],
            mailbox: box.address,
            outbound: true,
            attachments: (job.attachments || []).map((a) => ({
              key: a.key,
              fileName: a.fileName,
              mimeType: a.mimeType || '',
            })),
          },
          messageId: emailNormalizedId(job.organizationId, result.messageId),
        })}::jsonb`,
      })
      .where(eq(messages.id, job.crmMessageId));

    if (box.mailboxEnabled && result.ok) {
      await this.db.insert(mailboxMessages).values({
        organizationId: job.organizationId,
        addressId: box.id,
        folder: 'sent',
        direction: 'out',
        messageIdHeader: result.messageId,
        inReplyTo: lastId,
        references,
        threadKey: threadKeyFor(subject, toAddress),
        fromAddress: box.address,
        fromName: box.displayName,
        to: [{ address: toAddress }],
        subject,
        text: job.text,
        attachments: (job.attachments || []).map((a) => ({
          key: a.key,
          fileName: a.fileName,
          mimeType: a.mimeType || '',
          size: 0,
        })),
        sendStatus: 'sent',
      });
    }

    return { ...result, error: failure?.error };
  }

  /**
   * Who a reply comes from. A forwarding address whose own domain is verified sends as
   * sales@theirdomain.com; otherwise "Name via Leadhood" <forward address> with Reply-To
   * their own address, so the customer's answer goes to their inbox and is forwarded back.
   */
  async senderIdentity(box: typeof emailAddresses.$inferSelect): Promise<{
    from: { address: string; name: string | null };
    replyTo: { address: string; name?: string | null } | null;
  }> {
    if (box.kind !== 'forward')
      return {
        from: { address: box.address, name: box.displayName },
        replyTo: null,
      };
    const source = box.sourceAddress;
    if (source) {
      const [d] = await this.db
        .select({
          verifiedAt: emailDomains.verifiedAt,
          active: emailDomains.active,
        })
        .from(emailDomains)
        .where(
          and(
            eq(emailDomains.domain, emailDomainOf(source)),
            eq(emailDomains.organizationId, box.organizationId),
            eq(emailDomains.sendOnly, true),
          ),
        )
        .limit(1);
      if (d?.verifiedAt && d.active)
        return {
          from: { address: source, name: box.displayName },
          replyTo: null,
        };
    }
    const name = `${box.displayName || source || 'Team'} via Leadhood`.slice(
      0,
      120,
    );
    return {
      from: { address: box.address, name },
      replyTo: source ? { address: source, name: box.displayName } : null,
    };
  }

  private async lastEmailInThread(
    orgId: string,
    conversationId: string,
    excludeMessageId: string,
  ) {
    const [row] = await this.db
      .select({ metadata: messages.metadata })
      .from(messages)
      .where(
        and(
          eq(messages.organizationId, orgId),
          eq(messages.conversationId, conversationId),
          isNull(messages.deletedAt),
          sql`${messages.metadata} ? 'email'`,
          sql`${messages.id} <> ${excludeMessageId}`,
        ),
      )
      .orderBy(desc(messages.createdAt))
      .limit(1);
    const meta = row?.metadata || {};
    return row
      ? { email: meta.email, providerMessageId: meta.email?.messageId || null }
      : null;
  }

  private async customerAddress(
    job: EmailOutboundJob,
    last: { email?: any } | null,
  ): Promise<string | null> {
    if (job.to?.startsWith(EMAIL_CUSTOMER_PREFIX)) {
      const direct = normalizeEmailAddress(
        job.to.slice(EMAIL_CUSTOMER_PREFIX.length),
      );
      if (direct) return direct;
    }
    const fromLast = last?.email?.from?.address;
    if (
      fromLast &&
      !last?.email?.outbound &&
      last?.email?.mailbox !== fromLast
    ) {
      const a = normalizeEmailAddress(fromLast);
      if (a) return a;
    }
    const [conv] = await this.db
      .select({ activeLeadId: conversations.activeLeadId })
      .from(conversations)
      .where(eq(conversations.id, job.conversationId))
      .limit(1);
    if (conv?.activeLeadId) {
      const [lead] = await this.db
        .select({ email: leads.email })
        .from(leads)
        .where(eq(leads.id, conv.activeLeadId))
        .limit(1);
      const a = normalizeEmailAddress(lead?.email);
      if (a) return a;
    }
    const lastTo = last?.email?.to?.[0]?.address;
    return normalizeEmailAddress(lastTo);
  }
}
