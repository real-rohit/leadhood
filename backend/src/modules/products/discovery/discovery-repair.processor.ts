import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import {
  DISCOVERY_REPAIR_QUEUE,
  type DiscoveryRepairJobData,
} from '../product-embed.constants.js';
import { DiscoveryRepairService } from './discovery-repair.service.js';

/** One batch of a re-embed run at a time (the run itself is rate limited). */
@Processor(DISCOVERY_REPAIR_QUEUE, { concurrency: 1 })
export class DiscoveryRepairProcessor extends WorkerHost {
  private readonly logger = new Logger(DiscoveryRepairProcessor.name);

  constructor(private readonly repair: DiscoveryRepairService) {
    super();
  }

  async process(job: Job<DiscoveryRepairJobData>): Promise<void> {
    const result = await this.repair.runBatch(job.data);
    this.logger.log(
      `re-embed run ${job.data.runId} batch at ${job.data.cursor}: ${result}`,
    );
  }
}
