import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { SOCIAL_COMMENTS_QUEUE } from './social-comment.events.js';
import { SocialCommentsService } from './social-comments.service.js';
import { SocialWhatsappHandoffService } from './social-whatsapp-handoff.service.js';

/** Comment backfills and the delayed first WhatsApp message after a social chat. */
@Injectable()
@Processor(SOCIAL_COMMENTS_QUEUE, { concurrency: 2 })
export class SocialCommentsProcessor extends WorkerHost {
  private readonly logger = new Logger(SocialCommentsProcessor.name);

  constructor(
    private readonly comments: SocialCommentsService,
    private readonly handoff: SocialWhatsappHandoffService,
  ) {
    super();
  }

  async process(job: Job): Promise<unknown> {
    switch (job.name) {
      case 'whatsapp-handoff':
        return this.handoff.run(job.data);
      case 'backfill':
        return this.comments.runBackfill(job.data.organizationId, job.data.days);
      default:
        this.logger.warn(`Unknown job ${job.name}`);
        return null;
    }
  }
}
