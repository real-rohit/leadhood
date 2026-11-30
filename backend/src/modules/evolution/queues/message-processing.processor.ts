import { orgModuleOn } from '../../../shared/utils/org-modules-gate.util.js';
import { resolveInstanceAiMode } from '../../../shared/utils/instance-ai-mode.util.js';
import { scheduleAggregationJob } from './schedule-aggregation-job.util.js';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { Injectable, Logger, Inject, Optional, forwardRef } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { INBOUND_TEXT_SAVED_EVENT } from '../../tasks/utils/paused-reply-gate.util.js';
import {
  WHATSAPP_ORDER_RECEIVED_EVENT,
  type WhatsAppOrder,
  type WhatsAppOrderReceivedEvent,
} from '../../../shared/events/commerce.event.js';
import { MessageDeduplicationService } from '../deduplication/message-deduplication.service.js';
import { ConversationResolver } from '../services/conversation.resolver.js';
import { NormalizedMessage } from '../normalization/message.normalizer.js';
import { RealtimeGateway } from '../../../infrastructure/realtime/realtime.gateway.js';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { DatabaseService } from '../../../core/database/database.service.js';
import { isAutoReplyMetadata } from '../../ai/utils/auto-reply.util.js';
import { closedDealHoldOf } from '../../leads/utils/closed-deal-reopen-guard.util.js';
import { eq, and, desc, isNull } from 'drizzle-orm';
import { organizations } from '../../../core/database/schema/organizations.js';
import { InboxService } from '../../inbox/inbox.service.js';
import { conversations } from '../../../core/database/schema/conversations.js';
import { StorageService } from '../../../infrastructure/storage/storage.service.js';
import { NotificationsService } from '../../notifications/notifications.service.js';
import { leads } from '../../../core/database/schema/leads.js';
import { OutboundTemplateInboxMirrorService } from '../services/outbound-template-inbox-mirror.service.js';
import { StatusRepliesService } from '../services/status-replies.service.js';
import { instanceCanRunAi } from '../../ai/utils/phase3-collab-task.util.js';
import { resolveFollowupPolicy } from '../../followups/utils/resolve-followup-policy.util.js';

@Injectable()
@Processor('message-processing', {
  concurrency: 20,
  lockDuration: 90_000,
})
export class MessageProcessingProcessor extends WorkerHost {
  private readonly logger = new Logger(MessageProcessingProcessor.name);

  constructor(
    private readonly deduplicationService: MessageDeduplicationService,
    private readonly conversationResolver: ConversationResolver,
    private readonly realtimeGateway: RealtimeGateway,
    @InjectQueue('message-aggregation')
    private readonly aggregationQueue: Queue,
    private readonly db: DatabaseService,
    @Inject(forwardRef(() => InboxService))
    private readonly inboxService: InboxService,
    private readonly storage: StorageService,
    private readonly notificationsService: NotificationsService,
    private readonly templateInboxMirror: OutboundTemplateInboxMirrorService,
    private readonly statusReplies: StatusRepliesService,
    @Optional() private readonly events?: EventEmitter2,
  ) {
    super();
  }

  async process(
    job: Job<{ organizationId: string; normalizedMessage: NormalizedMessage }>,
  ) {
    const { organizationId, normalizedMessage } = job.data;

    // Convert serialized timestamp string back to a Date object
    if (normalizedMessage && normalizedMessage.timestamp) {
      normalizedMessage.timestamp = new Date(normalizedMessage.timestamp);
    }

    try {
      const claimed = await this.deduplicationService.claimForProcessing(
        normalizedMessage.id,
      );
      if (!claimed) {
        return;
      }

      const resolution = await this.conversationResolver.resolveAndSaveMessage(
        organizationId,
        normalizedMessage,
      );

      if (!resolution) {
        // Message was intentionally dropped (e.g., agent reply on notifier)
        return;
      }

      const { conversation, message } = resolution;
      await this.statusReplies.recordFromInbound(organizationId, normalizedMessage, {
        conversation,
        message,
      });
      // A catalog order ("Place order" in WhatsApp): the commerce module keeps it as a cart on the lead.
      const order = normalizedMessage.extraMetadata?.order as WhatsAppOrder | undefined;
      if (order && !normalizedMessage.fromMe) {
        try {
          const orderEvent: WhatsAppOrderReceivedEvent = {
            organizationId,
            conversationId: conversation.id,
            leadId: conversation.activeLeadId ?? null,
            messageId: message.id,
            providerMessageId: normalizedMessage.id,
            order,
          };
          this.events?.emit(WHATSAPP_ORDER_RECEIVED_EVENT, orderEvent);
        } catch (emitErr) {
          this.logger.warn(`${WHATSAPP_ORDER_RECEIVED_EVENT} emit failed: ${emitErr}`);
        }
      }
      const clientMessage = this.storage.hydrateMessageForClient(message);

      // Emit first so inbox photos/text appear immediately. Template backfill
      // and FCM must not hold the socket event (that delay hid customer media).
      this.realtimeGateway.emitConversationEvent(
        organizationId,
        conversation.id,
        'message_created',
        {
          conversationId: conversation.id,
          message: clientMessage,
          assignedUserId: conversation.assignedUserId ?? null,
        },
      );

      this.realtimeGateway.emitConversationEvent(
        organizationId,
        conversation.id,
        'conversation_updated',
        {
          conversation,
        },
      );

      if (!normalizedMessage.fromMe) {
        void this.templateInboxMirror
          .backfillRecentTemplatesForConversation({
            organizationId,
            conversationId: conversation.id,
            customerPhone: conversation.customerPhone,
          })
          .catch((backfillErr) => {
            this.logger.warn(
              `Outbound template inbox backfill failed: ${backfillErr}`,
            );
          });

        if (
          !isAutoReplyMetadata(message.metadata) &&
          closedDealHoldOf(message.metadata) !== 'hold'
        ) {
          void this.pushIncomingMessageAlert(
            organizationId,
            conversation,
            message.content,
          );
        }
      }

      // The customer's own bot (greeting / away message) is not a customer reply: shown in the
      // inbox, but no push, no AI turn, no paused-reply alert or task (see auto-reply.util.ts).
      if (!normalizedMessage.fromMe && isAutoReplyMetadata(message.metadata)) {
        this.logger.log(
          `Auto-reply from customer's bot in ${conversation.id} — saved, not treated as a reply`,
        );
        return;
      }

      // A customer text message (no media) was saved: listeners that must see every text, AI on or
      // off (vendor chats: links → catalogues, re-profile), run off this. Fire-and-forget.
      if (!normalizedMessage.fromMe) {
        const meta = (message.metadata || {}) as Record<string, unknown>;
        const mediaType = typeof meta.mediaType === 'string' ? meta.mediaType.toLowerCase() : '';
        if ((!mediaType || mediaType === 'text') && String(message.content || '').trim()) {
          try {
            this.events?.emit(INBOUND_TEXT_SAVED_EVENT, {
              organizationId,
              conversationId: conversation.id,
              messageId: message.id,
            });
          } catch (emitErr) {
            this.logger.warn(`${INBOUND_TEXT_SAVED_EVENT} emit failed: ${emitErr}`);
          }
        }
      }

      // A greeting / caption-less media / unclear message on a Won/Lost deal: kept on the closed
      // deal (no Deal #N, no Nayi enquiry), shown in the inbox, no AI turn. Unclear ones already got
      // a Review label + low-priority task in the resolver (closed-deal-reopen-guard.util.ts).
      if (!normalizedMessage.fromMe && closedDealHoldOf(message.metadata)) {
        this.logger.log(
          `Closed-deal message in ${conversation.id} held by the reopen guard — saved, no AI turn`,
        );
        return;
      }

      // Dispatch local event for workflow evaluation ONLY if it's an incoming message
      if (!normalizedMessage.fromMe) {

        const aiMode = await resolveInstanceAiMode(
          this.db,
          normalizedMessage.providerInstanceId,
        );
        // Sales AI switched off for the org (colony workspaces): no AI turn on this chat.
        const canAi =
          instanceCanRunAi(aiMode) &&
          (await orgModuleOn(this.db.db, organizationId, 'salesAi'));

        // Unmute auto-lost / window-closed first. If AI can send, skip the agent
        // task so the customer is not silent and not double-handled.
        if (canAi) {
          try {
            const lifted =
              await this.inboxService.liftSilenceMuteOnCustomerReturn(
                organizationId,
                conversation.id,
              );
            if (lifted) {
              conversation.aiStatus = 'active';
            }
          } catch (liftErr) {
            this.logger.warn(
              `liftSilenceMuteOnCustomerReturn failed: ${liftErr}`,
            );
          }
        }

        const stillPaused =
          conversation.aiStatus === 'paused_by_system' ||
          conversation.aiStatus === 'paused_by_human';
        // Team late → AI answers (owner rule 1 Nov 2026): any real customer message on a chat the
        // AI is not answering (paused for any reason, or an Extract Only number) starts the check.
        // Scheduled here, before the paused-reply notify path, which returns early for imported
        // chats (auto-resume marker) and greetings. The worker decides; this is cheap.
        //
        // Scheduled for ACTIVE chats too, not only already-paused ones: if the AI reply attempt
        // after this point stalls, errors or is Validate-blocked, the chat flips to
        // paused_by_system ("stalled") with NO takeover job — so it never auto-resumes and the
        // customer sits silent (observed: a CTWA lead stuck "Stalled" for 10 h). Scheduling on
        // every real inbound on an AI-capable number guarantees a later stall is covered; the
        // worker skips cheaply (ai_active / already_answered) whenever the AI did answer, and the
        // job id is per-conversation so repeats just reset the timer.
        // Org settings are read once here (also used for the aggregation delay below), so orgs with
        // the takeover off skip the lead lookup + Redis work on every message.
        const [org] =
          canAi || aiMode === 'passive'
            ? await this.db.db
                .select({ settings: organizations.settings })
                .from(organizations)
                .where(eq(organizations.id, organizationId))
            : [];
        const takeoverOn = resolveFollowupPolicy(
          ((org?.settings as Record<string, any>) || {}) as Record<string, any>,
        ).teamLateTakeoverEnabled;
        if (takeoverOn && (canAi || aiMode === 'passive')) {
          try {
            await this.inboxService.scheduleTeamLateTakeoverOnInbound(
              organizationId,
              conversation.id,
            );
          } catch (takeoverErr) {
            this.logger.warn(`Team-late takeover schedule failed: ${takeoverErr}`);
          }
        }
        if (stillPaused) {
          try {
            await this.inboxService.notifyAgentCustomerReplyWhilePaused(
              organizationId,
              conversation.id,
              message.content,
            );
          } catch (notifyErr) {
            this.logger.warn(
              `notifyAgentCustomerReplyWhilePaused failed: ${notifyErr}`,
            );
          }
        }

        // Skip message aggregation on passive/disabled instances (background extract only)
        if (!canAi) {
          this.logger.log(
            `Skipping aggregation for ${conversation.id}: instance_ai_mode=${aiMode} (passive_instance)`,
          );
          return;
        }

        // Do not queue AI aggregation when automation is paused — saves LLM tokens
        // and avoids running extraction/routing only to suppress the final reply.
        if (conversation.aiStatus !== 'active') {
          this.logger.debug(
            `Skipping aggregation for ${conversation.id}: ai_status=${conversation.aiStatus}`,
          );
          return;
        }

        // Fetch message aggregation delay from organization settings
        const aiSettings = org?.settings?.aiSettings || {};
        const aggregationDelayMs =
          typeof aiSettings.messageAggregationDelay === 'number'
            ? aiSettings.messageAggregationDelay * 1000
            : 15000;

        // Debounced per conversation; a message sent while the previous burst's AI turn is still
        // running gets its own follow-up job instead of being dropped (see the util).
        await scheduleAggregationJob(
          this.aggregationQueue as any,
          {
            organizationId,
            conversationId: conversation.id,
            providerInstanceId: normalizedMessage.providerInstanceId,
            channel: normalizedMessage.channel,
          },
          {
            delayMs: aggregationDelayMs, // dynamic aggregation window
            warn: (msg) => this.logger.warn(msg),
          },
        );
      }
    } catch (error: any) {
      this.logger.error(
        `Failed to process message ${normalizedMessage.id}`,
        error.stack,
      );
      throw error;
    }
  }

  private async pushIncomingMessageAlert(
    organizationId: string,
    conversation: {
      id: string;
      assignedUserId?: string | null;
      activeLeadId?: string | null;
      customerPhone?: string | null;
    },
    content: string,
  ) {
    let assignedUserId = conversation.assignedUserId ?? null;

    let leadName: string | null = null;
    let leadId = conversation.activeLeadId ?? null;
    try {
      if (leadId) {
        const [lead] = await this.db.db
          .select({
            id: leads.id,
            name: leads.name,
            assignedUserId: leads.assignedUserId,
          })
          .from(leads)
          .where(
            and(
              eq(leads.id, leadId),
              eq(leads.organizationId, organizationId),
              isNull(leads.deletedAt),
            ),
          )
          .limit(1);
        leadName = lead?.name ?? null;
        if (!assignedUserId) assignedUserId = lead?.assignedUserId ?? null;
      } else {
        const [lead] = await this.db.db
          .select({
            id: leads.id,
            name: leads.name,
            assignedUserId: leads.assignedUserId,
          })
          .from(leads)
          .where(
            and(
              eq(leads.organizationId, organizationId),
              eq(leads.conversationId, conversation.id),
              isNull(leads.deletedAt),
            ),
          )
          .orderBy(desc(leads.updatedAt))
          .limit(1);
        leadId = lead?.id ?? null;
        leadName = lead?.name ?? null;
        if (!assignedUserId) assignedUserId = lead?.assignedUserId ?? null;
      }
    } catch (_) {
      // Non-fatal — still push with phone fallback.
    }

    if (!assignedUserId) return;

    const preview = String(content || '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 120);
    const title =
      leadName?.trim() || conversation.customerPhone || 'New message';

    await this.notificationsService.pushIncomingMessage(assignedUserId, {
      title,
      body: preview || 'You have a new inbox message',
      conversationId: conversation.id,
      leadId,
      organizationId,
    });
  }
}
