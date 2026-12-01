import { Injectable, Logger, Optional } from '@nestjs/common';
import { and, eq, or, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { whatsappInstances } from '../../../core/database/schema/whatsapp.js';
import { conversations } from '../../../core/database/schema/conversations.js';
import {
  whatsappStatusPosts,
  whatsappStatusReplies,
} from '../../../core/database/schema/whatsapp_status.js';
import type { NormalizedMessage } from '../normalization/message.normalizer.js';
import { statusReplyIntent, type StatusReplyContext } from '../utils/status-reply.util.js';
import { marketingMaterials } from '../../../core/database/schema/marketing_materials.js';
import { EscalationTaskService } from '../../tasks/escalation-task.service.js';

/**
 * Records a customer's reply to one of our WhatsApp Statuses (Status planner). Lives in the
 * Evolution module because the inbound pipeline calls it; it only touches the database.
 */
@Injectable()
export class StatusRepliesService {
  private readonly logger = new Logger(StatusRepliesService.name);

  constructor(
    private readonly database: DatabaseService,
    @Optional() private readonly escalation?: EscalationTaskService,
  ) {}

  async recordFromInbound(
    organizationId: string,
    normalized: NormalizedMessage,
    saved: { message: { id: string }; conversation: { id: string; activeLeadId?: string | null } },
  ): Promise<void> {
    const ctx = normalized.extraMetadata?.statusReply as StatusReplyContext | undefined;
    if (!ctx?.statusMessageId || normalized.fromMe) return;
    const db = this.database.db;
    try {
      const [instance] = await db
        .select({ id: whatsappInstances.id })
        .from(whatsappInstances)
        .where(
          and(
            eq(whatsappInstances.organizationId, organizationId),
            eq(whatsappInstances.providerInstanceId, normalized.providerInstanceId),
          ),
        )
        .limit(1);
      if (!instance) return;
      const [post] = await db
        .select({ id: whatsappStatusPosts.id, text: whatsappStatusPosts.text, materialName: marketingMaterials.name })
        .from(whatsappStatusPosts)
        .leftJoin(marketingMaterials, eq(marketingMaterials.id, whatsappStatusPosts.materialId))
        .where(
          and(
            eq(whatsappStatusPosts.whatsappInstanceId, instance.id),
            // A status sent in parts has one message id per part.
            or(
              eq(whatsappStatusPosts.providerMessageId, ctx.statusMessageId),
              sql`${whatsappStatusPosts.providerMessageIds} ? ${ctx.statusMessageId}`,
            ),
          ),
        )
        .limit(1);
      // The resolver's conversation object can predate the lead it just attached: read it fresh.
      const [conv] = await db
        .select({ activeLeadId: conversations.activeLeadId })
        .from(conversations)
        .where(eq(conversations.id, saved.conversation.id))
        .limit(1);
      const inserted = await db
        .insert(whatsappStatusReplies)
        .values({
          organizationId,
          whatsappInstanceId: instance.id,
          statusPostId: post?.id ?? null,
          statusMessageId: ctx.statusMessageId,
          conversationId: saved.conversation.id,
          messageId: saved.message.id,
          leadId: conv?.activeLeadId ?? saved.conversation.activeLeadId ?? null,
          customerPhone: normalized.customerPhone,
          customerName: normalized.customerName || null,
          content: (normalized.content || '').slice(0, 2000) || null,
        })
        .onConflictDoNothing()
        .returning({ id: whatsappStatusReplies.id });
      if (inserted.length && post) {
        await db
          .update(whatsappStatusPosts)
          .set({ replyCount: sql`${whatsappStatusPosts.replyCount} + 1` })
          .where(eq(whatsappStatusPosts.id, post.id));
      }
      // "Rate?" / "details bhejo" on a Status: the lead's owner gets a follow-up task.
      const leadId = conv?.activeLeadId ?? saved.conversation.activeLeadId ?? null;
      const intent = statusReplyIntent(normalized.content);
      if (inserted.length && intent && leadId && this.escalation) {
        await this.escalation.onStatusReplyInterest({
          organizationId,
          leadId,
          conversationId: saved.conversation.id,
          intent,
          replyText: normalized.content || '',
          statusLabel: (post?.text || post?.materialName || ctx.quotedCaption || '').replace(/\s*\(captions\)$/i, '') || null,
        });
      }
    } catch (err) {
      // Never break message intake over bookkeeping.
      this.logger.warn(`Status reply not recorded: ${(err as Error).message}`);
    }
  }
}
