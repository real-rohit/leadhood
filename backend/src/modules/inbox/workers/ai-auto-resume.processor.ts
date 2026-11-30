import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger, Inject, forwardRef } from '@nestjs/common';
import { Job } from 'bullmq';
import { InboxService } from '../inbox.service.js';
import {
  AI_AUTO_RESUME_QUEUE,
  AiAutoResumeJobData,
} from '../services/ai-auto-resume.service.js';

@Processor(AI_AUTO_RESUME_QUEUE)
export class AiAutoResumeProcessor extends WorkerHost {
  private readonly logger = new Logger(AiAutoResumeProcessor.name);

  constructor(
    @Inject(forwardRef(() => InboxService))
    private readonly inboxService: InboxService,
  ) {
    super();
  }

  async process(job: Job<AiAutoResumeJobData>): Promise<void> {
    const { organizationId, conversationId } = job.data;
    try {
      await this.inboxService.autoResumeFromAgentReply(
        organizationId,
        conversationId,
      );
    } catch (err) {
      this.logger.warn(
        `AI auto-resume failed for conversation ${conversationId}: ${err}`,
      );
      throw err;
    }
  }
}
