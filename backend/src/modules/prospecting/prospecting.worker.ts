import { Logger } from '@nestjs/common';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job } from 'bullmq';
import { PROSPECTING_QUEUE, type ProspectingJob } from './prospecting.constants.js';
import { ProspectingService } from './prospecting.service.js';

/**
 * One job = one step of one prospect list (ProspectingService.runStep); the step queues the next.
 * After the last retry fails the list is marked failed. Not registered when
 * DISABLE_BACKGROUND_WORKERS=true.
 */
@Processor(PROSPECTING_QUEUE, { concurrency: 2 })
export class ProspectingWorker extends WorkerHost {
  private readonly logger = new Logger(ProspectingWorker.name);

  constructor(private readonly prospecting: ProspectingService) {
    super();
  }

  async process(job: Job<ProspectingJob>): Promise<void> {
    const data = job.data || ({} as ProspectingJob);
    if (!data.organizationId || !data.listId || !data.runId) return;
    try {
      await this.prospecting.runStep(data);
    } catch (err: any) {
      this.logger.error(`Prospect list ${data.listId} step failed: ${err?.message || err}`);
      if (job.attemptsMade + 1 >= (job.opts.attempts ?? 1)) await this.prospecting.markFailed(data);
      throw err;
    }
  }
}
