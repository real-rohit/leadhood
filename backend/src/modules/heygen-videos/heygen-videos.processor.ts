import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Job, Queue } from 'bullmq';
import { HeygenVideosService } from './heygen-videos.service.js';

/** Every minute: check HeyGen videos that are still rendering and save the finished ones. */
@Injectable()
@Processor('heygen-videos', { concurrency: 1 })
export class HeygenVideosProcessor extends WorkerHost implements OnModuleInit {
  private readonly logger = new Logger(HeygenVideosProcessor.name);

  constructor(
    private readonly videos: HeygenVideosService,
    @InjectQueue('heygen-videos') private readonly queue: Queue,
  ) {
    super();
  }

  async onModuleInit() {
    try {
      await this.queue.add(
        'poll',
        {},
        {
          repeat: { pattern: '* * * * *' },
          jobId: 'heygen-videos-poller',
          removeOnComplete: true,
          removeOnFail: true,
        },
      );
    } catch (err) {
      this.logger.error(`Could not schedule the HeyGen poller: ${(err as Error).message}`);
    }
  }

  async process(job: Job): Promise<void> {
    if (job.name === 'poll') await this.videos.pollRendering(20);
  }
}
