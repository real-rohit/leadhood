import { Processor, WorkerHost } from '@nestjs/bullmq';
import { queueJobId } from '../../../shared/utils/job-id.util.js';
import { Job, Queue } from 'bullmq';
import { Injectable, Logger, type OnModuleInit, Optional } from '@nestjs/common';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  whatsappWebhookLogs,
  whatsappInstances,
} from '../../../core/database/schema/whatsapp.js';
import { whatsappOutboundTemplateSends } from '../../../core/database/schema/whatsapp_outbound_template_sends.js';
import {
  broadcastRecipients,
  broadcastEvents,
} from '../../../core/database/schema/broadcasts.js';
import { RealtimeGateway } from '../../../infrastructure/realtime/realtime.gateway.js';
import { randomUUID } from 'crypto';
import { and, eq, gte, sql } from 'drizzle-orm';
import {
  MessageNormalizer,
  type NormalizedMessage,
} from '../normalization/message.normalizer.js';
import { DoubletickMessageNormalizer } from '../normalization/doubletick-message.normalizer.js';
import { MetaCloudMessageNormalizer } from '../normalization/meta-cloud-message.normalizer.js';
import { InjectQueue } from '@nestjs/bullmq';
import {
  connectionEventTime,
  decideConnectionWebhook,
  extractConnectionStateFromWebhook,
} from '../utils/evolution-connection-state.util.js';
import { connectionMetaSql } from '../utils/connection-meta.sql.js';
import { WrongNumberGuardService } from '../services/wrong-number-guard.service.js';
import { linkedNumberFromWebhook } from '../utils/linked-number.util.js';
import {
  extractOutboundAgentMessage,
  extractOutboundTemplateStatus,
} from '../utils/doubletick-payload.util.js';
import { MessageDeliveryStatusService } from '../services/message-delivery-status.service.js';
import {
  extractDoubletickStatusError,
  extractEvolutionUpdateFields,
  mapDoubletickStatus,
  mapEvolutionAck,
  shouldApplyDeliveryStatus,
  type MessageDeliveryStatus,
} from '../utils/message-delivery-status.util.js';
import { OutboundTemplateInboxMirrorService } from '../services/outbound-template-inbox-mirror.service.js';
import { WhatsappGroupsService } from '../services/whatsapp-groups.service.js';
import { EvolutionInboundCatchupService } from '../services/evolution-inbound-catchup.service.js';
import {
  isBullCustomIdColonError,
  isBullJobAlreadyExistsError,
  messageJobPriority,
  safeBullJobId,
  webhookJobPriority,
} from './inbound-priority.js';
import { extractGroupBotMessages } from '../../block-bot/extract-group-bot-messages.util.js';
import { normalizeGroupJid } from '../../block-bot/block-bot.types.js';
import { findGroupMember, isAllowedGroupSender, ownNumberPostCounts, senderCan } from '../utils/group-action.util.js';
import { GROUP_BOT_QUEUE } from '../../block-bot/block-bot.constants.js';
import { EvolutionLidMapService } from '../services/evolution-lid-map.service.js';
import { DomainEventsService } from '../../ai-employees/events/domain-events.service.js';
import { MetaCloudHealthService } from '../services/meta-cloud-health.service.js';
import { metaCloudErrorFromStatus } from '../utils/meta-cloud-template.util.js';
import { SUPPORT_DESK_QUEUE } from '../../support-desk/support-desk.constants.js';
import { approvalDmPhoneFor, approvalGroupIdFor, groupMsgForDmCopy, sentGroupPosts, supportDeskSettings } from '../../support-desk/support-desk.util.js';
import { quotedMessageId } from '../../block-bot/group-entry-change.util.js';
import { RedisService } from '../../../core/redis/redis.service.js';

@Injectable()
@Processor('evolution-webhooks', {
  concurrency: 12,
  lockDuration: 120_000,
})
export class EvolutionWebhooksProcessor
  extends WorkerHost
  implements OnModuleInit
{
  private readonly logger = new Logger(EvolutionWebhooksProcessor.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly normalizer: MessageNormalizer,
    private readonly doubletickNormalizer: DoubletickMessageNormalizer,
    private readonly metaCloudNormalizer: MetaCloudMessageNormalizer,
    private readonly deliveryStatus: MessageDeliveryStatusService,
    private readonly templateInboxMirror: OutboundTemplateInboxMirrorService,
    private readonly whatsappGroups: WhatsappGroupsService,
    @InjectQueue('message-processing')
    private readonly messageProcessingQueue: Queue,
    @InjectQueue('evolution-webhooks')
    private readonly evolutionWebhooksQueue: Queue,
    @InjectQueue(GROUP_BOT_QUEUE)
    private readonly groupBotQueue: Queue,
    @InjectQueue(SUPPORT_DESK_QUEUE)
    private readonly supportDeskQueue: Queue,
    private readonly realtimeGateway: RealtimeGateway,
    private readonly lidMap: EvolutionLidMapService,
    private readonly redis: RedisService,
    /** AI Employees v2 outbox; a no-op unless aiEmployeesV2 is on. */
    @Optional() private readonly domainEvents?: DomainEventsService,
    @Optional() private readonly metaCloudHealth?: MetaCloudHealthService,
    @Optional() private readonly wrongNumberGuard?: WrongNumberGuardService,
    @Optional() private readonly catchup?: EvolutionInboundCatchupService,
  ) {
    super();
  }

  onModuleInit() {
    void this.requeuePendingWebhookLogs().catch((err) => {
      this.logger.error(
        `Failed to requeue pending WhatsApp webhooks: ${err?.message || err}`,
      );
    });
  }

  async process(
    job: Job<{ logId: string; payload: any; providerInstanceId?: string }>,
  ) {
    const { logId, payload, providerInstanceId: dtInstanceId } = job.data;

    if (job.name === GROUP_BACKUP_CHECK_JOB) {
      const d = job.data as unknown as GroupBackupCheckJob;
      await this.catchup?.rescueFromBackup(d.organizationId, d.backup, d.payload);
      return;
    }

    try {
      if (job.name === 'process-doubletick-status-update') {
        await this.handleDoubletickStatusUpdate(payload, dtInstanceId);
        await this.updateLogStatus(logId, 'processed');
        return;
      }
      if (job.name === 'process-meta-cloud-status-update') {
        await this.handleMetaCloudStatusUpdate(payload, dtInstanceId);
        await this.updateLogStatus(logId, 'processed');
        return;
      }
      if (job.name === 'process-meta-cloud-account-event') {
        // Template status / quality, number quality / name, account updates.
        await this.metaCloudHealth?.applyWebhook(
          String(payload?.wabaId || ''),
          String(payload?.field || ''),
          payload?.value || {},
        );
        await this.updateLogStatus(logId, 'processed');
        return;
      }

      const isDoubletick = job.name === 'process-doubletick-webhook';
      const isMetaCloud = job.name === 'process-meta-cloud-webhook';
      // WABA providers: no Evolution connection/group events in their payloads.
      const isWabaProvider = isDoubletick || isMetaCloud;
      const providerInstanceId = isDoubletick
        ? dtInstanceId || payload.to
        : isMetaCloud
          ? dtInstanceId || payload?.metadata?.phone_number_id
          : payload.instance;

      let baseProviderInstanceId = providerInstanceId;
      if (
        typeof providerInstanceId === 'string' &&
        providerInstanceId.startsWith('playground_instance_')
      ) {
        baseProviderInstanceId = providerInstanceId.split('_agent_')[0];
      }

      // Find the associated organization instance
      const [instance] = await this.db.db
        .select()
        .from(whatsappInstances)
        .where(
          eq(whatsappInstances.providerInstanceId, baseProviderInstanceId),
        );

      if (!instance) {
        this.logger.warn(
          `Instance not found for providerInstanceId: ${providerInstanceId}`,
        );
        await this.updateLogStatus(logId, 'failed', 'Instance not found');
        return;
      }

      if (
        payload.event === 'CONNECTION_UPDATE' ||
        payload.event === 'connection.update'
      ) {
        const state = extractConnectionStateFromWebhook(payload);
        if (!state) {
          await this.updateLogStatus(logId, 'processed');
          return;
        }

        const eventAt = connectionEventTime(payload);
        // A QR scanned with a different phone than the saved number: unlink it and never mark
        // it connected (it would send from the wrong WhatsApp number). Stale events are skipped.
        const lastEventAt = (instance.metadata as any)?.connectionEventAt as string | undefined;
        const stale = Boolean(eventAt && lastEventAt && eventAt < lastEventAt);
        if (
          state === 'open' &&
          !isWabaProvider &&
          !stale &&
          this.wrongNumberGuard &&
          (await this.wrongNumberGuard.checkOpen(instance, linkedNumberFromWebhook(payload))) ===
            'blocked'
        ) {
          await this.updateLogStatus(logId, 'processed');
          return;
        }
        const decision = decideConnectionWebhook({
          state,
          statusReason: payload.data?.statusReason,
          eventAt,
          currentStatus: instance.status,
          meta: instance.metadata as any,
        });
        if (decision.action === 'set') {
          await this.db.db
            .update(whatsappInstances)
            .set({
              status: decision.status,
              metadata: connectionMetaSql(
                eventAt ?? new Date().toISOString(),
                decision.loggedOut,
              ),
              updatedAt: new Date(),
            })
            .where(eq(whatsappInstances.id, instance.id));
          if (decision.status === 'DISCONNECTED' && instance.status !== 'DISCONNECTED')
            void this.domainEvents?.whatsappNumberDisconnected({ organizationId: instance.organizationId, instanceId: instance.id, provider: isDoubletick ? 'doubletick' : isMetaCloud ? 'meta_cloud' : 'evolution', loggedOut: decision.loggedOut, at: eventAt });
          if (decision.loggedOut) {
            this.logger.warn(
              `WhatsApp logged out ${instance.providerInstanceId} (${instance.phoneNumber ?? 'no phone'}): needs a new QR scan`,
            );
          }
          this.realtimeGateway.emitToOrganization(
            instance.organizationId,
            'instance.status.changed',
            { instanceId: instance.id, status: decision.status, phoneNumber: instance.phoneNumber },
          );
        }

        await this.updateLogStatus(logId, 'processed');
        return;
      }

      if (
        payload.event === 'MESSAGES_UPDATE' ||
        payload.event === 'messages.update'
      ) {
        await this.handleEvolutionStatusUpdate(
          payload,
          instance.organizationId,
        );
        await this.updateLogStatus(logId, 'processed');
        return;
      }

      // LID-only chats ("AI from Meta" on the number): remember LID → phone pairs and fill the
      // phone in where WhatsApp left it out, so the message reaches the right customer.
      if (!isWabaProvider && isEvolutionUpsertEvent(payload?.event)) {
        await this.lidMap.rememberFromPayload(payload);
        await this.lidMap.fillMissingPhones(payload);
      }

      const normalizedMessages = isDoubletick
        ? this.doubletickNormalizer.normalize(payload)
        : isMetaCloud
          ? this.metaCloudNormalizer.normalize(payload)
          : this.normalizer.normalize(payload);

      // Enqueue 1:1 chat messages first so customer photos are not stuck
      // behind group ingest on the same webhook worker.
      // Allowlisted WhatsApp groups → block bot (no inbox/AI)
      if (!isWabaProvider) {
        await this.enqueueGroupBotJobs(payload, instance);
        await this.queueApprovalCopies(payload, instance);
      }

      for (const message of normalizedMessages) {
        // Ensure the normalized message uses the correct database providerInstanceId
        // For playground, preserve the original string to keep agentId attached
        if (
          typeof providerInstanceId === 'string' &&
          providerInstanceId.startsWith('playground_instance_')
        ) {
          message.providerInstanceId = providerInstanceId;
        } else {
          message.providerInstanceId = instance.providerInstanceId;
        }

        // A reply to a personal copy of an approval post is a YES / NO / question for the
        // support desk, not a sales chat: it never reaches the inbox AI.
        if (!isWabaProvider && (await this.routeApprovalDm(instance, message))) continue;

        await this.enqueueNormalizedMessage(instance.organizationId, message);
      }

      if (!isWabaProvider) {
        const groupMessages = this.normalizer.normalizeGroups(payload);
        if (groupMessages.length > 0) {
          await this.whatsappGroups.ingestNormalized(
            instance.organizationId,
            instance,
            groupMessages,
          );
          await this.queueGroupBackupCheck(payload, instance);
        }
      }

      await this.updateLogStatus(logId, 'processed');
    } catch (error: any) {
      this.logger.error(`Failed to process webhook log ${logId}`, error.stack);
      await this.updateLogStatus(logId, 'failed', error.message);
      throw error;
    }
  }

  /**
   * WhatsApp Cloud API `statuses[]` (sent / delivered / read / failed) for
   * messages our app sent. Webhook `value` is one change for one number.
   */
  private async handleMetaCloudStatusUpdate(
    value: any,
    phoneNumberId?: string,
  ) {
    const providerInstanceId = phoneNumberId || value?.metadata?.phone_number_id;
    if (!providerInstanceId) return;
    const [instance] = await this.db.db
      .select({ organizationId: whatsappInstances.organizationId })
      .from(whatsappInstances)
      .where(eq(whatsappInstances.providerInstanceId, String(providerInstanceId)));

    for (const status of value?.statuses || []) {
      const providerMessageId = String(status?.id || '').trim();
      const mapped = mapDoubletickStatus(status?.status);
      if (!providerMessageId || !mapped) continue;
      // Readable text per Meta code (131047 window closed, 131026 undeliverable, 131049
      // marketing limit, 130472 experiment, 132xxx template) instead of Meta's raw title.
      const error = mapped === 'failed' ? metaCloudErrorFromStatus(status).message : null;
      await this.deliveryStatus.updateByProviderMessageId({
        providerMessageId,
        organizationId: instance?.organizationId,
        status: mapped,
        ...(error ? { error } : {}),
      });
      await this.updateBroadcastRecipientDelivery(
        providerMessageId,
        instance?.organizationId,
        mapped,
        error,
      );
    }
  }

  private async handleDoubletickStatusUpdate(
    payload: any,
    dtInstanceId?: string,
  ) {
    const providerInstanceId =
      dtInstanceId || payload.from || 'unknown_doubletick_instance';
    const [instance] = await this.db.db
      .select()
      .from(whatsappInstances)
      .where(eq(whatsappInstances.providerInstanceId, providerInstanceId));

    if (instance) {
      const outbound = extractOutboundTemplateStatus(payload);
      if (outbound) {
        await this.db.db
          .insert(whatsappOutboundTemplateSends)
          .values({
            id: randomUUID(),
            organizationId: instance.organizationId,
            whatsappInstanceId: instance.id,
            customerPhone: outbound.customerPhone,
            providerMessageId: outbound.providerMessageId,
            templateName: outbound.templateName,
            templateLanguage: outbound.templateLanguage,
            sentAt: payload.statusTimestamp
              ? new Date(payload.statusTimestamp)
              : new Date(),
            raw: payload,
          })
          .onConflictDoNothing();

        await this.templateInboxMirror.mirrorTemplateSend({
          organizationId: instance.organizationId,
          customerPhone: outbound.customerPhone,
          templateName: outbound.templateName,
          templateLanguage: outbound.templateLanguage,
          providerMessageId: outbound.providerMessageId,
          raw: payload,
          sentAt: payload.statusTimestamp
            ? new Date(payload.statusTimestamp)
            : new Date(),
        });
      }

      // Free-text / media sent from DoubleTick UI (not CRM) — only status
      // webhooks carry the body; mirror into inbox so AI + agents see them.
      const agentOutbound = extractOutboundAgentMessage(payload);
      if (agentOutbound) {
        await this.templateInboxMirror.mirrorAgentOutboundSend({
          organizationId: instance.organizationId,
          customerPhone: agentOutbound.customerPhone,
          providerMessageId: agentOutbound.providerMessageId,
          content: agentOutbound.content,
          messageType: agentOutbound.messageType,
          mediaUrl: agentOutbound.mediaUrl,
          fileName: agentOutbound.fileName,
          sentByPhone: agentOutbound.sentByPhone,
          assignedToPhone: agentOutbound.assignedToPhone,
          deliveryStatus: agentOutbound.status,
          raw: payload,
          sentAt: payload.statusTimestamp
            ? new Date(payload.statusTimestamp)
            : new Date(),
        });
      }
    }

    const providerMessageId = String(
      payload.messageId || payload.id || '',
    ).trim();
    const mapped = mapDoubletickStatus(payload.status);
    if (!providerMessageId || !mapped) return;

    if (mapped === 'failed') {
      const error = extractDoubletickStatusError(payload);
      await this.deliveryStatus.updateByProviderMessageId({
        providerMessageId,
        organizationId: instance?.organizationId,
        status: mapped,
        error,
      });
      await this.updateBroadcastRecipientDelivery(
        providerMessageId,
        instance?.organizationId,
        mapped,
        error,
      );
    } else {
      await this.deliveryStatus.updateByProviderMessageId({
        providerMessageId,
        organizationId: instance?.organizationId,
        status: mapped,
      });
      await this.updateBroadcastRecipientDelivery(
        providerMessageId,
        instance?.organizationId,
        mapped,
        null,
      );
    }
  }

  /**
   * Mirrors the confirmed delivery status onto broadcastRecipients (matched by
   * providerMessageId, set at send time in broadcasts.worker.ts) so the
   * broadcast speed graph/ETA reflect real WhatsApp delivery instead of just
   * "DoubleTick accepted the API call" — and appends to the broadcast's live
   * log. A no-op for messages sent outside a broadcast (no matching row).
   */
  private async updateBroadcastRecipientDelivery(
    providerMessageId: string,
    organizationId: string | undefined,
    status: MessageDeliveryStatus,
    error: string | null,
  ) {
    // mapDoubletickStatus() never actually returns 'pending' — this just keeps
    // the function's input type matching the util's own return type.
    if (status === 'pending') return;
    const where = organizationId
      ? and(
          eq(broadcastRecipients.providerMessageId, providerMessageId),
          eq(broadcastRecipients.organizationId, organizationId),
        )
      : eq(broadcastRecipients.providerMessageId, providerMessageId);
    const [recipient] = await this.db.db
      .select()
      .from(broadcastRecipients)
      .where(where)
      .limit(1);
    if (!recipient) return;
    if (!shouldApplyDeliveryStatus(recipient.deliveryStatus, status)) return;

    await this.db.db
      .update(broadcastRecipients)
      .set({
        deliveryStatus: status,
        deliveredAt: recipient.deliveredAt ?? new Date(),
        ...(status === 'failed'
          ? {
              status: 'failed' as const,
              error: error?.slice(0, 2000) ?? recipient.error,
            }
          : {}),
        updatedAt: new Date(),
      })
      .where(eq(broadcastRecipients.id, recipient.id));

    const who = recipient.phoneE164 || recipient.leadId;
    const detail =
      status === 'failed'
        ? `Delivery failed for ${who}: ${error || 'unknown reason'}`
        : status === 'sent'
          ? `Confirmed sent to ${who}` // distinct from the worker's optimistic "Sent to" at API-accept time
          : `${status[0].toUpperCase()}${status.slice(1)} to ${who}`;
    try {
      await this.db.db.insert(broadcastEvents).values({
        organizationId: recipient.organizationId,
        broadcastId: recipient.broadcastId,
        recipientId: recipient.id,
        event: status,
        detail,
      });
      this.realtimeGateway.emitToOrganization(
        recipient.organizationId,
        'broadcast_event',
        {
          broadcastId: recipient.broadcastId,
          event: status,
          detail,
          createdAt: new Date().toISOString(),
        },
      );
    } catch (err: any) {
      this.logger.warn(
        `Failed to log broadcast delivery event: ${err?.message || err}`,
      );
    }
  }

  private async handleEvolutionStatusUpdate(
    payload: any,
    organizationId: string,
  ) {
    const updates = Array.isArray(payload?.data)
      ? payload.data
      : [payload?.data ?? payload];

    for (const item of updates) {
      const { providerMessageId, ack, error } = extractEvolutionUpdateFields({
        ...payload,
        data: item,
      });
      if (!providerMessageId) continue;

      const mapped = mapEvolutionAck(ack);
      if (!mapped) continue;

      await this.deliveryStatus.updateByProviderMessageId({
        providerMessageId,
        organizationId,
        status: mapped,
        error: mapped === 'failed' ? error : null,
      });
    }
  }

  private async enqueueNormalizedMessage(
    organizationId: string,
    message: NormalizedMessage,
  ) {
    const data = {
      organizationId,
      normalizedMessage: message,
    };
    const opts = {
      jobId: safeBullJobId('msg', organizationId, message.id),
      priority: messageJobPriority(message),
      removeOnComplete: 1000,
      removeOnFail: 5000,
    };
    try {
      await this.messageProcessingQueue.add('process-message', data, opts);
    } catch (err) {
      if (isBullJobAlreadyExistsError(err)) return;
      if (!isBullCustomIdColonError(err)) throw err;
      const { jobId: _ignored, ...withoutId } = opts;
      await this.messageProcessingQueue.add('process-message', data, withoutId);
    }
  }

  /**
   * Photo-deploy jobIds used `:` which BullMQ rejects, so Evolution got 500
   * after the row was already inserted as pending. Re-queue those so inbound
   * text/photos are not dropped.
   */
  private async requeuePendingWebhookLogs(): Promise<void> {
    const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const rows = await this.db.db
      .select({
        id: whatsappWebhookLogs.id,
        payload: whatsappWebhookLogs.payload,
        eventType: whatsappWebhookLogs.eventType,
        providerInstanceId: whatsappWebhookLogs.providerInstanceId,
      })
      .from(whatsappWebhookLogs)
      .where(
        and(
          eq(whatsappWebhookLogs.processingStatus, 'pending'),
          gte(whatsappWebhookLogs.createdAt, cutoff),
        ),
      )
      .orderBy(
        sql`CASE
          WHEN lower(${whatsappWebhookLogs.eventType}) IN ('messages.upsert', 'messages_upsert') THEN 0
          WHEN lower(${whatsappWebhookLogs.eventType}) IN ('send.message', 'send_message') THEN 1
          ELSE 2
        END`,
        whatsappWebhookLogs.createdAt,
      )
      .limit(20000);

    if (rows.length === 0) return;
    this.logger.warn(
      `Re-queueing ${rows.length} pending WhatsApp webhook log(s) from the last 24h`,
    );

    let queued = 0;
    for (const row of rows) {
      const payload = row.payload as any;
      const job = this.pendingLogToJob(
        row.eventType,
        row.providerInstanceId,
        payload,
      );
      if (!job) continue;
      const opts = {
        jobId: safeBullJobId('evo', row.id),
        priority: webhookJobPriority(row.eventType),
        removeOnComplete: { count: 2000 },
        removeOnFail: { count: 2000 },
      };
      try {
        await this.evolutionWebhooksQueue.add(
          job.name,
          { logId: row.id, ...job.data },
          opts,
        );
        queued += 1;
      } catch (err) {
        if (isBullJobAlreadyExistsError(err)) {
          queued += 1;
          continue;
        }
        if (!isBullCustomIdColonError(err)) {
          this.logger.warn(
            `Skip pending webhook ${row.id}: ${err instanceof Error ? err.message : err}`,
          );
          continue;
        }
        try {
          const { jobId: _ignored, ...withoutId } = opts;
          await this.evolutionWebhooksQueue.add(
            job.name,
            { logId: row.id, ...job.data },
            withoutId,
          );
          queued += 1;
        } catch (inner) {
          this.logger.warn(
            `Skip pending webhook ${row.id}: ${inner instanceof Error ? inner.message : inner}`,
          );
        }
      }
    }

    this.logger.warn(
      `Re-queued ${queued}/${rows.length} pending WhatsApp webhook log(s)`,
    );
  }

  private pendingLogToJob(
    eventType: string,
    providerInstanceId: string,
    payload: any,
  ): {
    name: string;
    data: { payload: any; providerInstanceId?: string };
  } | null {
    if (eventType === 'doubletick_event') {
      const isMessage = !!(payload?.message && payload?.from);
      const isStatusUpdate =
        payload?.event === 'MESSAGE_STATUS_UPDATE' ||
        !!(payload?.messageId && payload?.status);
      if (isStatusUpdate) {
        return {
          name: 'process-doubletick-status-update',
          data: { payload, providerInstanceId },
        };
      }
      if (isMessage) {
        return {
          name: 'process-doubletick-webhook',
          data: { payload, providerInstanceId },
        };
      }
      return null;
    }
    if (eventType === 'meta_cloud_account_event') {
      return {
        name: 'process-meta-cloud-account-event',
        data: { payload, providerInstanceId },
      };
    }
    if (eventType === 'meta_cloud_event') {
      if (Array.isArray(payload?.messages) && payload.messages.length) {
        return {
          name: 'process-meta-cloud-webhook',
          data: { payload, providerInstanceId },
        };
      }
      if (Array.isArray(payload?.statuses) && payload.statuses.length) {
        return {
          name: 'process-meta-cloud-status-update',
          data: { payload, providerInstanceId },
        };
      }
      return null;
    }
    return {
      name: 'process-webhook',
      data: { payload },
    };
  }

  /**
   * Another of the org's numbers got a message in one of the group number's AI groups: a minute
   * later, check that the group number stored it too, else read this copy (rescueFromBackup).
   */
  private async queueGroupBackupCheck(
    payload: any,
    instance: typeof whatsappInstances.$inferSelect,
  ) {
    try {
      if (!this.catchup || payload?.catchUp || !isEvolutionUpsertEvent(payload?.event)) return;
      const ai = await this.catchup.aiGroupsOf(instance.organizationId);
      if (!ai || ai.groupInstance.name === instance.providerInstanceId) return;
      const data = payload?.data;
      const raw: any[] = Array.isArray(data?.message) ? data.message : [data];
      const hit = raw.find((m) => ai.groups.has(String(m?.key?.remoteJid || '').toLowerCase()));
      if (!hit?.key?.id) return;
      const job: GroupBackupCheckJob = {
        organizationId: instance.organizationId,
        backup: {
          name: instance.providerInstanceId,
          phone: instance.phoneNumber,
          label: instance.name,
        },
        payload,
      };
      await this.evolutionWebhooksQueue.add(GROUP_BACKUP_CHECK_JOB, job, {
        delay: GROUP_BACKUP_CHECK_DELAY_MS,
        // One check per message, however many of our numbers are in the group.
        jobId: safeBullJobId('gbk', instance.organizationId, hit.key.id),
        removeOnComplete: { count: 500 },
        removeOnFail: { count: 500 },
      });
    } catch (err: any) {
      if (isBullJobAlreadyExistsError(err)) return;
      this.logger.warn(`Group backup check not queued: ${err?.message || err}`);
    }
  }

  /** Posts the group number sent into the approval group → personal copies (Support desk settings). */
  private async queueApprovalCopies(payload: any, instance: typeof whatsappInstances.$inferSelect) {
    try {
      for (const post of sentGroupPosts(payload)) {
        const groupId = await approvalGroupIdFor(this.db, instance.organizationId, post.groupJid).catch(() => null);
        if (!groupId) continue;
        const settings = await supportDeskSettings(this.db);
        if (!settings.approvalDmPhones.length) return;
        await this.supportDeskQueue.add(
          'approval-mirror',
          { ...post, providerInstanceId: instance.providerInstanceId, groupId },
          { delay: 2000, jobId: queueJobId('sd-mirror', instance.organizationId, post.messageId), removeOnComplete: 500, removeOnFail: 500 },
        );
      }
    } catch (err: any) {
      this.logger.warn(`Approval copy not queued: ${err?.message || err}`);
    }
  }

  /** true = this 1:1 message replies to a personal copy of an approval post (queued for the desk). */
  private async routeApprovalDm(instance: typeof whatsappInstances.$inferSelect, message: NormalizedMessage): Promise<boolean> {
    if (message.fromMe || !message.customerPhone) return false;
    const quoted = quotedMessageId(message.rawPayload);
    if (!quoted) return false;
    try {
      const settings = await supportDeskSettings(this.db);
      if (!approvalDmPhoneFor(settings, message.customerPhone)) return false;
      const groupMsgId = await groupMsgForDmCopy(this.redis, quoted);
      if (!groupMsgId) return false;
      await this.supportDeskQueue.add(
        'approval-dm',
        {
          providerInstanceId: instance.providerInstanceId,
          phone: message.customerPhone,
          name: message.customerName ?? null,
          messageId: message.id,
          text: message.content || '',
          groupMsgId,
        },
        { jobId: queueJobId('sd-dm', instance.organizationId, message.id), removeOnComplete: 500, removeOnFail: 2000 },
      );
      return true;
    } catch (err: any) {
      this.logger.warn(`Approval reply check failed: ${err?.message || err}`);
      return false;
    }
  }

  private async enqueueGroupBotJobs(
    payload: any,
    instance: typeof whatsappInstances.$inferSelect,
  ) {
    try {
      // Group actions: only through the group number (default notifier), only groups whose action
      // is on, only messages from that group's allowlisted members.
      const groupInstance = await this.whatsappGroups.groupInstanceId(
        instance.organizationId,
      );
      if (!groupInstance || groupInstance !== instance.id) return;

      const groupMessages = extractGroupBotMessages(payload, {
        organizationId: instance.organizationId,
        instanceDbId: instance.id,
        providerInstanceId: instance.providerInstanceId,
      });

      const groups = new Map<
        string,
        Awaited<ReturnType<WhatsappGroupsService['findActionGroup']>>
      >();
      for (const msg of groupMessages) {
        const jid = normalizeGroupJid(msg.groupJid);
        if (!groups.has(jid)) {
          groups.set(
            jid,
            await this.whatsappGroups.findActionGroup(
              instance.organizationId,
              instance.id,
              msg.groupJid,
            ),
          );
        }
        const found = groups.get(jid);
        // Support desk: the owners' approval group (YES / NO / questions on escalations).
        if (!msg.fromMe && (!found || found.config.type === 'none')) {
          const approvalGroupId = await approvalGroupIdFor(this.db, instance.organizationId, msg.groupJid).catch(() => null);
          if (approvalGroupId) {
            if (!msg.participantPhone && found) {
              msg.participantPhone = await this.whatsappGroups.lidSenderPhone(found.group, msg.participantJid);
            }
            await this.supportDeskQueue.add('approval-message', { ...msg, groupId: approvalGroupId }, {
              jobId: queueJobId('sd-approval', instance.organizationId, msg.messageId),
              removeOnComplete: 500,
              removeOnFail: 2000,
            });
            continue;
          }
        }
        if (
          !found ||
          (found.config.type === 'none' && !found.config.itemUpdates.enabled)
        )
          continue;
        // The connected phone's own posts: only bill photos / files in Fill Form groups (see ownNumberPostCounts).
        if (msg.fromMe && !ownNumberPostCounts(found.config.type, msg.type)) continue;
        // A "…@lid" sender carries no number: find it (earlier posts, then the group's member
        // list) so a member allowed by phone is not skipped silently. A group that listens to
        // everyone, or treats the poster as the vendor, needs the poster's number too.
        if (
          !msg.fromMe &&
          !msg.participantPhone &&
          (found.config.listenToAll ||
            found.config.senderIsVendor ||
            (found.config.allowedMembers.length > 0 &&
              !findGroupMember(found.config, { jid: msg.participantJid })))
        ) {
          msg.participantPhone = await this.whatsappGroups.lidSenderPhone(
            found.group,
            msg.participantJid,
          );
        }
        if (
          !isAllowedGroupSender(found.config, {
            jid: msg.participantJid,
            phone: msg.participantPhone,
          })
        ) {
          continue;
        }
        // F3 Bot review group: card actions (1 / 2 / 3, poll votes, yes / no / undo) only, done in code.
        if (found.config.type === 'bot_review') {
          if (msg.fromMe) continue;
          await this.supportDeskQueue.add(
            'review-message',
            { ...msg, groupId: found.group.id, supportOrgId: instance.organizationId },
            { jobId: queueJobId('sd-review', instance.organizationId, msg.messageId), removeOnComplete: 500, removeOnFail: 2000 },
          );
          continue;
        }
        // Support group: its own queue (instant 👀 reply, then the support AI).
        if (found.config.type === 'provide_support') {
          await this.supportDeskQueue.add(
            'support-message',
            { ...msg, groupId: found.group.id, supportOrgId: found.config.supportOrgId },
            {
              jobId: queueJobId('sd-msg', instance.organizationId, msg.messageId),
              // The group number's own posts wait a moment, so a bot post is known as ours before it is read.
              delay: msg.fromMe ? 8000 : 0,
              removeOnComplete: 500,
              removeOnFail: 2000,
            },
          );
          continue;
        }
        // A group that only moves chain items forward has no `type` of its own.
        msg.actionType =
          found.config.type === 'none' ? 'item_update' : found.config.type;
        const member = findGroupMember(found.config, {
          jid: msg.participantJid,
          phone: msg.participantPhone,
        });
        msg.memberCanStart = senderCan(found.config, member, 'start');
        msg.senderIsVendor = found.config.senderIsVendor;
        msg.itemUpdates = found.config.itemUpdates.enabled
          ? {
              templateIds: found.config.itemUpdates.templateIds,
              mode: found.config.silent ? 'auto' : found.config.itemUpdates.mode,
              allowOnBehalf: found.config.itemUpdates.allowOnBehalf,
              canUpdate: senderCan(found.config, member, 'update'),
            }
          : null;
        msg.formId = found.config.formId;
        msg.templateId = found.config.templateId;
        msg.packPiLink = found.config.packPiLink;
        msg.packSendPdf = found.config.packSendPdf;
        msg.packSendCsv = found.config.packSendCsv;
        msg.packModel = found.config.packModel;
        // Shadow mode never asks for a ✅ in the group, so entries save on their own.
        msg.actionMode = found.config.silent ? 'auto' : found.config.mode;
        msg.actionWaitSeconds = found.config.waitSeconds;
        // A group that fills several forms reads each post once per form (the main form first).
        const extraForms =
          found.config.type === 'fill_form' && found.config.formId
            ? found.config.extraFormIds
            : [];
        const formNames = extraForms.length
          ? await this.whatsappGroups.formNames(instance.organizationId, [
              found.config.formId!,
              ...extraForms,
            ])
          : [];
        msg.formSet = extraForms.length
          ? { primary: true, names: formNames }
          : null;
        await this.groupBotQueue.add('process-group-message', msg, {
          jobId: queueJobId(
            'group-bot',
            instance.organizationId,
            msg.messageId,
          ),
          removeOnComplete: 500,
          removeOnFail: 2000,
        });
        for (const extraFormId of extraForms) {
          await this.groupBotQueue.add(
            'process-group-message',
            {
              ...msg,
              formId: extraFormId,
              formSet: { primary: false, names: formNames },
            },
            {
              jobId: queueJobId(
                'group-bot',
                instance.organizationId,
                `${msg.messageId}-${extraFormId}`,
              ),
              removeOnComplete: 500,
              removeOnFail: 2000,
            },
          );
        }
      }
    } catch (err: any) {
      this.logger.warn(
        `Failed to enqueue group-bot jobs: ${err?.message || err}`,
      );
    }
  }

  private async updateLogStatus(logId: string, status: string, error?: string) {
    await this.db.db
      .update(whatsappWebhookLogs)
      .set({ processingStatus: status, error })
      .where(eq(whatsappWebhookLogs.id, logId));
  }
}

/** Delayed check that the group number also got a group message another number received. */
export const GROUP_BACKUP_CHECK_JOB = 'group-backup-check';
const GROUP_BACKUP_CHECK_DELAY_MS = 60_000;
type GroupBackupCheckJob = {
  organizationId: string;
  backup: { name: string; phone?: string | null; label?: string | null };
  payload: any;
};

function isEvolutionUpsertEvent(event: unknown): boolean {
  return (
    event === 'messages.upsert' ||
    event === 'MESSAGES_UPSERT' ||
    event === 'send.message' ||
    event === 'SEND_MESSAGE'
  );
}
