import { Module, OnModuleDestroy, OnModuleInit, forwardRef } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { DatabaseModule } from '../../core/database/database.module.js';
import { EmailModule } from '../email/email.module.js';
import { EmailInboundService } from '../email/services/email-inbound.service.js';
import { LeadsModule } from '../leads/leads.module.js';
import { AiModule } from '../ai/ai.module.js';
import { followupEmailChannel } from '../followups/utils/followup-email-channel.util.js';
import { EMAIL_CAMPAIGNS_QUEUE } from './email-marketing.constants.js';
import { EmailMarketingController } from './controllers/email-marketing.controller.js';
import { PublicEmailController } from './controllers/public-email.controller.js';
import { EmailMarketingSettingsService } from './services/email-marketing-settings.service.js';
import { EmailTemplatesService } from './services/email-templates.service.js';
import { EmailAudiencesService } from './services/email-audiences.service.js';
import { EmailCampaignsService } from './services/email-campaigns.service.js';
import { EmailCampaignSenderService } from './services/email-campaign-sender.service.js';
import { EmailTrackingService } from './services/email-tracking.service.js';
import { EmailFollowupStepService } from './services/email-followup-step.service.js';
import { ColdEmailService } from './services/cold-email.service.js';
import { DefaultEmailSuppressionCheck, EMAIL_SUPPRESSION_CHECK } from './services/email-suppression.port.js';
import { EmailCampaignsWorker } from './workers/email-campaigns.worker.js';

const providers: any[] = [
  EmailMarketingSettingsService,
  EmailTemplatesService,
  EmailAudiencesService,
  EmailCampaignsService,
  EmailCampaignSenderService,
  EmailTrackingService,
  EmailFollowupStepService,
  ColdEmailService,
  DefaultEmailSuppressionCheck,
  // MERGE POINT (workstream A): bind to the SES branch's suppression service once it lands.
  { provide: EMAIL_SUPPRESSION_CHECK, useExisting: DefaultEmailSuppressionCheck },
];
if (process.env.DISABLE_BACKGROUND_WORKERS !== 'true') providers.push(EmailCampaignsWorker);

/**
 * Email marketing (docs/email/tenant-domains-email-marketing-plan.md §B): templates, audiences,
 * campaigns with a throttled queue, unsubscribe, tracking, reports, and the email step of
 * follow-up campaigns. Mail goes out through EmailSenderService.
 */
@Module({
  imports: [
    DatabaseModule,
    EmailModule,
    BullModule.registerQueue({ name: EMAIL_CAMPAIGNS_QUEUE }),
    forwardRef(() => LeadsModule),
    forwardRef(() => AiModule),
  ],
  controllers: [EmailMarketingController, PublicEmailController],
  providers,
  exports: [
    EmailMarketingSettingsService,
    EmailTemplatesService,
    EmailAudiencesService,
    EmailCampaignsService,
    EmailTrackingService,
    ColdEmailService,
  ],
})
export class EmailMarketingModule implements OnModuleInit, OnModuleDestroy {
  constructor(
    private readonly followupStep: EmailFollowupStepService,
    private readonly tracking: EmailTrackingService,
    private readonly inbound: EmailInboundService,
  ) {}

  onModuleInit() {
    followupEmailChannel.set((p) => this.followupStep.send(p));
    this.inbound.setReplyHook((p) => this.tracking.recordReply(p));
  }

  onModuleDestroy() {
    followupEmailChannel.set(null);
    this.inbound.setReplyHook(null);
  }
}
