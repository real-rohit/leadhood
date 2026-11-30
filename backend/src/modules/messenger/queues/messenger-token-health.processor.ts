import { Processor, WorkerHost, InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Job, Queue } from 'bullmq';
import { MessengerTokenHealthService } from '../services/messenger-token-health.service.js';

export const MESSENGER_TOKEN_HEALTH_QUEUE = 'messenger-token-health';

@Injectable()
@Processor(MESSENGER_TOKEN_HEALTH_QUEUE)
export class MessengerTokenHealthProcessor
  extends WorkerHost
  implements OnModuleInit
{
  private readonly logger = new Logger(MessengerTokenHealthProcessor.name);

  constructor(
    private readonly health: MessengerTokenHealthService,
    @InjectQueue(MESSENGER_TOKEN_HEALTH_QUEUE)
    private readonly queue: Queue,
  ) {
    super();
  }

  async onModuleInit() {
    try {
      await this.queue.add(
        'check-all',
        {},
        {
          repeat: { pattern: '35 3 * * *' }, // 03:35 UTC daily (~09:05 IST)
          jobId: 'messenger-token-health-daily',
          removeOnComplete: true,
          removeOnFail: true,
        },
      );
      this.logger.log('Registered daily Messenger token health job');
    } catch (err: any) {
      this.logger.error(
        `Failed to register Messenger token health job: ${err.message}`,
      );
    }
  }

  async process(job: Job) {
    if (job.name !== 'check-all') {
      this.logger.warn(`Unknown Messenger token job: ${job.name}`);
      return null;
    }
    return this.health.checkAll();
  }
}
