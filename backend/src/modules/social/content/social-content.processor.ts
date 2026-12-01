import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Job, Queue } from 'bullmq';
import { SocialContentService } from './social-content.service.js';
import { SocialGrowthService } from '../growth/social-growth.service.js';
import { SocialOpsDraftService } from '../growth/social-ops-draft.service.js';
import { SocialReviewsService } from '../growth/social-reviews.service.js';

/** Planner runs (LLM-heavy, kept off the publish queue) and the Monday auto-plan. */
@Injectable()
@Processor('social-content', {
  // Each run is one org's LLM calls on that org's own key, so runs parallelise well.
  concurrency: Math.max(1, Number(process.env.SOCIAL_CONTENT_CONCURRENCY) || 5),
})
export class SocialContentProcessor extends WorkerHost implements OnModuleInit {
  private readonly logger = new Logger(SocialContentProcessor.name);

  constructor(
    private readonly content: SocialContentService,
    private readonly growth: SocialGrowthService,
    private readonly opsDrafts: SocialOpsDraftService,
    private readonly reviews: SocialReviewsService,
    @InjectQueue('social-content') private readonly queue: Queue,
  ) {
    super();
  }

  async onModuleInit() {
    try {
      await this.queue.add(
        'auto-plan',
        {},
        {
          // Mondays 02:30 UTC (08:00 IST): drafts are waiting when the owner starts the week.
          repeat: { pattern: '30 2 * * 1' },
          jobId: 'social-auto-plan',
          removeOnComplete: true,
          removeOnFail: true,
        },
      );
    } catch (err) {
      this.logger.error(
        `Failed to register social auto-plan: ${(err as Error).message}`,
      );
    }
    try {
      await this.queue.add(
        'weekly-brief',
        {},
        {
          // Mondays 03:15 UTC (08:45 IST), after the auto-plan: the owner's week starts with it.
          repeat: { pattern: '15 3 * * 1' },
          jobId: 'social-weekly-brief',
          removeOnComplete: true,
          removeOnFail: true,
        },
      );
    } catch (err) {
      this.logger.error(
        `Failed to register weekly brief: ${(err as Error).message}`,
      );
    }
    try {
      await this.queue.add(
        'review-requests',
        {},
        {
          // Hourly: send due photo/review requests and read the replies (G2.4).
          repeat: { pattern: '20 * * * *' },
          jobId: 'social-review-requests',
          removeOnComplete: true,
          removeOnFail: true,
        },
      );
    } catch (err) {
      this.logger.error(
        `Failed to register review requests: ${(err as Error).message}`,
      );
    }
  }

  async process(job: Job) {
    if (job.name === 'plan') {
      const { organizationId, runId, days, count } = job.data as {
        organizationId: string;
        runId: string;
        days: number;
        count: number;
      };
      await this.content.runPlan(organizationId, runId, days, count);
      return { runId };
    }
    if (job.name === 'auto-plan') {
      const pruned = await this.content.pruneOldEmbeddings();
      return { started: await this.content.autoPlanDue(), pruned };
    }
    if (job.name === 'review-requests') {
      return this.reviews.sweep();
    }
    if (job.name === 'ops-draft') {
      const { organizationId, submissionId } = job.data as {
        organizationId: string;
        submissionId: string;
      };
      const out = await this.opsDrafts.draftFromSubmission(
        organizationId,
        submissionId,
      );
      if (out.status === 'skipped') {
        this.logger.log(`Ops draft skipped for ${submissionId}: ${out.reason}`);
      }
      return out;
    }
    if (job.name === 'weekly-brief') {
      return { briefs: await this.growth.weeklyBriefsDue() };
    }
    this.logger.warn(`Unknown social-content job: ${job.name}`);
    return null;
  }
}
