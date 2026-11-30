import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, count, desc, eq, ilike, isNull, or, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  emailAddresses,
  mailboxMessages,
} from '../../../core/database/schema/email.js';
import { organizations } from '../../../core/database/schema/organizations.js';
import { StorageService } from '../../../infrastructure/storage/storage.service.js';
import {
  normalizeEmailAddress,
  replySubject,
  textToHtml,
} from '../utils/email-address.util.js';
import { EmailSenderService } from './email-sender.service.js';
import { canManageOrgMail, type EmailActor } from './email-admin.service.js';
import { threadKeyFor } from './email-inbound.service.js';

const FOLDERS = new Set(['inbox', 'sent', 'spam', 'trash']);

/**
 * The Mail page: personal mailboxes (username@ventaiq.si) and shared org boxes.
 * A member's own mailbox is private to them. Shared boxes (no user) are open to the
 * org owner, the box's agent, and super admins (Leadhood's official boxes).
 */
@Injectable()
export class MailboxService {
  constructor(
    private readonly database: DatabaseService,
    private readonly sender: EmailSenderService,
    private readonly storage: StorageService,
  ) {}

  private get db() {
    return this.database.db;
  }

  canOpen(actor: EmailActor, box: typeof emailAddresses.$inferSelect): boolean {
    if (!box.mailboxEnabled) return false;
    if (box.adminOnly) return !!actor.isSuperAdmin;
    if (box.userId) return box.userId === actor.userId;
    if (actor.isSuperAdmin) return true;
    return (
      box.assignedUserId === actor.userId ||
      canManageOrgMail(actor, box.organizationId)
    );
  }

  async listMailboxes(actor: EmailActor) {
    const rows = await this.db
      .select({ box: emailAddresses, orgName: organizations.slug })
      .from(emailAddresses)
      .innerJoin(
        organizations,
        eq(organizations.id, emailAddresses.organizationId),
      )
      .where(
        and(
          eq(emailAddresses.mailboxEnabled, true),
          eq(emailAddresses.active, true),
          actor.isSuperAdmin
            ? or(
                isNull(emailAddresses.userId),
                eq(emailAddresses.userId, actor.userId),
              )
            : or(
                eq(emailAddresses.userId, actor.userId),
                eq(
                  emailAddresses.organizationId,
                  actor.organizationId ||
                    '00000000-0000-0000-0000-000000000000',
                ),
              ),
        ),
      )
      .orderBy(asc(emailAddresses.address));
    const boxes = rows.filter((r) => this.canOpen(actor, r.box));
    const unread = boxes.length
      ? await this.db
          .select({ addressId: mailboxMessages.addressId, n: count() })
          .from(mailboxMessages)
          .where(
            and(
              sql`${mailboxMessages.addressId} in (${sql.join(
                boxes.map((b) => sql`${b.box.id}`),
                sql`, `,
              )})`,
              eq(mailboxMessages.folder, 'inbox'),
              isNull(mailboxMessages.readAt),
              isNull(mailboxMessages.deletedAt),
            ),
          )
          .groupBy(mailboxMessages.addressId)
      : [];
    const unreadBy = new Map(unread.map((u) => [u.addressId, Number(u.n)]));
    return boxes.map((r) => ({
      id: r.box.id,
      address: r.box.address,
      displayName: r.box.displayName,
      organizationId: r.box.organizationId,
      organizationName: r.orgName,
      personal: r.box.userId === actor.userId,
      forwardTo: r.box.forwardTo,
      forwardEnabled: r.box.forwardEnabled,
      createLeads: r.box.createLeads,
      signature: r.box.signature,
      unread: unreadBy.get(r.box.id) || 0,
    }));
  }

  async listMessages(
    actor: EmailActor,
    addressId: string,
    opts: { folder?: string; search?: string; page?: number; limit?: number },
  ) {
    const box = await this.openBox(actor, addressId);
    const folder = FOLDERS.has(opts.folder || '') ? opts.folder! : 'inbox';
    const limit = Math.min(Math.max(opts.limit || 50, 1), 100);
    const page = Math.max(opts.page || 1, 1);
    const q = opts.search?.trim();
    const where = and(
      eq(mailboxMessages.addressId, box.id),
      eq(mailboxMessages.folder, folder),
      isNull(mailboxMessages.deletedAt),
      q
        ? or(
            ilike(mailboxMessages.subject, `%${q}%`),
            ilike(mailboxMessages.fromAddress, `%${q}%`),
            ilike(mailboxMessages.fromName, `%${q}%`),
          )
        : undefined,
    );
    const rows = await this.db
      .select({
        id: mailboxMessages.id,
        direction: mailboxMessages.direction,
        fromAddress: mailboxMessages.fromAddress,
        fromName: mailboxMessages.fromName,
        to: mailboxMessages.to,
        subject: mailboxMessages.subject,
        preview: sql<string>`left(coalesce(${mailboxMessages.text}, ''), 160)`,
        hasAttachments: sql<boolean>`jsonb_array_length(${mailboxMessages.attachments}) > 0`,
        spamScore: mailboxMessages.spamScore,
        sendStatus: mailboxMessages.sendStatus,
        readAt: mailboxMessages.readAt,
        receivedAt: mailboxMessages.receivedAt,
      })
      .from(mailboxMessages)
      .where(where)
      .orderBy(desc(mailboxMessages.receivedAt))
      .limit(limit)
      .offset((page - 1) * limit);
    const [{ total }] = await this.db
      .select({ total: count() })
      .from(mailboxMessages)
      .where(where);
    return { items: rows, total: Number(total), page, limit, folder };
  }

  async getMessage(
    actor: EmailActor,
    messageId: string,
    opts: { markRead?: boolean } = {},
  ) {
    const msg = await this.messageRow(messageId);
    await this.openBox(actor, msg.addressId);
    if (opts.markRead !== false && !msg.readAt) {
      await this.db
        .update(mailboxMessages)
        .set({ readAt: new Date() })
        .where(eq(mailboxMessages.id, msg.id));
    }
    let html = msg.html;
    if (!html && msg.htmlKey) {
      const obj = await this.storage.openObject(msg.htmlKey);
      if (obj?.stream) {
        const chunks: Buffer[] = [];
        for await (const c of obj.stream as any)
          chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
        html = Buffer.concat(chunks).toString('utf8');
      } else if (obj?.buffer) html = obj.buffer.toString('utf8');
    }
    return { ...msg, html, readAt: msg.readAt || new Date() };
  }

  async updateMessage(
    actor: EmailActor,
    messageId: string,
    input: { folder?: string; read?: boolean },
  ) {
    const msg = await this.messageRow(messageId);
    await this.openBox(actor, msg.addressId);
    const patch: Partial<typeof mailboxMessages.$inferInsert> = {};
    if (input.folder) {
      if (!FOLDERS.has(input.folder))
        throw new BadRequestException('Unknown folder');
      patch.folder = input.folder;
    }
    if (input.read !== undefined) patch.readAt = input.read ? new Date() : null;
    const [row] = await this.db
      .update(mailboxMessages)
      .set(patch)
      .where(eq(mailboxMessages.id, msg.id))
      .returning();
    return { id: row.id, folder: row.folder, readAt: row.readAt };
  }

  /** Trash first; deleting from Trash removes it for good. */
  async deleteMessage(actor: EmailActor, messageId: string) {
    const msg = await this.messageRow(messageId);
    await this.openBox(actor, msg.addressId);
    if (msg.folder !== 'trash') {
      await this.db
        .update(mailboxMessages)
        .set({ folder: 'trash' })
        .where(eq(mailboxMessages.id, msg.id));
      return { trashed: true };
    }
    await this.db
      .update(mailboxMessages)
      .set({ deletedAt: new Date() })
      .where(eq(mailboxMessages.id, msg.id));
    return { deleted: true };
  }

  /** New mail or reply (replyToMessageId) from a mailbox. */
  async send(
    actor: EmailActor,
    addressId: string,
    input: {
      to: string[] | string;
      cc?: string[] | string;
      subject?: string;
      text: string;
      replyToMessageId?: string;
      attachments?: Array<{ key: string; fileName: string; mimeType?: string }>;
    },
  ) {
    const box = await this.openBox(actor, addressId);
    const toList = toAddressList(input.to);
    const ccList = toAddressList(input.cc);
    if (!toList.length)
      throw new BadRequestException('Add at least one recipient');
    if (!input.text?.trim()) throw new BadRequestException('Write a message');

    let inReplyTo: string | null = null;
    let references: string[] = [];
    let subject = input.subject?.trim() || '';
    if (input.replyToMessageId) {
      const orig = await this.messageRow(input.replyToMessageId);
      if (orig.addressId !== box.id)
        throw new BadRequestException('That mail is in another mailbox');
      inReplyTo = orig.messageIdHeader;
      references = [
        ...(orig.references || []),
        ...(orig.messageIdHeader ? [orig.messageIdHeader] : []),
      ].slice(-20);
      subject = subject || replySubject(orig.subject);
    }
    if (!subject) subject = '(no subject)';
    for (const a of input.attachments || []) {
      if (
        !a.key.startsWith(`inbound/${box.organizationId}/`) &&
        !a.key.startsWith(`outbound/${box.organizationId}/`)
      ) {
        throw new ForbiddenException(
          'Attachment is not from this organization',
        );
      }
    }

    const [row] = await this.db
      .insert(mailboxMessages)
      .values({
        organizationId: box.organizationId,
        addressId: box.id,
        folder: 'sent',
        direction: 'out',
        inReplyTo,
        references,
        threadKey: threadKeyFor(subject, toList[0]),
        fromAddress: box.address,
        fromName: box.displayName,
        to: toList.map((address) => ({ address })),
        cc: ccList.map((address) => ({ address })),
        subject,
        text: input.text,
        html: textToHtml(input.text, box.signature),
        attachments: (input.attachments || []).map((a) => ({
          ...a,
          mimeType: a.mimeType || '',
          size: 0,
        })),
        sendStatus: 'pending',
        sentByUserId: actor.userId,
        readAt: new Date(),
      })
      .returning();

    try {
      const result = await this.sender.send({
        from: { address: box.address, name: box.displayName },
        to: toList.map((address) => ({ address })),
        cc: ccList.map((address) => ({ address })),
        subject,
        text: box.signature?.trim()
          ? `${input.text}\n\n${box.signature.trim()}`
          : input.text,
        html: textToHtml(input.text, box.signature),
        inReplyTo,
        references,
        attachments: input.attachments,
      });
      const failed = result.results.filter((r) => !r.ok);
      await this.db
        .update(mailboxMessages)
        .set({
          messageIdHeader: result.messageId,
          sendStatus: failed.length ? 'failed' : 'sent',
          sendError: failed.length
            ? failed.map((f) => `${f.address}: ${f.error}`).join('\n')
            : null,
        })
        .where(eq(mailboxMessages.id, row.id));
      return {
        id: row.id,
        messageId: result.messageId,
        ok: !failed.length,
        results: result.results,
      };
    } catch (err: any) {
      await this.db
        .update(mailboxMessages)
        .set({ sendStatus: 'failed', sendError: err?.message || String(err) })
        .where(eq(mailboxMessages.id, row.id));
      throw new BadRequestException(`Could not send: ${err?.message || err}`);
    }
  }

  private async openBox(actor: EmailActor, addressId: string) {
    const [box] = await this.db
      .select()
      .from(emailAddresses)
      .where(eq(emailAddresses.id, addressId))
      .limit(1);
    if (!box) throw new NotFoundException('Mailbox not found');
    if (!this.canOpen(actor, box))
      throw new ForbiddenException('You cannot open this mailbox');
    return box;
  }

  private async messageRow(id: string) {
    const [msg] = await this.db
      .select()
      .from(mailboxMessages)
      .where(and(eq(mailboxMessages.id, id), isNull(mailboxMessages.deletedAt)))
      .limit(1);
    if (!msg) throw new NotFoundException('Mail not found');
    return msg;
  }
}

function toAddressList(v: string[] | string | undefined): string[] {
  const parts = Array.isArray(v) ? v : (v || '').split(/[,;\s]+/);
  const out = parts
    .map((p) => normalizeEmailAddress(p))
    .filter((p): p is string => !!p);
  if (parts.filter((p) => p.trim()).length !== out.length) {
    throw new BadRequestException('One of the addresses is not valid');
  }
  return [...new Set(out)];
}
