import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import type { Job, Queue } from 'bullmq';
import type { GroupBotJobPayload } from '../block-bot/block-bot.types.js';
import { SUPPORT_DESK_QUEUE } from './support-desk.constants.js';
import { SupportAgentService, type SupportTurnJob } from './support-agent.service.js';
import { SupportDeskService } from './support-desk.service.js';
import { BotReviewFeedService } from './bot-review-feed.service.js';

export type SupportMessageJob = GroupBotJobPayload & { groupId: string; supportOrgId?: string | null };

/** Support groups (instant reply, then the AI turn) and the owners' approval group. */
@Injectable()
@Processor(SUPPORT_DESK_QUEUE, { concurrency: 4 })
export class SupportDeskProcessor extends WorkerHost implements OnModuleInit {
  private readonly logger = new Logger(SupportDeskProcessor.name);

  constructor(
    private readonly agent: SupportAgentService,
    private readonly desk: SupportDeskService,
    private readonly botReview: BotReviewFeedService,
    @InjectQueue(SUPPORT_DESK_QUEUE) private readonly queue: Queue,
  ) {
    super();
  }

  /** Bot review cards: every 3 minutes (does nothing unless the support desk lists botReviewGroupIds). */
  async onModuleInit() {
    await this.queue
      .add('bot-review-tick', {}, { jobId: 'bot-review-tick', repeat: { every: 180_000 }, removeOnComplete: true, removeOnFail: 50 })
      .catch((err) => this.logger.warn(`bot review schedule failed: ${String(err)}`));
  }

  async process(job: Job<SupportMessageJob | SupportTurnJob | Record<string, never>>) {
    try {
      if (job.name === 'support-message') return await this.agent.onMessage(job.data as SupportMessageJob);
      if (job.name === 'review-message') return await this.agent.onReviewGroupMessage(job.data as SupportMessageJob);
      if (job.name === 'bot-review-tick') return await this.botReview.tick();
      if (job.name === 'support-turn') return await this.agent.runTurn(job.data as SupportTurnJob);
      if (job.name === 'approval-mirror') return await this.desk.mirrorApprovalPost(job.data as any);
      if (job.name === 'approval-dm') return await this.desk.onApprovalDm(job.data as any);
      if (job.name === 'approval-message') {
        const d = job.data as SupportMessageJob;
        return await this.desk.onApprovalMessage(d, d.groupId);
      }
    } catch (err: any) {
      this.logger.error(`support-desk job ${job.name} ${job.id} failed: ${err?.message}`, err?.stack);
      throw err;
    }
  }
}
