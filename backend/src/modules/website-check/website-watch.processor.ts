import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Job, Queue } from 'bullmq';
import { WebsiteWidgetService } from './website-widget.service.js';

/** G7.5: the weekly re-check of each business's own website. */
@Injectable()
@Processor('website-watch')
export class WebsiteWatchProcessor extends WorkerHost implements OnModuleInit {
  private readonly logger = new Logger(WebsiteWatchProcessor.name);

  constructor(
    private readonly widget: WebsiteWidgetService,
    @InjectQueue('website-watch') private readonly queue: Queue,
  ) {
    super();
  }

  async onModuleInit() {
    try {
      await this.queue.add(
        'watch',
        {},
        {
          // Sundays 21:10 UTC (Monday 02:40 IST): findings are waiting with the Monday brief.
          repeat: { pattern: '10 21 * * 0' },
          jobId: 'website-watch-weekly',
          removeOnComplete: true,
          removeOnFail: true,
        },
      );
    } catch (err) {
      this.logger.error(
        `Failed to register the weekly website check: ${(err as Error).message}`,
      );
    }
  }

  async process(job: Job) {
    if (job.name === 'watch') return this.widget.watchDue();
    this.logger.warn(`Unknown website-watch job: ${job.name}`);
    return null;
  }
}
