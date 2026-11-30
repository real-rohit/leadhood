import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Job, Queue } from 'bullmq';
import { SearchConsoleService } from './search-console.service.js';

/** G7.4: the daily Search Console sync, with the drop alerts. */
@Injectable()
@Processor('search-console')
export class SearchConsoleProcessor extends WorkerHost implements OnModuleInit {
  private readonly logger = new Logger(SearchConsoleProcessor.name);

  constructor(
    private readonly search: SearchConsoleService,
    @InjectQueue('search-console') private readonly queue: Queue,
  ) {
    super();
  }

  async onModuleInit() {
    try {
      await this.queue.add(
        'sync',
        {},
        {
          // Daily 00:40 UTC (06:10 IST): yesterday's settled numbers are ready by morning.
          repeat: { pattern: '40 0 * * *' },
          jobId: 'search-console-sync',
          removeOnComplete: true,
          removeOnFail: true,
        },
      );
    } catch (err) {
      this.logger.error(
        `Failed to register the Search Console sync: ${(err as Error).message}`,
      );
    }
  }

  async process(job: Job) {
    if (job.name === 'sync') return this.search.syncDue();
    this.logger.warn(`Unknown search-console job: ${job.name}`);
    return null;
  }
}
