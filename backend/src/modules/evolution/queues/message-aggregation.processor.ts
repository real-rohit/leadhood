import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  messages,
  conversations,
} from '../../../core/database/schema/index.js';
import { eq, desc, inArray } from 'drizzle-orm';
import { EventBusService } from '../../../core/events/event-bus.service.js';
import {
  collectCustomerMessagesAfter,
  collectPendingCustomerMessages,
} from './collect-pending-customer-messages.util.js';
import { messageText } from '../../ai/utils/memory-input.util.js';
import {
  AUDIO_WAIT_ATTEMPTS,
  messageAwaitingInbound,
  messageAwaitingTranscript,
} from './message-awaiting-media.util.js';

type AggregationJobData = {
  organizationId: string;
  conversationId: string;
  providerInstanceId?: string;
  channel?: string;
  apiFailureRetryAttempt?: number;
  /** Fallback content if customer messages were already answered. */
  fallbackContent?: string;
  isArbiterRecoveryPass?: boolean;
  /** See AggregationJobData in schedule-aggregation-job.util.ts. */
  answerCustomerMessagesAfter?: string;
  lockRetryAttempt?: number;
};

/**
 * The trailing customer burst; for a follow-up after a stale draft went out at the cap, the
 * customer messages our reply sits on top of (only when there is no normal burst — then the
 * normal turn and its "last message" gate apply).
 */
function collectBurst<T extends Parameters<typeof collectCustomerMessagesAfter>[0][number]>(
  recentNewestFirst: T[],
  answerAfter: Date | null,
): { burst: T[]; answerAfter: Date | null } {
  const burst = collectPendingCustomerMessages(recentNewestFirst);
  if (burst.length > 0 || !answerAfter) return { burst, answerAfter: null };
  return { burst: collectCustomerMessagesAfter(recentNewestFirst, answerAfter), answerAfter };
}

@Injectable()
@Processor('message-aggregation', {
  concurrency: 3,
  lockDuration: 180_000,
})
export class MessageAggregationProcessor extends WorkerHost {
  private readonly logger = new Logger(MessageAggregationProcessor.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly eventBus: EventBusService,
  ) {
    super();
  }

  async process(job: Job<AggregationJobData>) {
    return this.dispatchAggregatedEvent(job.data);
  }

  private async dispatchAggregatedEvent(data: AggregationJobData) {
    const {
      organizationId,
      conversationId,
      providerInstanceId,
      apiFailureRetryAttempt,
      fallbackContent,
      isArbiterRecoveryPass,
      lockRetryAttempt,
    } = data;
    const requestedAnswerAfter =
      data.answerCustomerMessagesAfter && !Number.isNaN(Date.parse(data.answerCustomerMessagesAfter))
        ? new Date(data.answerCustomerMessagesAfter)
        : null;

    this.logger.debug(
      `Aggregating messages for conversation ${conversationId}` +
        (apiFailureRetryAttempt
          ? ` (API failure retry ${apiFailureRetryAttempt})`
          : ''),
    );

    const [conv] = await this.db.db
      .select({ aiStatus: conversations.aiStatus })
      .from(conversations)
      .where(eq(conversations.id, conversationId))
      .limit(1);

    if (!conv || conv.aiStatus !== 'active') {
      this.logger.debug(
        `Skipping aggregation dispatch for ${conversationId}: ai_status=${conv?.aiStatus ?? 'missing'}`,
      );
      return;
    }

    let recentMessages = await this.db.db
      .select()
      .from(messages)
      .where(eq(messages.conversationId, conversationId))
      .orderBy(desc(messages.createdAt))
      .limit(20);

    let { burst: customerMessagesToAggregate, answerAfter } = collectBurst(
      recentMessages,
      requestedAnswerAfter,
    );

    if (customerMessagesToAggregate.length === 0) {
      if (apiFailureRetryAttempt && fallbackContent?.trim()) {
        this.logger.warn(
          `No pending customer messages for retry ${apiFailureRetryAttempt} on ${conversationId}; using fallback content.`,
        );
        await this.eventBus.dispatch('messages.aggregated', {
          organizationId,
          timestamp: new Date(),
          conversationId,
          contactId: conversationId,
          content: fallbackContent.trim(),
          channel: data.channel || 'whatsapp',
          providerInstanceId,
          apiFailureRetryAttempt,
          isArbiterRecoveryPass,
        });
        return;
      }

      this.logger.debug('No customer messages found to aggregate.');
      return;
    }

    // Photo search needs storageKey/mediaUrl and every model call needs the voice-note
    // transcript. Media ingest often finishes a few seconds after the message row is created —
    // wait briefly (30 s when the burst has audio) so AI doesn't run blind.
    const pendingIds = customerMessagesToAggregate
      .filter((m) =>
        messageAwaitingInbound(m.content, m.metadata as Record<string, unknown> | null),
      )
      .map((m) => m.id);
    if (pendingIds.length > 0) {
      const attempts = customerMessagesToAggregate.some((m) =>
        messageAwaitingTranscript(m.content, m.metadata as Record<string, unknown> | null),
      )
        ? AUDIO_WAIT_ATTEMPTS
        : 10;
      this.logger.log(
        `Waiting for inbound media / transcript on ${pendingIds.length} message(s) before AI for ${conversationId}`,
      );
      for (let attempt = 0; attempt < attempts; attempt++) {
        await new Promise((r) => setTimeout(r, 2500));
        const refreshed = await this.db.db
          .select()
          .from(messages)
          .where(inArray(messages.id, pendingIds));
        const stillPending = refreshed.filter((m) =>
          messageAwaitingInbound(m.content, m.metadata as Record<string, unknown> | null),
        );
        if (stillPending.length === 0) {
          this.logger.log(
            `Inbound media ready after ${(attempt + 1) * 2.5}s for ${conversationId}`,
          );
          break;
        }
        if (attempt === attempts - 1) {
          this.logger.warn(
            `Proceeding without media/transcript for ${stillPending.length} message(s) on ${conversationId} after wait`,
          );
        }
      }
      // Re-load burst so aggregation uses fresh metadata/content.
      recentMessages = await this.db.db
        .select()
        .from(messages)
        .where(eq(messages.conversationId, conversationId))
        .orderBy(desc(messages.createdAt))
        .limit(20);
      ({ burst: customerMessagesToAggregate, answerAfter } = collectBurst(
        recentMessages,
        requestedAnswerAfter,
      ));
      if (customerMessagesToAggregate.length === 0) {
        this.logger.debug(
          'No customer messages left to aggregate after media wait.',
        );
        return;
      }
    }

    customerMessagesToAggregate.reverse();

    // A transcribed voice note arrives as [voice note: "…"]; an untranscribed one stays [Audio]
    // so the reply engine's last-customer-message fallback still applies.
    const aggregatedContent = customerMessagesToAggregate
      .map(
        (msg) =>
          messageText(msg.content, msg.metadata as Record<string, any> | null) ||
          String(msg.content || '').trim(),
      )
      .join('\n');

    this.logger.log(
      `Aggregated ${customerMessagesToAggregate.length} messages for ${conversationId}` +
        (answerAfter ? ' (unanswered after a stale reply)' : ''),
    );

    const channel = data.channel || 'whatsapp';

    await this.eventBus.dispatch('messages.aggregated', {
      organizationId,
      timestamp: new Date(),
      conversationId,
      contactId: conversationId,
      content: aggregatedContent,
      channel,
      providerInstanceId,
      apiFailureRetryAttempt,
      isArbiterRecoveryPass,
      ...(answerAfter ? { answerCustomerMessagesAfter: answerAfter.toISOString() } : {}),
      ...(lockRetryAttempt ? { lockRetryAttempt } : {}),
    });
  }
}
