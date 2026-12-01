import { Module, forwardRef } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { BullModule } from '@nestjs/bullmq';
import { DatabaseModule } from '../../core/database/database.module.js';
import { QueueModule } from '../../core/queue/queue.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { AiModule } from '../ai/ai.module.js';
import { SocialPostsController } from './social-posts.controller.js';
import { SocialPostsService } from './social-posts.service.js';
import { SocialInstagramJpegService } from './social-instagram-jpeg.service.js';
import { SocialPublisherService } from './social-publisher.service.js';
import { SocialPublishProcessor } from './social-publish.processor.js';
import { SocialContentController } from './content/social-content.controller.js';
import { SocialContentService } from './content/social-content.service.js';
import { SocialContentProcessor } from './content/social-content.processor.js';
import { SocialSpendService } from './content/social-spend.service.js';
import { MarketingGrowthModule } from './growth/marketing-growth.module.js';
import { SocialPerformanceService } from './growth/social-performance.service.js';
import { SocialGrowthService } from './growth/social-growth.service.js';
import { SocialIdeasService } from './growth/social-ideas.service.js';
import { SocialOpsDraftService } from './growth/social-ops-draft.service.js';
import { SocialReviewsService } from './growth/social-reviews.service.js';
import { SocialReviewsController } from './growth/social-reviews.controller.js';
import { EvolutionModule } from '../evolution/evolution.module.js';
import { InboxModule } from '../inbox/inbox.module.js';
import { KnowledgeSourcesModule } from '../knowledge-sources/knowledge-sources.module.js';
import { MarketingMaterialsModule } from '../marketing-materials/marketing-materials.module.js';
import { MarketingOffersController } from './growth/marketing-offers.controller.js';
import { SocialWeeklyReportService } from './growth/social-weekly-report.service.js';
import { SocialBoostService } from './growth/social-boost.service.js';
import {
  SocialBoostController,
  SocialCompetitorsController,
} from './growth/social-boost.controller.js';
import { SocialCompetitorsService } from './growth/social-competitors.service.js';
import { CommentAssistService } from './comment-assist/comment-assist.service.js';
import { CommentAssistController } from './comment-assist/comment-assist.controller.js';
import { LinkedinOutreachService } from './linkedin-outreach/linkedin-outreach.service.js';
import { LinkedinOutreachController } from './linkedin-outreach/linkedin-outreach.controller.js';
import { SocialPerformanceController } from './growth/social-performance.controller.js';
import { SocialAccountsService } from './accounts/social-accounts.service.js';
import { SocialOAuthPublisherService } from './accounts/oauth-publisher.service.js';
import { SocialCommentsService } from './comments/social-comments.service.js';
import { SocialCommentsController } from './comments/social-comments.controller.js';
import { SocialCommentsProcessor } from './comments/social-comments.processor.js';
import { SocialWhatsappHandoffService } from './comments/social-whatsapp-handoff.service.js';
import { SOCIAL_COMMENTS_QUEUE } from './comments/social-comment.events.js';
import { LeadsModule } from '../leads/leads.module.js';
import { MetaConnectService } from './accounts/meta-connect.service.js';
import { MetaBusinessConnectionService } from './accounts/meta-business-connection.service.js';
import { MetaBusinessConnectionController } from './accounts/meta-business-connection.controller.js';
import { SocialSetupStatusService } from './accounts/social-setup-status.service.js';
import { MessengerModule } from '../messenger/messenger.module.js';
import { InstagramModule } from '../instagram/instagram.module.js';
import {
  MetaConnectController,
  SocialAccountsController,
  SocialSetupStatusController,
  SocialOAuthCallbackController,
} from './accounts/social-accounts.controller.js';

import { MetaGraphClient } from './meta-suite/meta-graph.client.js';
import { MetaPageTokenService } from './meta-suite/meta-page-token.service.js';
import { SocialEngagementService } from './meta-suite/social-engagement.service.js';
import { SocialInsightsService } from './meta-suite/social-insights.service.js';
import { SocialDiscoveryService } from './meta-suite/social-discovery.service.js';
import { SocialShoppingService } from './meta-suite/social-shopping.service.js';
import { SocialSuiteController } from './meta-suite/social-suite.controller.js';

const providers: any[] = [
  // Meta 360 social suite (insights, discovery, shop tags, moderation, mentions).
  MetaGraphClient,
  MetaPageTokenService,
  SocialEngagementService,
  SocialInsightsService,
  SocialDiscoveryService,
  SocialShoppingService,
  SocialPostsService,
  SocialInstagramJpegService,
  SocialWeeklyReportService,
  SocialBoostService,
  SocialCompetitorsService,
  CommentAssistService,
  LinkedinOutreachService,
  SocialPublisherService,
  SocialContentService,
  SocialSpendService,
  SocialAccountsService,
  MetaConnectService,
  MetaBusinessConnectionService,
  SocialSetupStatusService,
  SocialCommentsService,
  SocialWhatsappHandoffService,
  SocialOAuthPublisherService,
  SocialPerformanceService,
  SocialGrowthService,
  SocialIdeasService,
  SocialOpsDraftService,
  SocialReviewsService,
];

if (process.env.DISABLE_BACKGROUND_WORKERS !== 'true') {
  providers.push(
    SocialPublishProcessor,
    SocialContentProcessor,
    SocialCommentsProcessor,
  );
}

@Module({
  imports: [
    DatabaseModule,
    QueueModule,
    HttpModule,
    NotificationsModule,
    MessengerModule,
    InstagramModule,
    forwardRef(() => LeadsModule),
    MarketingGrowthModule,
    forwardRef(() => MarketingMaterialsModule),
    forwardRef(() => EvolutionModule),
    forwardRef(() => InboxModule),
    KnowledgeSourcesModule,
    forwardRef(() => AiModule),
    BullModule.registerQueue(
      { name: 'social-publish' },
      { name: 'social-content' },
      { name: SOCIAL_COMMENTS_QUEUE },
      { name: 'outbound-messages' },
    ),
  ],
  controllers: [
    SocialPostsController,
    SocialContentController,
    SocialAccountsController,
    MetaConnectController,
    MetaBusinessConnectionController,
    SocialSetupStatusController,
    SocialCommentsController,
    SocialOAuthCallbackController,
    SocialPerformanceController,
    MarketingOffersController,
    SocialBoostController,
    SocialCompetitorsController,
    CommentAssistController,
    LinkedinOutreachController,
    SocialReviewsController,
    SocialSuiteController,
  ],
  providers,
  exports: [
    SocialPostsService,
    SocialWeeklyReportService,
    SocialBoostService,
    SocialCompetitorsService,
    CommentAssistService,
    LinkedinOutreachService,
    SocialContentService,
    SocialCommentsService,
    // Used by the MCP tools (same services as the web pages).
    SocialAccountsService,
    MetaConnectService,
    MetaBusinessConnectionService,
    SocialSetupStatusService,
    SocialPerformanceService,
    SocialGrowthService,
    SocialIdeasService,
    SocialReviewsService,
    MetaPageTokenService,
    SocialEngagementService,
    SocialInsightsService,
    SocialDiscoveryService,
    SocialShoppingService,
  ],
})
export class SocialModule {}
