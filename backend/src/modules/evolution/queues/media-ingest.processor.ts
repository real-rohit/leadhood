import { Processor, WorkerHost, OnWorkerEvent } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { MediaIngestService } from '../services/media-ingest.service.js';
import type { NormalizedMessage } from '../normalization/message.normalizer.js';
import {
  MEDIA_INGEST_ATTEMPT_TIMEOUT_MS,
  MEDIA_INGEST_MAX_ATTEMPTS,
  MEDIA_INGEST_QUEUE,
} from './media-ingest.constants.js';

export type MediaIngestJobData = {
  organizationId: string;
  conversationId: string;
  messageId: string;
  normalizedMessage: NormalizedMessage;
};

export {
  MEDIA_INGEST_ATTEMPT_TIMEOUT_MS,
  MEDIA_INGEST_BACKOFF_MS,
  MEDIA_INGEST_MAX_ATTEMPTS,
  MEDIA_INGEST_QUEUE,
} from './media-ingest.constants.js';

@Injectable()
@Processor(MEDIA_INGEST_QUEUE, {
  concurrency: 8,
  // Must exceed attempt timeout so BullMQ doesn't stall-kill mid-download
  lockDuration: 90_000,
})
export class MediaIngestProcessor extends WorkerHost {
  private readonly logger = new Logger(MediaIngestProcessor.name);

  constructor(private readonly mediaIngest: MediaIngestService) {
    super();
  }

  async process(job: Job<MediaIngestJobData>) {
    const { organizationId, conversationId, messageId, normalizedMessage } =
      job.data;

    if (normalizedMessage?.timestamp) {
      normalizedMessage.timestamp = new Date(
        normalizedMessage.timestamp as any,
      );
    }

    const attempt = (job.attemptsMade ?? 0) + 1;
    this.logger.log(
      `Media ingest attempt ${attempt}/${job.opts.attempts ?? MEDIA_INGEST_MAX_ATTEMPTS} for message ${messageId} (type=${normalizedMessage?.type})`,
    );

    await this.mediaIngest.markPending({
      organizationId,
      conversationId,
      messageId,
      normalizedMsg: normalizedMessage,
      attempt,
    });

    // Throws on timeout/failure → BullMQ retries. Does NOT permanently fail media.
    await this.mediaIngest.ingestAndAttachToMessage({
      organizationId,
      conversationId,
      messageId,
      normalizedMsg: normalizedMessage,
      emitRealtime: true,
      timeoutMs: MEDIA_INGEST_ATTEMPT_TIMEOUT_MS,
      throwOnFailure: true,
    });
  }

  @OnWorkerEvent('failed')
  async onFailed(job: Job<MediaIngestJobData> | undefined, error: Error) {
    if (!job?.data) return;
    const maxAttempts = job.opts.attempts ?? MEDIA_INGEST_MAX_ATTEMPTS;
    const attemptsMade = job.attemptsMade ?? 0;
    // BullMQ increments attemptsMade before/when failing; only finalize after last try
    if (attemptsMade < maxAttempts) {
      this.logger.warn(
        `Media ingest attempt failed for ${job.data.messageId} (${attemptsMade}/${maxAttempts}): ${error.message}`,
      );
      return;
    }

    this.logger.error(
      `Media ingest exhausted ${maxAttempts} attempts for ${job.data.messageId}: ${error.message}`,
    );
    try {
      await this.mediaIngest.markFailed({
        organizationId: job.data.organizationId,
        conversationId: job.data.conversationId,
        messageId: job.data.messageId,
        normalizedMsg: job.data.normalizedMessage,
        error: error.message,
        attempts: attemptsMade,
      });
    } catch (e: any) {
      this.logger.error(
        `Failed to mark media ingest failed for ${job.data.messageId}: ${e?.message || e}`,
      );
    }
  }
}
