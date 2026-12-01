import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { AssistantCallSummaryService, CALL_SUMMARY_QUEUE, type CallSummaryJob } from './assistant-call-summary.service.js';

/**
 * BullMQ worker for the call-summary job (one model call per recording note; the service is
 * idempotent per noteId). Registered only when background workers are on
 * (assistant-core.module.ts), so a local DISABLE_BACKGROUND_WORKERS run spends no AI budget.
 */
@Processor(CALL_SUMMARY_QUEUE, { concurrency: 2 })
export class AssistantCallSummaryProcessor extends WorkerHost {
  private readonly logger = new Logger(AssistantCallSummaryProcessor.name);

  constructor(private readonly summaries: AssistantCallSummaryService) {
    super();
  }

  async process(job: Job<CallSummaryJob>): Promise<void> {
    try {
      await this.summaries.runJob(job.data);
    } catch (err) {
      this.logger.warn(`call summary job ${job.id} failed: ${String((err as Error)?.message || err)}`);
      throw err;
    }
  }
}
