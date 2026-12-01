import { orgModuleOn } from '../../../shared/utils/org-modules-gate.util.js';
import { leads } from '../../../core/database/schema/leads.js';
import {
  doubletickErrorMessage,
  doubletickThrottleDelayMs,
  sanitizeFailureMessage,
} from '../utils/doubletick-throttle.util.js';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { Inject, Logger, forwardRef , Optional } from '@nestjs/common';
import { and, asc, eq, inArray, or, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  broadcasts,
  broadcastChannels,
  broadcastRecipients,
  broadcastEvents,
  type BroadcastEventType,
} from '../../../core/database/schema/broadcasts.js';
import { RealtimeGateway } from '../../../infrastructure/realtime/realtime.gateway.js';
import { whatsappInstances } from '../../../core/database/schema/whatsapp.js';
import { whatsappOutboundTemplateSends } from '../../../core/database/schema/whatsapp_outbound_template_sends.js';
import { InboxService } from '../../inbox/inbox.service.js';
import { RedisService } from '../../../core/redis/redis.service.js';
import { FollowupRateLimiterService } from '../../followups/followup-rate-limiter.service.js';
import { DoubletickProvider } from '../../evolution/providers/doubletick.provider.js';
import { OutboundTemplateInboxMirrorService } from '../../evolution/services/outbound-template-inbox-mirror.service.js';
import { randomUUID } from 'crypto';
import {
  delayMsUntilFollowupWindow,
  delayMsUntilFollowupWindowAllZones,
} from '../../followups/utils/followup-send-window.util.js';
import { inferTimezoneFromPhone } from '../utils/phone-timezone.util.js';
import {
  randomBroadcastGapMs,
  broadcastChannelLimits,
  normalizeBroadcastVariants,
} from '../utils/broadcast-normalize.util.js';
import { pickReadyRecipient } from '../utils/broadcast-window.util.js';
import type { DoubletickTemplateMessage } from '../../evolution/providers/doubletick-api.client.js';
import type { MetaCloudCredentials } from '../../evolution/providers/meta-cloud-api.client.js';
import { META_CLOUD_PROVIDER, isWabaProvider } from '../../evolution/providers/meta-cloud-env.js';
import { MetaCloudTemplateSenderService } from '../../evolution/services/meta-cloud-template-sender.service.js';
import { metaCloudErrorFromException } from '../../evolution/utils/meta-cloud-template.util.js';
import {
  chunk,
  type DoubletickBatchItemResult,
  isAccountLevelFailure,
  mapWithConcurrency,
  parseDoubletickBatchResult,
  pickReadyBatch,
} from '../utils/doubletick-batch.util.js';
import {
  BROADCASTS_QUEUE,
  PROCESS_BROADCAST_INSTANCE,
  BroadcastsService,
  type BroadcastInstanceJob,
} from '../broadcasts.service.js';
import { safeOutboundCustomerText } from '../../inbox/utils/parse-outbound-content.util.js';
import {
  fillNamePlaceholder,
  unsafeTemplateValuesReason,
  usableCustomerName,
} from '../../evolution/utils/whatsapp-template.util.js';
import { loadOrgTimezone } from '../../../shared/utils/org-timezone.util.js';

type DoubletickSendEntry = {
  row: typeof broadcastRecipients.$inferSelect;
  conversationId: string;
  messageId: string;
};

/** Rounds in a row with nothing taken before the broadcast pauses itself. */
const DOUBLETICK_MAX_EMPTY_ROUNDS = 8;
/** A batch this big failing with one identical error is an account problem. */
const DOUBLETICK_SYSTEMIC_MIN_BATCH = 5;

/** Recipients claimed per DoubleTick job. */
const DOUBLETICK_BATCH_SIZE = 100;
/**
 * Messages per DoubleTick bulk API request. DoubleTick's documented limit is
 * not published; in production it answers "Message limit per request
 * exceeded" for everything past the 5th message.
 */
const DOUBLETICK_REQUEST_SIZE = 5;
/** DoubleTick requests in flight at once per job. */
const DOUBLETICK_PARALLEL_REQUESTS = 10;
/** Parallel per-recipient DB work (conversation setup, inbox mirror). */
const DOUBLETICK_DB_CONCURRENCY = 10;
/** Cloud API sends in flight per job (Meta allows 80 messages / second per number). */
const META_CLOUD_PARALLEL_REQUESTS = 10;

@Processor(BROADCASTS_QUEUE, { concurrency: 4 })
export class BroadcastsWorker extends WorkerHost {
  private readonly logger = new Logger(BroadcastsWorker.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly broadcastsService: BroadcastsService,
    private readonly rateLimiter: FollowupRateLimiterService,
    private readonly redis: RedisService,
    @Inject(forwardRef(() => InboxService))
    private readonly inboxService: InboxService,
    @Inject(forwardRef(() => DoubletickProvider))
    private readonly doubletickProvider: DoubletickProvider,
    @Inject(forwardRef(() => OutboundTemplateInboxMirrorService))
    private readonly templateInboxMirror: OutboundTemplateInboxMirrorService,
    private readonly realtimeGateway: RealtimeGateway,
    @Optional()
    @Inject(forwardRef(() => MetaCloudTemplateSenderService))
    private readonly metaTemplateSender?: MetaCloudTemplateSenderService,
  ) {
    super();
  }

  /** Appends to the broadcast's live log and pushes it to anyone watching the dashboard. */
  private async logEvent(
    organizationId: string,
    broadcastId: string,
    recipientId: string | null,
    event: BroadcastEventType,
    detail: string,
  ) {
    try {
      await this.db.db.insert(broadcastEvents).values({
        organizationId,
        broadcastId,
        recipientId,
        event,
        detail,
      });
      this.realtimeGateway.emitToOrganization(
        organizationId,
        'broadcast_event',
        {
          broadcastId,
          event,
          detail,
          createdAt: new Date().toISOString(),
        },
      );
    } catch (err: any) {
      this.logger.warn(`Failed to log broadcast event: ${err?.message || err}`);
    }
  }

  async process(job: Job<BroadcastInstanceJob>): Promise<void> {
    if (job.name !== PROCESS_BROADCAST_INSTANCE) return;
    const { organizationId, broadcastId, instanceId } = job.data || {};
    if (!organizationId || !broadcastId || !instanceId) return;
    // Broadcast switched off for the org (colony workspaces, Super Admin → Modules): nothing is sent.
    if (!(await orgModuleOn(this.db.db, organizationId, 'broadcast'))) return;

    const lockKey = `broadcast:lock:${broadcastId}:${instanceId}`;
    const locked = await this.redis.setIfNotExists(lockKey, job.id || '1', 180);
    if (!locked) {
      await this.broadcastsService.enqueueInstance(
        organizationId,
        broadcastId,
        instanceId,
        2_000,
      );
      return;
    }

    try {
      await this.processLocked(job.data);
    } finally {
      await this.redis.del(lockKey);
    }
  }

  private async processLocked(data: BroadcastInstanceJob): Promise<void> {
    const { organizationId, broadcastId, instanceId } = data;

    const [broadcast] = await this.db.db
      .select()
      .from(broadcasts)
      .where(
        and(
          eq(broadcasts.id, broadcastId),
          eq(broadcasts.organizationId, organizationId),
        ),
      )
      .limit(1);
    if (!broadcast || broadcast.status !== 'running') return;

    const [channel] = await this.db.db
      .select()
      .from(broadcastChannels)
      .where(
        and(
          eq(broadcastChannels.broadcastId, broadcastId),
          eq(broadcastChannels.whatsappInstanceId, instanceId),
        ),
      )
      .limit(1);
    if (!channel) {
      await this.broadcastsService.maybeComplete(organizationId, broadcastId);
      return;
    }

    const [instance] = await this.db.db
      .select()
      .from(whatsappInstances)
      .where(
        and(
          eq(whatsappInstances.id, instanceId),
          eq(whatsappInstances.organizationId, organizationId),
        ),
      )
      .limit(1);
    const isDoubletick = broadcast.broadcastType === 'doubletick_template';

    if (isDoubletick) {
      if (!instance || !isWabaProvider(instance.provider)) {
        this.logger.warn(
          `Broadcast ${broadcastId}: instance ${instanceId} is not an official WhatsApp number`,
        );
        await this.broadcastsService.maybeComplete(organizationId, broadcastId);
        return;
      }
      await this.processDoubletickBatch(broadcast, channel, instance);
      return;
    } else {
      if (
        !instance ||
        !this.broadcastsService.isEvolutionProvider(instance.provider)
      ) {
        this.logger.warn(
          `Broadcast ${broadcastId}: instance ${instanceId} is not Evolution`,
        );
        await this.broadcastsService.maybeComplete(organizationId, broadcastId);
        return;
      }
      if (instance.status !== 'CONNECTED') {
        await this.broadcastsService.enqueueInstance(
          organizationId,
          broadcastId,
          instanceId,
          5 * 60_000,
        );
        return;
      }
    }

    const recipient = await this.nextSendable(broadcast, channel, instanceId);
    if (!recipient) {
      await this.broadcastsService.maybeComplete(organizationId, broadcastId);
      return;
    }
    if (typeof recipient === 'number') {
      await this.broadcastsService.enqueueInstance(
        organizationId,
        broadcastId,
        instanceId,
        recipient,
      );
      return;
    }

    if (!recipient.phoneE164) {
      await this.db.db
        .update(broadcastRecipients)
        .set({
          status: 'skipped',
          skipReason: 'no_phone',
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(broadcastRecipients.id, recipient.id),
            inArray(broadcastRecipients.status, ['pending', 'sending']),
          ),
        );
      await this.broadcastsService.enqueueInstance(
        organizationId,
        broadcastId,
        instanceId,
        250,
      );
      return;
    }

    const copyPool = normalizeBroadcastVariants(
      broadcast.variants,
      broadcast.messageBody,
    );
    const variant = copyPool[
      recipient.variantIndex % Math.max(copyPool.length, 1)
    ] || {
      body: broadcast.messageBody,
      productId: null,
    };
    const body = safeOutboundCustomerText(variant.body);
    if (!body) {
      await this.db.db
        .update(broadcastRecipients)
        .set({
          status: 'skipped',
          skipReason: 'empty_copy',
          error: 'Message is empty or unsafe to send',
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(broadcastRecipients.id, recipient.id),
            inArray(broadcastRecipients.status, ['pending', 'sending']),
          ),
        );
      await this.broadcastsService.enqueueInstance(
        organizationId,
        broadcastId,
        instanceId,
        250,
      );
      return;
    }

    const rateOverrides = broadcastChannelLimits({
      startTime: channel.startTime,
      endTime: channel.endTime,
      gapMinSeconds: channel.gapMinSeconds,
      gapMaxSeconds: channel.gapMaxSeconds,
      maxPerDay: channel.maxPerDay,
    });
    const check = await this.rateLimiter.checkRateLimit(
      instance.providerInstanceId,
      'broadcast',
      rateOverrides,
    );
    if (!check.allowed) {
      if (
        (check.reason === 'day_limit' || check.reason === 'hour_limit') &&
        broadcast.allowOverflow
      ) {
        const overflowed = await this.tryOverflow(
          organizationId,
          broadcastId,
          instanceId,
          recipient.id,
        );
        if (overflowed) {
          await this.broadcastsService.enqueueInstance(
            organizationId,
            broadcastId,
            instanceId,
            1_000,
          );
          return;
        }
      }
      await this.broadcastsService.enqueueInstance(
        organizationId,
        broadcastId,
        instanceId,
        check.backoffMs || 60_000,
      );
      return;
    }

    const claimed = await this.claimRecipient(recipient.id);
    if (!claimed) {
      await this.broadcastsService.enqueueInstance(
        organizationId,
        broadcastId,
        instanceId,
        500,
      );
      return;
    }

    // Database/rate-limit work can cross the closing boundary after selection.
    // Recheck before invoking the provider, including on recovered/retried jobs.
    const closingDelay = this.windowDelayMs(broadcast, channel, recipient);
    if (closingDelay > 0) {
      await this.db.db
        .update(broadcastRecipients)
        .set({ status: 'pending', updatedAt: new Date() })
        .where(eq(broadcastRecipients.id, recipient.id));
      await this.broadcastsService.enqueueInstance(
        organizationId,
        broadcastId,
        instanceId,
        closingDelay,
      );
      return;
    }

    try {
      const conversationId = await this.broadcastsService.ensureConversation(
        organizationId,
        recipient.leadId,
        recipient.phoneE164 || '',
        recipient.conversationId,
      );
      const attachIds = variant.productId
        ? [variant.productId]
        : copyPool.some((row) => row.productId)
          ? []
          : broadcast.productIds || [];
      const images = await this.broadcastsService.loadProductImages(
        organizationId,
        attachIds,
      );
      const content = JSON.stringify({ message: body, images });
      await this.inboxService.sendMessage(
        organizationId,
        'system',
        conversationId,
        content,
        {
          broadcast: true,
          broadcastId,
          isFollowup: true,
        },
        instance.providerInstanceId,
      );
      await this.rateLimiter.recordSend(
        instance.providerInstanceId,
        'broadcast',
        rateOverrides,
      );
      await this.db.db
        .update(broadcastRecipients)
        .set({
          status: 'sent',
          conversationId,
          sentAt: new Date(),
          error: null,
          updatedAt: new Date(),
        })
        .where(eq(broadcastRecipients.id, recipient.id));
      await this.logEvent(
        organizationId,
        broadcastId,
        recipient.id,
        'sent',
        `Sent to ${recipient.phoneE164 || recipient.leadId}`,
      );
    } catch (err: any) {
      const rawMessage = String(err?.message || err);
      // Always log the raw message (may be a DB error with query text) for
      // debugging; only the sanitized version is ever shown on the dashboard.
      this.logger.warn(
        `Broadcast ${broadcastId} recipient ${recipient.id} failed: ${rawMessage}`,
      );
      const failureMessage = sanitizeFailureMessage(rawMessage);
      await this.db.db
        .update(broadcastRecipients)
        .set({
          status: 'failed',
          error: failureMessage.slice(0, 2000),
          updatedAt: new Date(),
        })
        .where(eq(broadcastRecipients.id, recipient.id));
      await this.logEvent(
        organizationId,
        broadcastId,
        recipient.id,
        'failed',
        `Failed for ${recipient.phoneE164 || recipient.leadId}: ${failureMessage}`,
      );
    }

    const gapMs = Math.max(
      rateOverrides.minGapSeconds * 1000,
      randomBroadcastGapMs(channel.gapMinSeconds, channel.gapMaxSeconds),
    );
    await this.broadcastsService.enqueueInstance(
      organizationId,
      broadcastId,
      instanceId,
      gapMs,
    );
  }

  /**
   * DoubleTick is the official WhatsApp API, so there is no ban-avoidance gap:
   * claim a batch of recipients, send them in bulk `messages[]` requests, record
   * the results with batched writes, and queue the next batch immediately.
   */
  private async processDoubletickBatch(
    broadcast: typeof broadcasts.$inferSelect,
    channel: typeof broadcastChannels.$inferSelect,
    instance: typeof whatsappInstances.$inferSelect,
  ): Promise<void> {
    const organizationId = broadcast.organizationId;
    const broadcastId = broadcast.id;
    const instanceId = instance.id;

    const rows = await this.loadSendable(broadcast.id, instanceId);
    const pick = pickReadyBatch(
      rows,
      (row) => this.windowDelayMs(broadcast, channel, row),
      DOUBLETICK_BATCH_SIZE,
    );
    if (pick.kind === 'empty') {
      await this.broadcastsService.maybeComplete(organizationId, broadcastId);
      return;
    }
    if (pick.kind === 'wait') {
      await this.broadcastsService.enqueueInstance(
        organizationId,
        broadcastId,
        instanceId,
        pick.delayMs,
      );
      return;
    }

    const noPhoneIds = pick.recipients
      .filter((row) => !row.phoneE164)
      .map((row) => row.id);
    if (noPhoneIds.length) {
      await this.db.db
        .update(broadcastRecipients)
        .set({
          status: 'skipped',
          skipReason: 'no_phone',
          updatedAt: new Date(),
        })
        .where(
          and(
            inArray(broadcastRecipients.id, noPhoneIds),
            inArray(broadcastRecipients.status, ['pending', 'sending']),
          ),
        );
    }

    const claimed = await this.claimRecipients(
      pick.recipients.filter((row) => row.phoneE164).map((row) => row.id),
    );
    // Recheck the closing boundary after the claim, as the single-send path does.
    const late = claimed.filter(
      (row) => this.windowDelayMs(broadcast, channel, row) > 0,
    );
    if (late.length) {
      await this.setRecipientsStatus(
        late.map((row) => row.id),
        { status: 'pending' },
      );
    }
    const sendable = claimed.filter((row) => !late.includes(row));

    let nextDelayMs = 0;
    if (sendable.length) {
      nextDelayMs = await this.sendDoubletickBatch(
        broadcast,
        instance,
        sendable,
      );
    } else if (!noPhoneIds.length) {
      nextDelayMs = late.length
        ? Math.min(
            ...late.map((row) => this.windowDelayMs(broadcast, channel, row)),
          )
        : 500;
    }
    await this.broadcastsService.enqueueInstance(
      organizationId,
      broadcastId,
      instanceId,
      nextDelayMs,
    );
  }

  /**
   * Sends claimed recipients in bulk requests. Returns how long to wait before
   * the next batch: 0 normally, or the provider's Retry-After when throttled.
   */
  private async sendDoubletickBatch(
    broadcast: typeof broadcasts.$inferSelect,
    instance: typeof whatsappInstances.$inferSelect,
    recipients: Array<typeof broadcastRecipients.$inferSelect>,
  ): Promise<number> {
    const organizationId = broadcast.organizationId;
    const isMetaCloud = instance.provider === META_CLOUD_PROVIDER;
    const metaCreds = isMetaCloud
      ? await this.metaTemplateSender?.credentialsFor(instance)
      : null;
    const apiKey = (instance.metadata as any)?.apiKey;
    const fromPhone =
      instance.phoneNumber ||
      (instance.metadata as any)?.wabaNumber ||
      undefined;
    if (isMetaCloud ? !metaCreds : !apiKey) {
      await this.failRecipients(
        organizationId,
        broadcast.id,
        recipients.map((row) => row.id),
        isMetaCloud
          ? `WhatsApp Cloud API number "${instance.name}" is not connected. Reconnect it.`
          : `DoubleTick instance "${instance.name}" is missing API key`,
      );
      return 0;
    }

    const conversationIds = await mapWithConcurrency(
      recipients,
      DOUBLETICK_DB_CONCURRENCY,
      async (row) => {
        try {
          return await this.broadcastsService.ensureConversation(
            organizationId,
            row.leadId,
            row.phoneE164 || '',
            row.conversationId,
          );
        } catch (err: any) {
          return err instanceof Error ? err : new Error(String(err));
        }
      },
    );
    const ready: DoubletickSendEntry[] = [];
    for (const [index, row] of recipients.entries()) {
      const result = conversationIds[index];
      if (result instanceof Error) {
        await this.failRecipients(
          organizationId,
          broadcast.id,
          [row.id],
          result.message,
        );
      } else {
        // Our own UUID v4 as the DoubleTick messageId: results and status
        // webhooks map back to the recipient whatever the response shape.
        ready.push({ row, conversationId: result, messageId: randomUUID() });
      }
    }

    const placeholderValues = broadcast.templatePlaceholders || [];
    const baseHeader = broadcast.templateHeader || undefined;
    const usesName = [...placeholderValues, baseHeader?.placeholder || ''].some(
      (value) => value.includes('{name}'),
    );
    const names = new Map<string, string>();
    if (usesName && ready.length) {
      const leadRows = await this.db.db
        .select({ id: leads.id, name: leads.name })
        .from(leads)
        .where(
          and(
            eq(leads.organizationId, organizationId),
            inArray(
              leads.id,
              ready.map(({ row }) => row.leadId),
            ),
          ),
        );
      for (const lead of leadRows) {
        // "Lead 1234", digits, "WhatsApp Contact" … are not names: the name is dropped.
        const usable = usableCustomerName(lead.name);
        if (usable) names.set(lead.id, usable);
      }
    }
    const templateName = broadcast.templateName!;
    const templateLanguage = broadcast.templateLanguage || 'en';
    const messageFor = ({ row, messageId }: DoubletickSendEntry) => {
      let header = baseHeader;
      let bodyPlaceholders = placeholderValues;
      if (usesName) {
        const name = names.get(row.leadId) || '';
        bodyPlaceholders = placeholderValues.map((value) =>
          fillNamePlaceholder(value, name),
        );
        if (header?.placeholder) {
          header = {
            ...header,
            placeholder: fillNamePlaceholder(header.placeholder, name),
          };
        }
      }
      return {
        to: row.phoneE164!,
        from: fromPhone,
        messageId,
        templateName,
        language: templateLanguage,
        bodyPlaceholders,
        header,
      };
    };

    // Final guard (31 Oct 2026): a value with "your requirement", "[Name]", "nullxnull"…
    // skips that recipient (logged with the reason) instead of sending it.
    const unsafe: Array<{ entry: DoubletickSendEntry; reason: string }> = [];
    for (const entry of [...ready]) {
      const msg = messageFor(entry);
      const reason = unsafeTemplateValuesReason([
        ...msg.bodyPlaceholders,
        msg.header?.placeholder || '',
      ]);
      if (reason) unsafe.push({ entry, reason });
    }
    if (unsafe.length) {
      const skipIds = new Set(unsafe.map(({ entry }) => entry.row.id));
      ready.splice(0, ready.length, ...ready.filter(({ row }) => !skipIds.has(row.id)));
      for (const { entry, reason } of unsafe) {
        this.logger.warn(
          `Broadcast ${broadcast.id}: recipient ${entry.row.id} skipped — template values contain "${reason}"`,
        );
        await this.db.db
          .update(broadcastRecipients)
          .set({
            status: 'skipped',
            skipReason: 'unsafe_template_text',
            error: `Template text would contain "${reason}"`,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(broadcastRecipients.id, entry.row.id),
              inArray(broadcastRecipients.status, ['pending', 'sending']),
            ),
          );
      }
    }

    // DoubleTick takes at most 5 messages per request ("Message limit per
    // request exceeded" beyond that), so send many small requests in parallel.
    // The Cloud API has no bulk call: one request per customer, the same number in flight.
    const requests = chunk(ready, isMetaCloud ? 1 : DOUBLETICK_REQUEST_SIZE);
    const outcomes = await mapWithConcurrency(
      requests,
      isMetaCloud ? META_CLOUD_PARALLEL_REQUESTS : DOUBLETICK_PARALLEL_REQUESTS,
      (group) =>
        isMetaCloud
          ? this.sendMetaCloudGroup(metaCreds!, group.map(messageFor), group)
          : this.sendDoubletickGroup(apiKey, group.map(messageFor), group),
    );

    const sent: Array<DoubletickSendEntry & { raw: unknown }> = [];
    const failedByError = new Map<string, string[]>();
    const notTaken: DoubletickSendEntry[] = [];
    let notTakenReason = '';
    const throttled: DoubletickSendEntry[] = [];
    let throttleDelayMs: number | null = null;
    for (const [index, outcome] of outcomes.entries()) {
      const group = requests[index];
      const groupSent: typeof sent = [];
      const groupFailed = new Map<string, string[]>();
      for (const { entry, result } of outcome.results) {
        if (result.ok) {
          // Cloud API: Meta's own id (wamid) is what status webhooks carry.
          groupSent.push({
            ...entry,
            ...(isMetaCloud && result.messageId
              ? { messageId: result.messageId }
              : {}),
            raw: result.raw,
          });
        } else if (result.retryable) {
          notTaken.push(entry);
          notTakenReason ||= result.error;
        } else {
          const ids = groupFailed.get(result.error) || [];
          ids.push(entry.row.id);
          groupFailed.set(result.error, ids);
        }
      }
      sent.push(...groupSent);
      // Account-level answers (wallet, limits, throttling) say nothing about
      // the numbers, and neither does one identical error for a whole
      // request: keep those numbers queued instead of failing them.
      const systemic =
        !groupSent.length &&
        groupFailed.size === 1 &&
        group.length >= DOUBLETICK_SYSTEMIC_MIN_BATCH;
      const byId = new Map(group.map((entry) => [entry.row.id, entry]));
      for (const [error, ids] of groupFailed) {
        if (systemic || isAccountLevelFailure(error)) {
          notTaken.push(...ids.map((id) => byId.get(id)!));
          notTakenReason ||= error;
        } else {
          failedByError.set(error, [...(failedByError.get(error) || []), ...ids]);
        }
      }
      if (outcome.throttleDelayMs !== null) {
        throttled.push(...outcome.unsent);
        throttleDelayMs = Math.max(throttleDelayMs ?? 0, outcome.throttleDelayMs);
      }
    }

    for (const [error, ids] of failedByError) {
      await this.failRecipients(organizationId, broadcast.id, ids, error);
    }
    if (sent.length) {
      await this.recordDoubletickSends(broadcast, instance, sent);
    }
    if (notTaken.length) {
      return this.backOffNotTaken(
        broadcast,
        [...notTaken, ...throttled],
        notTaken,
        notTakenReason,
        sent.length > 0,
      );
    }
    if (sent.length) await this.redis.del(this.backoffKey(broadcast.id));
    if (throttleDelayMs !== null) {
      await this.setRecipientsStatus(
        throttled.map(({ row }) => row.id),
        {
          status: 'pending',
          error: 'Provider rate limit reached; waiting to retry',
        },
      );
      await this.logEvent(
        organizationId,
        broadcast.id,
        null,
        'rate_limited',
        `Rate limited — ${throttled.length.toLocaleString()} recipient${throttled.length === 1 ? '' : 's'} waiting to retry in ${Math.round(throttleDelayMs / 1000)}s`,
      );
      return throttleDelayMs;
    }
    return 0;
  }

  private backoffKey(broadcastId: string) {
    return `broadcast:dt-backoff:${broadcastId}`;
  }

  /**
   * No fixed speed cap: send flat out. When DoubleTick does not take messages
   * for an account-level reason, put the numbers back in the queue and wait —
   * 1s, doubling to 60s — until it takes messages again; any successful send
   * resets the wait. If nothing gets through for DOUBLETICK_MAX_EMPTY_ROUNDS
   * rounds in a row, pause the broadcast with DoubleTick's reason (e.g. an
   * empty wallet) rather than failing thousands of numbers.
   */
  private async backOffNotTaken(
    broadcast: typeof broadcasts.$inferSelect,
    unsent: DoubletickSendEntry[],
    notTaken: DoubletickSendEntry[],
    reason: string,
    anySent: boolean,
  ): Promise<number> {
    const key = this.backoffKey(broadcast.id);
    const state = JSON.parse((await this.redis.get(key)) || '{}') as {
      delayMs?: number;
      emptyRounds?: number;
    };
    const emptyRounds = anySent ? 0 : (state.emptyRounds || 0) + 1;
    if (emptyRounds >= DOUBLETICK_MAX_EMPTY_ROUNDS) {
      await this.setRecipientsStatus(unsent.map(({ row }) => row.id), {
        status: 'pending',
        error: `Waiting: the WhatsApp provider is not taking messages: ${reason}`.slice(0, 2000),
      });
      await this.redis.del(key);
      try {
        await this.broadcastsService.pause(broadcast.organizationId, broadcast.id);
      } catch (err: any) {
        this.logger.warn(`Could not pause broadcast ${broadcast.id}: ${err?.message || err}`);
      }
      this.logger.warn(
        `Broadcast ${broadcast.id} paused: DoubleTick is not taking messages: ${reason}`,
      );
      await this.logEvent(
        broadcast.organizationId,
        broadcast.id,
        null,
        'failed',
        `Paused: the WhatsApp provider is not taking messages: ${reason}. Fix this, then resume.`.slice(0, 2000),
      );
      return 0;
    }
    const delayMs = anySent
      ? 1_000
      : Math.min(Math.max((state.delayMs || 500) * 2, 1_000), 60_000);
    await this.redis.set(key, JSON.stringify({ delayMs, emptyRounds }), 3600);
    await this.setRecipientsStatus(unsent.map(({ row }) => row.id), {
      status: 'pending',
      error: 'The WhatsApp provider did not take this message yet; retrying',
    });
    this.logger.warn(
      `Broadcast ${broadcast.id}: DoubleTick did not take ${notTaken.length} message(s), retrying in ${delayMs}ms: ${reason}`,
    );
    await this.logEvent(
      broadcast.organizationId,
      broadcast.id,
      null,
      'rate_limited',
      `The WhatsApp provider did not take ${notTaken.length.toLocaleString()} message${notTaken.length === 1 ? '' : 's'}; retrying in ${Math.round(delayMs / 1000)}s`,
    );
    return delayMs;
  }

  /**
   * One bulk request. DoubleTick validates the whole request, so a 400/422
   * means nothing in it was sent — one bad number would sink the other 49.
   * In that case each message is retried on its own so only the bad ones fail.
   * Any other error is ambiguous (it may have gone through) and is not retried.
   */
  private async sendDoubletickGroup(
    apiKey: string,
    messages: DoubletickTemplateMessage[],
    group: DoubletickSendEntry[],
  ): Promise<{
    results: Array<{
      entry: DoubletickSendEntry;
      result: DoubletickBatchItemResult;
    }>;
    unsent: DoubletickSendEntry[];
    throttleDelayMs: number | null;
  }> {
    try {
      const response = await this.doubletickProvider.sendTemplateBatch(
        apiKey,
        messages,
      );
      const parsed = parseDoubletickBatchResult(response, messages);
      return {
        results: group.map((entry, index) => ({
          entry,
          result: parsed[index],
        })),
        unsent: [],
        throttleDelayMs: null,
      };
    } catch (err: any) {
      const throttleDelayMs = doubletickThrottleDelayMs(err);
      if (throttleDelayMs !== null) {
        return { results: [], unsent: group, throttleDelayMs };
      }
      const status = err?.response?.status;
      if (group.length > 1 && (status === 400 || status === 422)) {
        const single = await mapWithConcurrency(group, 5, (entry, index) =>
          this.sendDoubletickGroup(apiKey, [messages[index]], [entry]),
        );
        const throttled = single.filter((o) => o.throttleDelayMs !== null);
        return {
          results: single.flatMap((o) => o.results),
          unsent: throttled.flatMap((o) => o.unsent),
          throttleDelayMs: throttled.length
            ? Math.max(...throttled.map((o) => o.throttleDelayMs!))
            : null,
        };
      }
      const error = doubletickErrorMessage(err);
      return {
        results: group.map((entry) => ({
          entry,
          result: { ok: false as const, error, retryable: false, raw: null },
        })),
        unsent: [],
        throttleDelayMs: null,
      };
    }
  }

  /**
   * WhatsApp Cloud API: one template send per customer. A rate limit (130429 / 131048 /
   * 131056 / 429) puts the customer back in the queue; an account problem (payment, token,
   * locked account) is retried with back-off like DoubleTick's wallet errors; anything about
   * the customer or the template fails only that customer, with a readable reason.
   */
  private async sendMetaCloudGroup(
    creds: MetaCloudCredentials,
    messages: DoubletickTemplateMessage[],
    group: DoubletickSendEntry[],
  ): Promise<{
    results: Array<{
      entry: DoubletickSendEntry;
      result: DoubletickBatchItemResult;
    }>;
    unsent: DoubletickSendEntry[];
    throttleDelayMs: number | null;
  }> {
    const results: Array<{
      entry: DoubletickSendEntry;
      result: DoubletickBatchItemResult;
    }> = [];
    const unsent: DoubletickSendEntry[] = [];
    let throttleDelayMs: number | null = null;
    for (const [index, entry] of group.entries()) {
      const message = messages[index];
      try {
        const raw: any = await this.metaTemplateSender!.send({
          creds,
          to: message.to,
          templateName: message.templateName,
          language: message.language,
          bodyValues: message.bodyPlaceholders || [],
          header: message.header,
        });
        if (raw?.skipped) {
          results.push({
            entry,
            result: {
              ok: false,
              error: String(raw.reason || 'Send skipped'),
              retryable: false,
              raw,
            },
          });
          continue;
        }
        const id = raw?.messages?.[0]?.id;
        results.push({
          entry,
          result: { ok: true, messageId: id ? String(id) : null, raw },
        });
      } catch (err: any) {
        const info = metaCloudErrorFromException(err);
        if (info.kind === 'rate_limit') {
          unsent.push(entry);
          throttleDelayMs = Math.max(
            throttleDelayMs ?? 0,
            doubletickThrottleDelayMs(err) ?? 60_000,
          );
          continue;
        }
        results.push({
          entry,
          result: {
            ok: false,
            error: info.code
              ? `${info.message} (Meta ${info.code})`
              : err?.message && !err?.response
                ? String(err.message)
                : info.message,
            // Account-level problems keep the customer queued (see backOffNotTaken).
            retryable: info.accountLevel,
            raw: err?.response?.data ?? null,
          },
        });
      }
    }
    return { results, unsent, throttleDelayMs };
  }

  private async recordDoubletickSends(
    broadcast: typeof broadcasts.$inferSelect,
    instance: typeof whatsappInstances.$inferSelect,
    sent: Array<DoubletickSendEntry & { raw: unknown }>,
  ): Promise<void> {
    const templateName = broadcast.templateName!;
    const templateLanguage = broadcast.templateLanguage || 'en';
    try {
      await this.db.db
        .insert(whatsappOutboundTemplateSends)
        .values(
          sent.map(({ row, messageId, raw }) => ({
            organizationId: broadcast.organizationId,
            whatsappInstanceId: instance.id,
            customerPhone: row.phoneE164!,
            providerMessageId: messageId,
            templateName,
            templateLanguage,
            raw: (raw || {}) as Record<string, unknown>,
          })),
        )
        .onConflictDoNothing();
    } catch (err: any) {
      this.logger.warn(
        `Failed to persist template send records: ${err.message}`,
      );
    }

    const sentAt = new Date();
    await this.db.db
      .update(broadcastRecipients)
      .set({
        status: 'sent',
        conversationId: sql`CASE ${broadcastRecipients.id} ${sql.join(
          sent.map(
            ({ row, conversationId }) =>
              sql`WHEN ${row.id}::uuid THEN ${conversationId}::uuid`,
          ),
          sql` `,
        )} END`,
        // Our own UUID v4 sent as DoubleTick's messageId (see sendDoubletickBatch) —
        // status webhooks match back to this recipient by this id.
        providerMessageId: sql`CASE ${broadcastRecipients.id} ${sql.join(
          sent.map(
            ({ row, messageId }) => sql`WHEN ${row.id}::uuid THEN ${messageId}`,
          ),
          sql` `,
        )} END`,
        sentAt,
        error: null,
        updatedAt: sentAt,
      })
      .where(
        inArray(
          broadcastRecipients.id,
          sent.map(({ row }) => row.id),
        ),
      );
    // One line for the whole batch, not per-recipient — a 67k broadcast can
    // send hundreds per job, and the live log is for spotting issues at a
    // glance, not a full per-message audit trail.
    await this.logEvent(
      broadcast.organizationId,
      broadcast.id,
      null,
      'sent',
      `Sent to ${sent.length.toLocaleString()} recipient${sent.length === 1 ? '' : 's'}`,
    );

    await mapWithConcurrency(
      sent,
      DOUBLETICK_DB_CONCURRENCY,
      async ({ row, conversationId, messageId, raw }) => {
        try {
          await this.templateInboxMirror.mirrorTemplateSend({
            organizationId: broadcast.organizationId,
            conversationId,
            customerPhone: row.phoneE164!,
            templateName,
            templateLanguage,
            providerMessageId: messageId,
            raw: raw || {},
            bodyText: broadcast.messageBody || null,
          });
        } catch (err: any) {
          this.logger.warn(
            `Failed to mirror template send to inbox: ${err.message}`,
          );
        }
      },
    );
  }

  private async failRecipients(
    organizationId: string,
    broadcastId: string,
    ids: string[],
    rawMessage: string,
  ): Promise<void> {
    if (!ids.length) return;
    // Always log the raw message (may be a DB error with query text) for
    // debugging; only the sanitized version is ever shown on the dashboard.
    this.logger.warn(
      `Broadcast ${broadcastId}: ${ids.length} recipient(s) failed: ${rawMessage}`,
    );
    const failureMessage = sanitizeFailureMessage(rawMessage);
    await this.setRecipientsStatus(ids, {
      status: 'failed',
      error: failureMessage.slice(0, 2000),
    });
    await this.logEvent(
      organizationId,
      broadcastId,
      ids.length === 1 ? ids[0] : null,
      'failed',
      `${ids.length.toLocaleString()} recipient${ids.length === 1 ? '' : 's'} failed: ${failureMessage}`,
    );
  }

  private async setRecipientsStatus(
    ids: string[],
    patch: { status: 'pending' | 'failed'; error?: string },
  ): Promise<void> {
    if (!ids.length) return;
    await this.db.db
      .update(broadcastRecipients)
      .set({ ...patch, updatedAt: new Date() })
      .where(inArray(broadcastRecipients.id, ids));
  }

  private staleSendingSql() {
    return sql`${broadcastRecipients.updatedAt} < NOW() - INTERVAL '5 minutes'`;
  }

  private async nextSendable(
    broadcast: typeof broadcasts.$inferSelect,
    channel: typeof broadcastChannels.$inferSelect,
    instanceId: string,
  ) {
    const rows = await this.loadSendable(broadcast.id, instanceId);
    const pick = pickReadyRecipient(rows, (row) =>
      this.windowDelayMs(broadcast, channel, row),
    );
    if (pick.kind === 'empty') return null;
    if (pick.kind === 'wait') return pick.delayMs;
    return pick.recipient;
  }

  private async loadSendable(broadcastId: string, instanceId: string) {
    return this.db.db
      .select()
      .from(broadcastRecipients)
      .where(
        and(
          eq(broadcastRecipients.broadcastId, broadcastId),
          eq(broadcastRecipients.assignedInstanceId, instanceId),
          or(
            eq(broadcastRecipients.status, 'pending'),
            and(
              eq(broadcastRecipients.status, 'sending'),
              this.staleSendingSql(),
            ),
          ),
        ),
      )
      .orderBy(asc(broadcastRecipients.createdAt))
      .limit(500);
  }

  /** Atomically claims whichever of `ids` are still unclaimed; returns those rows. */
  private async claimRecipients(ids: string[]) {
    if (!ids.length) return [];
    return this.db.db
      .update(broadcastRecipients)
      .set({ status: 'sending', updatedAt: new Date() })
      .where(
        and(
          inArray(broadcastRecipients.id, ids),
          or(
            eq(broadcastRecipients.status, 'pending'),
            and(
              eq(broadcastRecipients.status, 'sending'),
              this.staleSendingSql(),
            ),
          ),
        ),
      )
      .returning();
  }

  private async claimRecipient(id: string): Promise<boolean> {
    const [row] = await this.db.db
      .update(broadcastRecipients)
      .set({
        status: 'sending',
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(broadcastRecipients.id, id),
          or(
            eq(broadcastRecipients.status, 'pending'),
            and(
              eq(broadcastRecipients.status, 'sending'),
              this.staleSendingSql(),
            ),
          ),
        ),
      )
      .returning({ id: broadcastRecipients.id });
    return Boolean(row?.id);
  }

  private windowDelayMs(
    broadcast: typeof broadcasts.$inferSelect,
    channel: typeof broadcastChannels.$inferSelect,
    recipient: typeof broadcastRecipients.$inferSelect,
  ): number {
    const hasWindow =
      Boolean(channel.startTime || channel.endTime) &&
      !(channel.startTime === '00:00' && channel.endTime === '23:59');
    if (broadcast.broadcastType === 'doubletick_template' && !hasWindow)
      return 0;
    if (broadcast.timezoneMode === 'customer_phone') {
      if (recipient.timezoneSource === 'phone_overlap') {
        const inferred = inferTimezoneFromPhone(recipient.phoneE164, {
          fallbackTimezone: broadcast.strictTimezone,
        });
        return delayMsUntilFollowupWindowAllZones({
          startTime: channel.startTime,
          endTime: channel.endTime,
          timezones: inferred.timezones,
        });
      }
      return delayMsUntilFollowupWindow({
        startTime: channel.startTime,
        endTime: channel.endTime,
        timezone: recipient.inferredTimezone || broadcast.strictTimezone,
      });
    }
    return delayMsUntilFollowupWindow({
      startTime: channel.startTime,
      endTime: channel.endTime,
      timezone: broadcast.strictTimezone,
    });
  }

  private async tryOverflow(
    organizationId: string,
    broadcastId: string,
    fromInstanceId: string,
    recipientId: string,
  ): Promise<boolean> {
    const channels = await this.db.db
      .select()
      .from(broadcastChannels)
      .where(eq(broadcastChannels.broadcastId, broadcastId));
    const siblingIds = channels
      .map((ch) => ch.whatsappInstanceId)
      .filter((id) => id !== fromInstanceId);
    if (siblingIds.length === 0) return false;

    const instances = await this.db.db
      .select()
      .from(whatsappInstances)
      .where(
        and(
          eq(whatsappInstances.organizationId, organizationId),
          inArray(whatsappInstances.id, siblingIds),
        ),
      );
    const channelById = new Map(
      channels.map((ch) => [ch.whatsappInstanceId, ch]),
    );
    const candidates: string[] = [];
    for (const inst of instances) {
      if (inst.status !== 'CONNECTED') continue;
      if (!this.broadcastsService.isEvolutionProvider(inst.provider)) continue;
      const ch = channelById.get(inst.id);
      const quota = await this.broadcastsService.remainingQuota({
        providerInstanceId: inst.providerInstanceId,
        startTime: ch?.startTime,
        endTime: ch?.endTime,
        gapMinSeconds: ch?.gapMinSeconds,
        gapMaxSeconds: ch?.gapMaxSeconds,
        maxPerDay: ch?.maxPerDay,
      });
      if (quota.remaining <= 0) continue;
      const windowDelay = delayMsUntilFollowupWindow({
        startTime: ch?.startTime,
        endTime: ch?.endTime,
        timezone:
          inst.followupTimezone ||
          (await loadOrgTimezone(this.db.db, organizationId)),
      });
      if (windowDelay > 0) continue;
      candidates.push(inst.id);
    }
    if (candidates.length === 0) return false;

    const pendingById = new Map<string, number>();
    const countRows = await this.db.db
      .select({
        instanceId: broadcastRecipients.assignedInstanceId,
        n: sql<number>`count(*)::int`,
      })
      .from(broadcastRecipients)
      .where(
        and(
          eq(broadcastRecipients.broadcastId, broadcastId),
          eq(broadcastRecipients.status, 'pending'),
          inArray(broadcastRecipients.assignedInstanceId, candidates),
        ),
      )
      .groupBy(broadcastRecipients.assignedInstanceId);
    for (const row of countRows) {
      if (row.instanceId) pendingById.set(row.instanceId, Number(row.n) || 0);
    }
    candidates.sort(
      (a, b) => (pendingById.get(a) || 0) - (pendingById.get(b) || 0),
    );
    const targetId = candidates[0];
    await this.db.db
      .update(broadcastRecipients)
      .set({
        assignedInstanceId: targetId,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(broadcastRecipients.id, recipientId),
          eq(broadcastRecipients.status, 'pending'),
        ),
      );
    await this.broadcastsService.enqueueInstance(
      organizationId,
      broadcastId,
      targetId,
      500,
    );
    this.logger.log(
      `Broadcast ${broadcastId}: overflowed recipient ${recipientId} from ${fromInstanceId} to ${targetId}`,
    );
    return true;
  }
}
