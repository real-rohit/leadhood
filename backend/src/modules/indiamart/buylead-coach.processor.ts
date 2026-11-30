import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Job, Queue } from 'bullmq';
import { BuyLeadService } from './buylead.service.js';

/** Daily: orgs with BuyLead self-tuning on get their small, well-supported rule changes applied. */
@Injectable()
@Processor('buylead-coach')
export class BuyLeadCoachProcessor extends WorkerHost implements OnModuleInit {
  private readonly logger = new Logger(BuyLeadCoachProcessor.name);

  constructor(
    private readonly buyleads: BuyLeadService,
    @InjectQueue('buylead-coach') private readonly queue: Queue,
  ) {
    super();
  }

  async onModuleInit() {
    try {
      await this.queue.add(
        'tune',
        {},
        {
          // 21:00 UTC = 02:30 IST: changes are in place before the working day.
          repeat: { pattern: '0 21 * * *' },
          jobId: 'buylead-coach-daily',
          removeOnComplete: true,
          removeOnFail: true,
        },
      );
    } catch (err) {
      this.logger.error(`Failed to register the daily BuyLead tuning: ${(err as Error).message}`);
    }
  }

  async process(job: Job) {
    if (job.name === 'tune') return this.buyleads.selfTuneAll();
    this.logger.warn(`Unknown buylead-coach job: ${job.name}`);
    return null;
  }
}
