import { Injectable, Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';

export const AI_AUTO_RESUME_QUEUE = 'ai-auto-resume';
export const AI_AUTO_RESUME_JOB = 'auto-resume-ai';

/** Default window an agent's inbox reply pauses the AI before it auto-resumes. */
export const DEFAULT_AGENT_REPLY_PAUSE_MS = 30 * 60 * 1000;

export interface AiAutoResumeJobData {
  organizationId: string;
  conversationId: string;
}

/**
 * Schedules (and cancels) the delayed job that re-activates the AI after a soft
 * pause — either an agent inbox reply or a manual Pause AI with auto-resume.
 * One job per conversation; re-scheduling resets the timer.
 */
@Injectable()
export class AiAutoResumeService {
  private readonly logger = new Logger(AiAutoResumeService.name);

  constructor(
    @InjectQueue(AI_AUTO_RESUME_QUEUE)
    private readonly queue: Queue<AiAutoResumeJobData>,
  ) {}

  jobId(conversationId: string): string {
    return `ai-auto-resume-${conversationId}`;
  }

  async schedule(
    data: AiAutoResumeJobData,
    delayMs: number = DEFAULT_AGENT_REPLY_PAUSE_MS,
  ): Promise<void> {
    const jobId = this.jobId(data.conversationId);
    const existing = await this.queue.getJob(jobId);
    if (existing) {
      await existing.remove().catch(() => undefined);
    }

    await this.queue.add(AI_AUTO_RESUME_JOB, data, {
      jobId,
      delay: delayMs,
      removeOnComplete: true,
      removeOnFail: { age: 24 * 3600 },
    });

    this.logger.debug(
      `Scheduled AI auto-resume for conversation ${data.conversationId} in ${Math.round(delayMs / 60000)}m`,
    );
  }

  async cancel(conversationId: string): Promise<void> {
    const job = await this.queue.getJob(this.jobId(conversationId));
    if (job) {
      await job.remove().catch(() => undefined);
    }
  }
}
