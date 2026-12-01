import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Job, Queue } from 'bullmq';
import { WhatsappStatusService } from './whatsapp-status.service.js';

/** A scan stops after this many sends; the next scan (a minute later) carries on. */
const MAX_SENDS_PER_SCAN = 100;

/**
 * Every minute: keep plan slots for today and tomorrow in place, then post the statuses whose
 * time has come. The claim (scheduled → posting) is done in SQL, so two scans never double-post.
 */
@Injectable()
@Processor('whatsapp-status', { concurrency: 1 })
export class WhatsappStatusProcessor extends WorkerHost implements OnModuleInit {
  private readonly logger = new Logger(WhatsappStatusProcessor.name);

  constructor(
    private readonly status: WhatsappStatusService,
    @InjectQueue('whatsapp-status') private readonly queue: Queue,
  ) {
    super();
  }

  async onModuleInit() {
    try {
      await this.queue.add(
        'scan',
        {},
        {
          repeat: { pattern: '* * * * *' },
          jobId: 'whatsapp-status-scanner',
          removeOnComplete: true,
          removeOnFail: true,
        },
      );
    } catch (err) {
      this.logger.error(`Could not schedule the status scanner: ${(err as Error).message}`);
    }
  }

  async process(job: Job): Promise<void> {
    if (job.name !== 'scan') return;
    await this.status.syncAllPlans();
    await this.status.failStuck();
    // Queue videos for newly added products before picking content, so new stock goes up next.
    await this.status.sweepNewStock().catch((err) =>
      this.logger.warn(`New-stock sweep failed: ${(err as Error).message}`),
    );
    // The line was empty when the last scan ended, so anything far past its time now was missed
    // in an outage. After this, late rows are only ones waiting behind a long send: keep them.
    await this.status.skipMissed();
    // One at a time: a number posting many statuses at once looks like a bot, and many numbers
    // sending a video together time out. Each row is claimed only when its turn comes.
    for (let sent = 0; sent < MAX_SENDS_PER_SCAN; sent++) {
      if (!(await this.status.postNextDue())) break;
    }
    // Then one more part (1,000 people) of a status that goes to every contact.
    await this.status.continueChunks();
  }
}
