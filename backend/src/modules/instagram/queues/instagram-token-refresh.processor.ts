import { Processor, WorkerHost, InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Job, Queue } from 'bullmq';
import { InstagramTokenRefreshService } from '../services/instagram-token-refresh.service.js';

export const INSTAGRAM_TOKEN_REFRESH_QUEUE = 'instagram-token-refresh';

@Injectable()
@Processor(INSTAGRAM_TOKEN_REFRESH_QUEUE)
export class InstagramTokenRefreshProcessor
  extends WorkerHost
  implements OnModuleInit
{
  private readonly logger = new Logger(InstagramTokenRefreshProcessor.name);

  constructor(
    private readonly refreshService: InstagramTokenRefreshService,
    @InjectQueue(INSTAGRAM_TOKEN_REFRESH_QUEUE)
    private readonly queue: Queue,
  ) {
    super();
  }

  async onModuleInit() {
    try {
      await this.queue.add(
        'refresh-due',
        {},
        {
          repeat: { pattern: '20 3 * * *' }, // 03:20 UTC daily (~08:50 IST)
          jobId: 'instagram-token-refresh-daily',
          removeOnComplete: true,
          removeOnFail: true,
        },
      );
      this.logger.log('Registered daily Instagram token refresh job');
    } catch (err: any) {
      this.logger.error(
        `Failed to register Instagram token refresh job: ${err.message}`,
      );
    }
  }

  async process(job: Job) {
    if (job.name !== 'refresh-due') {
      this.logger.warn(`Unknown Instagram token job: ${job.name}`);
      return null;
    }
    return this.refreshService.refreshDueTokens();
  }
}
