import { Logger } from '@nestjs/common';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job } from 'bullmq';
import { EMAIL_CAMPAIGNS_QUEUE, type EmailCampaignJob } from '../email-marketing.constants.js';
import { EmailCampaignsService } from '../services/email-campaigns.service.js';

/**
 * One job = one throttled batch of one campaign (EmailCampaignSenderService.sendBatch); the job
 * queues the next batch itself. Pause / cancel just change the status: the next batch sees it
 * and stops. Not registered when DISABLE_BACKGROUND_WORKERS=true.
 */
@Processor(EMAIL_CAMPAIGNS_QUEUE, { concurrency: 4 })
export class EmailCampaignsWorker extends WorkerHost {
  private readonly logger = new Logger(EmailCampaignsWorker.name);

  constructor(private readonly campaigns: EmailCampaignsService) {
    super();
  }

  async process(job: Job<EmailCampaignJob>): Promise<void> {
    const { organizationId, campaignId } = job.data || ({} as EmailCampaignJob);
    if (!organizationId || !campaignId) return;
    try {
      await this.campaigns.runBatch(organizationId, campaignId);
    } catch (err: any) {
      this.logger.error(`Email campaign ${campaignId} batch failed: ${err?.message || err}`);
      throw err;
    }
  }
}
