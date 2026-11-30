import { MarketingGrowthModule } from '../social/growth/marketing-growth.module.js';
import { Module, forwardRef } from '@nestjs/common';
import { AiVisibilityController } from './ai-visibility.controller.js';
import { AiVisibilityService } from './ai-visibility.service.js';
import { AiPresenceService } from './ai-presence.service.js';
import { BullModule } from '@nestjs/bullmq';
import { DatabaseModule } from '../../core/database/database.module.js';
import { QueueModule } from '../../core/queue/queue.module.js';
import { AiModule } from '../ai/ai.module.js';
import { LeadsModule } from '../leads/leads.module.js';
import { SocialModule } from '../social/social.module.js';
import { SitesController } from './sites.controller.js';
import { PublicSitesController } from './public-sites.controller.js';
import { SitesService } from './sites.service.js';
import { SiteArtService } from './site-art.service.js';
import { SiteBlogController } from './site-blog.controller.js';
import {
  PublicBlogController,
  PublicBlogPreviewController,
} from './public-blog.controller.js';
import { SiteBlogService } from './site-blog.service.js';
import { SiteBlogAiService } from './site-blog-ai.service.js';
import { SiteBlogAiController } from './site-blog-ai.controller.js';
import { SiteRedirectsService } from './site-redirects.service.js';
import { SiteBlogPlanService } from './site-blog-plan.service.js';
import { SiteBlogPlanController } from './site-blog-plan.controller.js';
import { SiteLocalService } from './site-local.service.js';
import { SiteLocalController } from './site-local.controller.js';
import { SiteBlogAssistService } from './site-blog-assist.service.js';
import { SiteBlogAssistController } from './site-blog-assist.controller.js';
import { SiteBlogEditorService } from './site-blog-editor.service.js';
import { SiteBlogHealthService } from './site-blog-health.service.js';
import { SiteBlogEditorController } from './site-blog-editor.controller.js';
import {
  PublicRedirectsController,
  SiteRedirectsController,
} from './site-redirects.controller.js';
import { SiteGeneratorService } from './site-generator.service.js';
import { SitesProcessor } from './sites.processor.js';
import { SiteDomainService } from './site-domain.service.js';
import { SiteFormsService } from './site-forms.service.js';
import { SiteLandingService } from './site-landing.service.js';
import {
  PublicSiteFormsController,
  SiteFormsController,
  SiteSubmissionsController,
} from './site-forms.controller.js';
import {
  PublicSiteDomainController,
  SiteDomainController,
} from './site-domain.controller.js';

const providers: any[] = [
  SitesService,
  AiVisibilityService,
  AiPresenceService,
  SiteGeneratorService,
  SiteArtService,
  SiteBlogService,
  SiteBlogAiService,
  SiteRedirectsService,
  SiteBlogPlanService,
  SiteLocalService,
  SiteBlogAssistService,
  SiteBlogEditorService,
  SiteBlogHealthService,
  SiteDomainService,
  SiteFormsService,
  SiteLandingService,
];
if (process.env.DISABLE_BACKGROUND_WORKERS !== 'true')
  providers.push(SitesProcessor);

@Module({
  imports: [
    DatabaseModule,
    QueueModule,
    forwardRef(() => AiModule),
    forwardRef(() => LeadsModule),
    SocialModule,
    MarketingGrowthModule,
    BullModule.registerQueue({ name: 'sites' }),
  ],
  controllers: [
    // Static public routes (by-host, traefik-config) before PublicSitesController's :subdomain.
    PublicSiteDomainController,
    SiteDomainController,
    SiteFormsController,
    SiteSubmissionsController,
    PublicSiteFormsController,
    SitesController,
    PublicSitesController,
    SiteBlogController,
    SiteBlogAiController,
    SiteRedirectsController,
    SiteBlogPlanController,
    SiteLocalController,
    SiteBlogAssistController,
    SiteBlogEditorController,
    AiVisibilityController,
    PublicRedirectsController,
    PublicBlogController,
    PublicBlogPreviewController,
  ],
  providers,
  exports: [
    SitesService,
    SiteGeneratorService,
    SiteBlogService,
    SiteBlogPlanService,
    SiteBlogHealthService,
    SiteRedirectsService,
    SiteDomainService,
    SiteFormsService,
    SiteLandingService,
    AiVisibilityService,
    AiPresenceService,
  ],
})
export class SitesModule {}
