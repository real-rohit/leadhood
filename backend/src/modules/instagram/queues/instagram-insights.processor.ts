import { Processor, WorkerHost, InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Job, Queue } from 'bullmq';
import { InstagramInsightsService } from '../services/instagram-insights.service.js';
import { INSTAGRAM_INSIGHTS_QUEUE } from '../utils/instagram-insights.util.js';

export { INSTAGRAM_INSIGHTS_QUEUE };

@Injectable()
@Processor(INSTAGRAM_INSIGHTS_QUEUE)
export class InstagramInsightsProcessor
  extends WorkerHost
  implements OnModuleInit
{
  private readonly logger = new Logger(InstagramInsightsProcessor.name);

  constructor(
    private readonly insights: InstagramInsightsService,
    @InjectQueue(INSTAGRAM_INSIGHTS_QUEUE)
    private readonly queue: Queue,
  ) {
    super();
  }

  async onModuleInit() {
    if (process.env.DISABLE_BACKGROUND_WORKERS === 'true') return;
    try {
      await this.queue.add(
        'sync-all',
        {},
        {
          // After the 03:20 token refresh; Meta's day ends 07:00/08:00 UTC, so run twice.
          repeat: { pattern: '10 4,9 * * *' },
          jobId: 'instagram-insights-daily',
          removeOnComplete: true,
          removeOnFail: true,
        },
      );
      this.logger.log('Registered Instagram insights sync job');
    } catch (err: any) {
      this.logger.error(
        `Failed to register Instagram insights sync job: ${err.message}`,
      );
    }
  }

  async process(job: Job<{ organizationId?: string }>) {
    if (job.name === 'sync-all') return this.insights.syncAll();
    if (job.name === 'sync-org' && job.data?.organizationId) {
      return this.insights.syncOrganization(job.data.organizationId);
    }
    this.logger.warn(`Unknown Instagram insights job: ${job.name}`);
    return null;
  }
}
