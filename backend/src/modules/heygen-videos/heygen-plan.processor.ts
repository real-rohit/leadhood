import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Job, Queue } from 'bullmq';
import { HeygenPlanService } from './heygen-plan.service.js';

/**
 * Every 15 minutes: runs the HeyGen auto video plans whose day and time have come (writes
 * drafts; 'auto' plans also make the videos). The slot claim is done in SQL, so a scan never
 * runs a slot twice.
 */
@Injectable()
@Processor('heygen-video-plans', { concurrency: 1 })
export class HeygenPlanProcessor extends WorkerHost implements OnModuleInit {
  private readonly logger = new Logger(HeygenPlanProcessor.name);

  constructor(
    private readonly plans: HeygenPlanService,
    @InjectQueue('heygen-video-plans') private readonly queue: Queue,
  ) {
    super();
  }

  async onModuleInit() {
    try {
      await this.queue.add(
        'scan',
        {},
        {
          repeat: { pattern: '*/15 * * * *' },
          jobId: 'heygen-video-plan-scanner',
          removeOnComplete: true,
          removeOnFail: true,
        },
      );
    } catch (err) {
      this.logger.error(`Could not schedule the HeyGen plan scanner: ${(err as Error).message}`);
    }
  }

  async process(job: Job): Promise<void> {
    if (job.name === 'scan') await this.plans.runDuePlans();
  }
}
