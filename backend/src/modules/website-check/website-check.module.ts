import { BullModule } from '@nestjs/bullmq';
import { Module, forwardRef, type Provider } from '@nestjs/common';
import { DatabaseModule } from '../../core/database/database.module.js';
import { QueueModule } from '../../core/queue/queue.module.js';
import { LeadsModule } from '../leads/leads.module.js';
import { MarketingMaterialsModule } from '../marketing-materials/marketing-materials.module.js';
import { SitesModule } from '../sites/sites.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { AiModule } from '../ai/ai.module.js';
import { SocialModule } from '../social/social.module.js';
import { MarketingGrowthModule } from '../social/growth/marketing-growth.module.js';
import {
  SearchConsoleCallbackController,
  SearchConsoleController,
} from './search-console.controller.js';
import { SearchConsoleProcessor } from './search-console.processor.js';
import { SearchConsoleService } from './search-console.service.js';
import {
  WebsiteEmbedController,
  WebsiteWidgetController,
} from './website-widget.controller.js';
import { WebsiteWidgetService } from './website-widget.service.js';
import { WebsiteWatchProcessor } from './website-watch.processor.js';
import { SiteImportController } from './site-import.controller.js';
import { SiteImportService } from './site-import.service.js';
import {
  BloggerCallbackController,
  WebsiteApplyController,
} from './website-apply.controller.js';
import { BloggerOAuthService } from './blogger-oauth.service.js';
import { WebsiteApplyService } from './website-apply.service.js';
import { BlogExportService } from './blog-export.service.js';
import { BlogPublishService } from './blog-publish.service.js';
import { BlogImportService } from './blog-import.service.js';
import { BlogPublishController } from './blog-publish.controller.js';
import { WebsiteFixService } from './website-fix.service.js';
import { WebsiteCheckController } from './website-check.controller.js';
import { WebsiteCheckService } from './website-check.service.js';

const providers: Provider[] = [
  WebsiteCheckService,
  WebsiteFixService,
  WebsiteApplyService,
  BlogExportService,
  BlogPublishService,
  BlogImportService,
  BloggerOAuthService,
  SearchConsoleService,
  WebsiteWidgetService,
  SiteImportService,
];
if (process.env.DISABLE_BACKGROUND_WORKERS !== 'true') {
  providers.push(SearchConsoleProcessor, WebsiteWatchProcessor);
}

/**
 * G7 "paste your website link": check a website against the CRM (G7.1),
 * write the fixes (G7.2), make them on the business's WordPress or Shopify site (G7.3), and
 * follow its Google search numbers (G7.4), and add a WhatsApp button and enquiry form to it,
 * re-checked weekly (G7.5); or bring it into a Leadhood site (G7.6).
 */
@Module({
  imports: [
    DatabaseModule,
    QueueModule,
    NotificationsModule,
    SocialModule,
    MarketingGrowthModule,
    forwardRef(() => AiModule),
    forwardRef(() => LeadsModule),
    forwardRef(() => SitesModule),
    forwardRef(() => MarketingMaterialsModule),
    BullModule.registerQueue(
      { name: 'search-console' },
      { name: 'website-watch' },
    ),
  ],
  controllers: [
    WebsiteCheckController,
    WebsiteApplyController,
    BloggerCallbackController,
    SearchConsoleController,
    SearchConsoleCallbackController,
    WebsiteWidgetController,
    WebsiteEmbedController,
    SiteImportController,
    BlogPublishController,
  ],
  providers,
  // G11.4: blog publishing over MCP.
  exports: [
    BlogPublishService,
    BlogImportService,
    WebsiteApplyService,
    WebsiteCheckService,
  ],
})
export class WebsiteCheckModule {}
