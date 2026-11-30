import { Injectable, Logger } from '@nestjs/common';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import type { MetaLeadgenReceivedEvent } from '../../shared/utils/meta-webhook-messaging.util.js';
import { MetaLeadgenService } from './meta-leadgen.service.js';

export const META_LEADGEN_QUEUE = 'meta-leadgen';

/** Turns queued lead-form submissions into CRM leads (fetch from Meta, create / merge, first reply). */
@Injectable()
@Processor(META_LEADGEN_QUEUE, { concurrency: 2 })
export class MetaLeadgenProcessor extends WorkerHost {
  private readonly logger = new Logger(MetaLeadgenProcessor.name);

  constructor(private readonly leadgen: MetaLeadgenService) {
    super();
  }

  async process(job: Job<MetaLeadgenReceivedEvent>) {
    if (job.name !== 'ingest') {
      this.logger.warn(`Unknown ${META_LEADGEN_QUEUE} job: ${job.name}`);
      return null;
    }
    return this.leadgen.handleReceived(job.data);
  }
}
