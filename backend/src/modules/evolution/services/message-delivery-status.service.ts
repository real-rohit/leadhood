import { Injectable, Logger } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { messages } from '../../../core/database/schema/conversations.js';
import { RealtimeGateway } from '../../../infrastructure/realtime/realtime.gateway.js';
import { StorageService } from '../../../infrastructure/storage/storage.service.js';
import {
  MessageDeliveryStatus,
  shouldApplyDeliveryStatus,
} from '../utils/message-delivery-status.util.js';

@Injectable()
export class MessageDeliveryStatusService {
  private readonly logger = new Logger(MessageDeliveryStatusService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly realtimeGateway: RealtimeGateway,
    private readonly storage: StorageService,
  ) {}

  async updateByMessageId(params: {
    messageId: string;
    organizationId?: string;
    status: MessageDeliveryStatus;
    providerMessageId?: string | null;
    error?: string | null;
    emitRealtime?: boolean;
  }) {
    const [existing] = await this.db.db
      .select()
      .from(messages)
      .where(
        params.organizationId
          ? and(
              eq(messages.id, params.messageId),
              eq(messages.organizationId, params.organizationId),
            )
          : eq(messages.id, params.messageId),
      )
      .limit(1);

    if (!existing) return null;
    return this.applyUpdate(existing, params);
  }

  async updateByProviderMessageId(params: {
    providerMessageId: string;
    organizationId?: string;
    status: MessageDeliveryStatus;
    error?: string | null;
    emitRealtime?: boolean;
  }) {
    const id = params.providerMessageId;
    if (!id) return null;

    const existing = await this.findByProviderMessageId(
      id,
      params.organizationId,
    );

    if (!existing) {
      this.logger.debug(
        `No message found for providerMessageId=${id} (status=${params.status})`,
      );
      return null;
    }

    return this.applyUpdate(existing, {
      status: params.status,
      providerMessageId: id,
      error: params.error,
      emitRealtime: params.emitRealtime,
      // A status webhook from the provider = WhatsApp itself acked the message (server ack and
      // up). The send-time "sent" only means Evolution took it; the deaf-number watchdog needs
      // the difference.
      providerAck: params.status !== 'failed' && params.status !== 'pending',
    });
  }

  /**
   * Raw row-constructor so Postgres hits messages_org_provider_message_id_idx.
   * Drizzle column refs wrap the JSON expr in extra parens and the planner
   * rewrites it to AND-filters, which seq-scan the whole table (org n_distinct=1).
   */
  private async findByProviderMessageId(
    id: string,
    organizationId?: string,
  ): Promise<typeof messages.$inferSelect | null> {
    if (organizationId) {
      const keyed = [
        sql`deleted_at IS NULL
            AND coalesce(metadata->>'providerMessageId','') <> ''
            AND (organization_id, (metadata->>'providerMessageId')) = (${organizationId}::uuid, ${id})`,
        sql`deleted_at IS NULL
            AND coalesce(metadata->>'messageId','') <> ''
            AND (organization_id, (metadata->>'messageId')) = (${organizationId}::uuid, ${id})`,
      ];
      for (const pred of keyed) {
        const [row] = await this.db.db
          .select()
          .from(messages)
          .where(pred)
          .limit(1);
        if (row) return row;
      }
      return null;
    }
    const [row] = await this.db.db
      .select()
      .from(messages)
      .where(
        sql`deleted_at IS NULL AND (metadata->>'providerMessageId') = ${id}`,
      )
      .limit(1);
    return row ?? null;
  }

  private async applyUpdate(
    existing: typeof messages.$inferSelect,
    params: {
      status: MessageDeliveryStatus;
      providerMessageId?: string | null;
      error?: string | null;
      emitRealtime?: boolean;
      providerAck?: boolean;
    },
  ) {
    const meta = {
      ...((existing.metadata as Record<string, unknown>) || {}),
    };
    const current = meta.deliveryStatus as string | undefined;
    const markAck = Boolean(params.providerAck && !meta.providerAckAt);
    if (markAck) meta.providerAckAt = new Date().toISOString();

    if (!shouldApplyDeliveryStatus(current, params.status)) {
      // Server ack on a message already saved as "sent": keep the status, save the ack time.
      if (
        markAck &&
        !(
          params.providerMessageId &&
          !meta.providerMessageId &&
          params.status !== 'failed'
        )
      ) {
        const [updated] = await this.db.db
          .update(messages)
          .set({ metadata: meta, updatedAt: new Date() })
          .where(eq(messages.id, existing.id))
          .returning();
        return updated || existing;
      }
      // Still attach provider id if missing
      if (
        params.providerMessageId &&
        !meta.providerMessageId &&
        params.status !== 'failed'
      ) {
        meta.providerMessageId = params.providerMessageId;
        meta.messageId = meta.messageId || params.providerMessageId;
        const ids = Array.isArray(meta.providerMessageIds)
          ? [...(meta.providerMessageIds as string[])]
          : [];
        if (!ids.includes(params.providerMessageId)) {
          ids.push(params.providerMessageId);
        }
        meta.providerMessageIds = ids;
        const [updated] = await this.db.db
          .update(messages)
          .set({ metadata: meta, updatedAt: new Date() })
          .where(eq(messages.id, existing.id))
          .returning();
        return updated || existing;
      }
      // A later part of the same CRM message (e.g. the product photo sent after the
      // text) gets its own provider id. Record it, or the provider's status webhook
      // for that part is mirrored back into the inbox as a second, unloadable bubble.
      const knownIds = Array.isArray(meta.providerMessageIds)
        ? [...(meta.providerMessageIds as string[])]
        : [];
      if (
        params.providerMessageId &&
        params.status !== 'failed' &&
        params.providerMessageId !== meta.providerMessageId &&
        !knownIds.includes(params.providerMessageId)
      ) {
        knownIds.push(params.providerMessageId);
        meta.providerMessageIds = knownIds;
        const [updated] = await this.db.db
          .update(messages)
          .set({ metadata: meta, updatedAt: new Date() })
          .where(eq(messages.id, existing.id))
          .returning();
        return updated || existing;
      }
      return existing;
    }

    meta.deliveryStatus = params.status;
    meta.deliveryStatusAt = new Date().toISOString();

    if (params.providerMessageId) {
      meta.providerMessageId = params.providerMessageId;
      meta.messageId = meta.messageId || params.providerMessageId;
      const ids = Array.isArray(meta.providerMessageIds)
        ? [...(meta.providerMessageIds as string[])]
        : [];
      if (!ids.includes(params.providerMessageId)) {
        ids.push(params.providerMessageId);
      }
      meta.providerMessageIds = ids;
    }

    if (params.status === 'failed') {
      if (params.error) meta.deliveryError = params.error;
    } else {
      delete meta.deliveryError;
    }

    const [updated] = await this.db.db
      .update(messages)
      .set({ metadata: meta, updatedAt: new Date() })
      .where(eq(messages.id, existing.id))
      .returning();

    if (!updated) return existing;

    if (params.emitRealtime !== false) {
      const clientMessage = this.storage.hydrateMessageForClient(updated);
      this.realtimeGateway.emitConversationEvent(
        updated.organizationId,
        updated.conversationId,
        'message_updated',
        {
          conversationId: updated.conversationId,
          message: clientMessage,
        },
      );
    }

    return updated;
  }
}
