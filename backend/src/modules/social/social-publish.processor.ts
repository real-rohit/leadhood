import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Job, Queue } from 'bullmq';
import { SocialPostsService } from './social-posts.service.js';
import { SocialAccountsService } from './accounts/social-accounts.service.js';

const SCAN_BATCH_SIZE = 100;
const SCAN_MAX_BATCHES = 20;

/**
 * Every minute: claim social posts whose time has come and publish them. The claim
 * (scheduled → publishing) happens in SQL, so overlapping scans never double-post.
 */
@Injectable()
@Processor('social-publish', {
  // Instagram video polling can hold a job for minutes; keep enough workers for the 10am rush.
  concurrency: Math.max(
    1,
    Number(process.env.SOCIAL_PUBLISH_CONCURRENCY) || 10,
  ),
})
export class SocialPublishProcessor extends WorkerHost implements OnModuleInit {
  private readonly logger = new Logger(SocialPublishProcessor.name);

  constructor(
    private readonly posts: SocialPostsService,
    private readonly accounts: SocialAccountsService,
    @InjectQueue('social-publish') private readonly queue: Queue,
  ) {
    super();
  }

  async onModuleInit() {
    try {
      await this.queue.add(
        'scan-due',
        {},
        {
          repeat: { pattern: '* * * * *' },
          jobId: 'social-publish-scanner',
          removeOnComplete: true,
          removeOnFail: true,
        },
      );
      this.logger.log('Registered social publish scanner (every minute)');
      await this.queue.add(
        'account-expiry',
        {},
        {
          repeat: { pattern: '17 3 * * *' },
          jobId: 'social-account-expiry',
          removeOnComplete: true,
          removeOnFail: true,
        },
      );
    } catch (err) {
      this.logger.error(
        `Failed to register social publish scanner: ${(err as Error).message}`,
      );
    }
  }

  async process(job: Job) {
    if (job.name === 'publish-post') {
      const { postId } = job.data as { postId: string };
      return this.posts.publishPost(postId);
    }

    if (job.name === 'scan-due') {
      const recovered = await this.posts.recoverStalePublishing();
      // Drain everything due (in batches) so a popular time slot isn't spread over an hour.
      const ids: string[] = [];
      for (let batch = 0; batch < SCAN_MAX_BATCHES; batch += 1) {
        const claimed = await this.posts.claimDuePosts(SCAN_BATCH_SIZE);
        ids.push(...claimed);
        if (claimed.length < SCAN_BATCH_SIZE) break;
      }
      for (const postId of ids) {
        await this.queue.add(
          'publish-post',
          { postId },
          {
            // One job per claim; publishing is not retried by BullMQ (the post reschedules itself).
            jobId: `social-publish-${postId}-${Date.now()}`,
            attempts: 1,
            removeOnComplete: 200,
            removeOnFail: 200,
          },
        );
      }
      return { claimed: ids.length, recovered };
    }

    if (job.name === 'account-expiry') {
      return this.accounts.sweepExpiring();
    }

    this.logger.warn(`Unknown social-publish job: ${job.name}`);
    return null;
  }
}
