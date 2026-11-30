import { Injectable, Logger } from '@nestjs/common';
import { and, desc, eq, gte, isNull, or, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  conversations,
  messages,
} from '../../../core/database/schema/conversations.js';
import { whatsappOutboundTemplateSends } from '../../../core/database/schema/whatsapp_outbound_template_sends.js';
import { RealtimeGateway } from '../../../infrastructure/realtime/realtime.gateway.js';
import {
  buildLastOutboundTemplateContext,
  extractTemplateBodyFromRaw,
} from '../../ai/utils/outbound-template-context.util.js';
import { normalizePhoneNumber } from '../../leads/utils/phone.util.js';

export interface MirrorOutboundTemplateParams {
  organizationId: string;
  customerPhone: string;
  templateName: string;
  templateLanguage?: string | null;
  providerMessageId: string;
  raw?: unknown;
  bodyText?: string | null;
  sentAt?: Date;
  /** When known (CRM-initiated send). */
  conversationId?: string | null;
}

export interface MirrorOutboundAgentParams {
  organizationId: string;
  customerPhone: string;
  providerMessageId: string;
  content: string;
  messageType?: string;
  mediaUrl?: string;
  fileName?: string;
  sentByPhone?: string | null;
  assignedToPhone?: string | null;
  deliveryStatus?: string;
  raw?: unknown;
  sentAt?: Date;
  conversationId?: string | null;
  /** Optional CRM user id when known. */
  sentByUserId?: string | null;
}
/**
 * DoubleTick template sends are often only tracked in
 * whatsapp_outbound_template_sends. Mirror them into `messages` so Inbox + AI
 * history see the same bubble playground already simulates.
 */
@Injectable()
export class OutboundTemplateInboxMirrorService {
  private readonly logger = new Logger(OutboundTemplateInboxMirrorService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly realtime: RealtimeGateway,
  ) {}

  async mirrorTemplateSend(
    params: MirrorOutboundTemplateParams,
  ): Promise<void> {
    try {
      const providerMessageId = String(params.providerMessageId || '').trim();
      const templateName = String(params.templateName || '').trim();
      if (!providerMessageId || !templateName) return;

      if (
        await this.findExistingByProviderMessageId(
          params.organizationId,
          providerMessageId,
        )
      ) {
        return;
      }

      const conversationId =
        params.conversationId ||
        (await this.resolveConversationId(
          params.organizationId,
          params.customerPhone,
        ));
      if (!conversationId) {
        this.logger.debug(
          `No conversation for template "${templateName}" → ${params.customerPhone}; skip inbox mirror`,
        );
        return;
      }

      // IndiaMart (and similar) already insert a bubble before send — don't double.
      if (
        await this.findExistingTemplateBubble(
          params.organizationId,
          conversationId,
          templateName,
        )
      ) {
        return;
      }

      const ctx = buildLastOutboundTemplateContext({
        templateName,
        templateLanguage: params.templateLanguage,
        raw: params.raw,
        bodyText: params.bodyText,
        sentAt: params.sentAt || new Date(),
        providerMessageId,
      });
      const body =
        ctx.bodyText?.trim() ||
        extractTemplateBodyFromRaw(params.raw) ||
        `(template body not available)`;

      const content = `Customer received template "${templateName}":\n${body}`;
      const sentAt = params.sentAt || new Date();

      const [row] = await this.db.db
        .insert(messages)
        .values({
          organizationId: params.organizationId,
          conversationId,
          senderType: 'system',
          content,
          isInternal: false,
          createdAt: sentAt,
          updatedAt: sentAt,
          metadata: {
            outboundTemplate: true,
            templateName,
            templateLanguage: params.templateLanguage || null,
            providerMessageId,
            channel: 'whatsapp',
            source: 'doubletick_template_mirror',
          },
        })
        .returning();

      if (!row) return;

      await this.db.db
        .update(conversations)
        .set({
          lastMessageAt: sentAt,
          updatedAt: new Date(),
        })
        .where(eq(conversations.id, conversationId));

      this.realtime.emitConversationEvent(
        params.organizationId,
        conversationId,
        'message_created',
        {
          conversationId,
          message: row,
        },
      );
    } catch (err: any) {
      this.logger.warn(
        `Failed to mirror outbound template into inbox: ${err?.message || err}`,
      );
    }
  }

  /**
   * Mirror DoubleTick-UI agent free-text/media sends into `messages`.
   * Those arrive only as Message Status webhooks (not inbound message events).
   */
  async mirrorAgentOutboundSend(
    params: MirrorOutboundAgentParams,
  ): Promise<void> {
    try {
      const providerMessageId = String(params.providerMessageId || '').trim();
      const content = String(params.content || '').trim();
      if (!providerMessageId || (!content && !params.mediaUrl)) return;

      if (
        await this.findExistingByProviderMessageId(
          params.organizationId,
          providerMessageId,
        )
      ) {
        return;
      }

      const conversationId =
        params.conversationId ||
        (await this.resolveConversationId(
          params.organizationId,
          params.customerPhone,
        ));
      if (!conversationId) {
        this.logger.debug(
          `No conversation for DT agent outbound → ${params.customerPhone}; skip inbox mirror`,
        );
        return;
      }

      // Sent through the API = sent by Leadhood itself. Its status webhook can arrive
      // before the photo's provider id is saved on our message, so also match the
      // caption against our own recent outbound messages in this chat.
      if (
        String(params.sentByPhone || '').toUpperCase() === 'API' &&
        (await this.findRecentOwnSendWithText(
          params.organizationId,
          conversationId,
          content,
          params.sentAt || new Date(),
        ))
      ) {
        return;
      }

      const sentAt = params.sentAt || new Date();
      const mappedDelivery =
        String(params.deliveryStatus || 'SENT').toUpperCase() === 'READ'
          ? 'read'
          : String(params.deliveryStatus || 'SENT').toUpperCase() ===
              'DELIVERED'
            ? 'delivered'
            : 'sent';

      const metadata: Record<string, unknown> = {
        channel: 'whatsapp',
        source: 'doubletick_agent_outbound_mirror',
        providerMessageId,
        messageId: providerMessageId,
        providerMessageIds: [providerMessageId],
        deliveryStatus: mappedDelivery,
        deliveryStatusAt: sentAt.toISOString(),
      };
      if (params.sentByUserId) metadata.sentBy = params.sentByUserId;
      if (params.sentByPhone) metadata.sentByPhone = params.sentByPhone;
      if (params.assignedToPhone) {
        metadata.assignedToPhone = params.assignedToPhone;
      }
      if (params.messageType && params.messageType !== 'text') {
        metadata.mediaType = params.messageType;
      }
      if (params.mediaUrl) metadata.mediaUrl = params.mediaUrl;
      if (params.fileName) metadata.fileName = params.fileName;

      const [row] = await this.db.db
        .insert(messages)
        .values({
          organizationId: params.organizationId,
          conversationId,
          senderType: 'user',
          content,
          isInternal: false,
          createdAt: sentAt,
          updatedAt: sentAt,
          metadata,
        })
        .returning();

      if (!row) return;

      await this.db.db
        .update(conversations)
        .set({
          lastMessageAt: sentAt,
          updatedAt: new Date(),
        })
        .where(eq(conversations.id, conversationId));

      this.realtime.emitConversationEvent(
        params.organizationId,
        conversationId,
        'message_created',
        {
          conversationId,
          message: row,
        },
      );
    } catch (err: any) {
      this.logger.warn(
        `Failed to mirror DT agent outbound into inbox: ${err?.message || err}`,
      );
    }
  }

  /**
   * Broadcasts often land in whatsapp_outbound_template_sends before any CRM
   * conversation exists. When the customer first replies, pull recent sends
   * into the thread (playground-style bubbles).
   */
  async backfillRecentTemplatesForConversation(params: {
    organizationId: string;
    conversationId: string;
    customerPhone: string | null | undefined;
    lookbackDays?: number;
  }): Promise<void> {
    try {
      const phone = String(params.customerPhone || '').trim();
      if (!phone) return;

      const digits = normalizePhoneNumber(phone);
      if (!digits) return;
      const last10 = digits.length >= 10 ? digits.slice(-10) : digits;
      const lookbackDays = params.lookbackDays ?? 14;
      const since = new Date(Date.now() - lookbackDays * 24 * 60 * 60 * 1000);

      const rows = await this.db.db
        .select()
        .from(whatsappOutboundTemplateSends)
        .where(
          and(
            eq(
              whatsappOutboundTemplateSends.organizationId,
              params.organizationId,
            ),
            gte(whatsappOutboundTemplateSends.sentAt, since),
            // Same expression as whatsapp_outbound_template_sends_phone_tail_idx;
            // runs on every inbound reply, so it must not scan the table.
            last10.length >= 10
              ? sql`right(regexp_replace(coalesce(${whatsappOutboundTemplateSends.customerPhone}, ''), '[^0-9]', '', 'g'), 10) = ${last10}`
              : or(
                  eq(whatsappOutboundTemplateSends.customerPhone, phone),
                  eq(whatsappOutboundTemplateSends.customerPhone, digits),
                ),
          ),
        )
        .orderBy(whatsappOutboundTemplateSends.sentAt)
        .limit(50);

      for (const row of rows) {
        await this.mirrorTemplateSend({
          organizationId: params.organizationId,
          conversationId: params.conversationId,
          customerPhone: row.customerPhone,
          templateName: row.templateName,
          templateLanguage: row.templateLanguage,
          providerMessageId: row.providerMessageId,
          raw: row.raw,
          sentAt: row.sentAt,
        });
      }
    } catch (err: any) {
      this.logger.warn(
        `Failed to backfill outbound templates into inbox: ${err?.message || err}`,
      );
    }
  }

  private async findExistingByProviderMessageId(
    organizationId: string,
    providerMessageId: string,
  ): Promise<boolean> {
    const predicates = [
      sql`deleted_at IS NULL
          AND coalesce(metadata->>'providerMessageId','') <> ''
          AND (organization_id, (metadata->>'providerMessageId')) = (${organizationId}::uuid, ${providerMessageId})`,
      sql`deleted_at IS NULL
          AND coalesce(metadata->>'messageId','') <> ''
          AND (organization_id, (metadata->>'messageId')) = (${organizationId}::uuid, ${providerMessageId})`,
      // Later parts of one CRM message (text + product photo) keep their extra ids here.
      sql`deleted_at IS NULL
          AND metadata->'providerMessageIds' @> ${JSON.stringify([providerMessageId])}::jsonb
          AND organization_id = ${organizationId}::uuid`,
    ];
    for (const pred of predicates) {
      const [hit] = await this.db.db
        .select({ id: messages.id })
        .from(messages)
        .where(pred)
        .limit(1);
      if (hit) return true;
    }
    return false;
  }

  private async findRecentOwnSendWithText(
    organizationId: string,
    conversationId: string,
    content: string,
    sentAt: Date,
  ): Promise<boolean> {
    const firstLine = mirrorMatchText(content);
    if (!firstLine) return false;
    const from = new Date(sentAt.getTime() - 10 * 60 * 1000);
    const to = new Date(sentAt.getTime() + 2 * 60 * 1000);
    const rows = await this.db.db
      .select({ content: messages.content })
      .from(messages)
      .where(
        and(
          eq(messages.organizationId, organizationId),
          eq(messages.conversationId, conversationId),
          isNull(messages.deletedAt),
          or(eq(messages.senderType, 'user'), eq(messages.senderType, 'ai')),
          gte(messages.createdAt, from),
          sql`${messages.createdAt} <= ${to}`,
          sql`coalesce(${messages.metadata}->>'source','') <> 'doubletick_agent_outbound_mirror'`,
        ),
      )
      .orderBy(desc(messages.createdAt))
      .limit(20);
    return rows.some((r) => mirrorMatchText(r.content || '', true).includes(firstLine));
  }

  private async findExistingTemplateBubble(
    organizationId: string,
    conversationId: string,
    templateName: string,
  ): Promise<boolean> {
    const [hit] = await this.db.db
      .select({ id: messages.id })
      .from(messages)
      .where(
        and(
          eq(messages.organizationId, organizationId),
          eq(messages.conversationId, conversationId),
          isNull(messages.deletedAt),
          sql`${messages.metadata}->>'templateName' = ${templateName}`,
        ),
      )
      .limit(1);
    return Boolean(hit);
  }

  private async resolveConversationId(
    organizationId: string,
    customerPhone: string,
  ): Promise<string | null> {
    const digits = normalizePhoneNumber(customerPhone);
    if (!digits) return null;
    const last10 = digits.length >= 10 ? digits.slice(-10) : digits;

    const [exact] = await this.db.db
      .select({ id: conversations.id })
      .from(conversations)
      .where(
        and(
          eq(conversations.organizationId, organizationId),
          isNull(conversations.deletedAt),
          or(
            eq(conversations.customerPhone, customerPhone),
            eq(conversations.customerPhone, digits),
            eq(conversations.customerPhone, `91${last10}`),
            eq(conversations.customerPhone, last10),
          ),
        ),
      )
      .orderBy(desc(conversations.updatedAt))
      .limit(1);
    if (exact) return exact.id;

    const [fuzzy] = await this.db.db
      .select({ id: conversations.id })
      .from(conversations)
      .where(
        and(
          eq(conversations.organizationId, organizationId),
          isNull(conversations.deletedAt),
          sql`regexp_replace(coalesce(${conversations.customerPhone}, ''), '\\D', '', 'g') LIKE ${'%' + last10}`,
        ),
      )
      .orderBy(desc(conversations.updatedAt))
      .limit(1);

    return fuzzy?.id || null;
  }
}

/**
 * Text used to tell a DoubleTick-mirrored send apart from our own message:
 * the caption's first line (lowercase, single spaces). Placeholders like
 * "[Image]" or very short text never match. `whole` keeps every line.
 */
export function mirrorMatchText(text: string, whole = false): string {
  const raw = String(text || '');
  const picked = whole
    ? raw
    : raw.split('\n').map((l) => l.trim()).find((l) => l.length > 0) || '';
  const norm = picked.toLowerCase().replace(/\s+/g, ' ').trim();
  if (whole) return norm;
  if (norm.length < 8 || /^\[[a-z]+\]$/.test(norm)) return '';
  return norm;
}
