import { Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { DatabaseModule } from '../../core/database/database.module.js';
import { InstagramInstancesController } from './controllers/instagram-instances.controller.js';
import { InstagramWebhooksController } from './controllers/instagram-webhooks.controller.js';
import { InstagramInstancesService } from './services/instagram-instances.service.js';
import { InstagramWebhookService } from './services/instagram-webhook.service.js';
import { InstagramGraphService } from './services/instagram-graph.service.js';
import { InstagramTokenRefreshService } from './services/instagram-token-refresh.service.js';
import {
  InstagramTokenRefreshProcessor,
  INSTAGRAM_TOKEN_REFRESH_QUEUE,
} from './queues/instagram-token-refresh.processor.js';
import { InstagramInsightsService } from './services/instagram-insights.service.js';
import {
  InstagramInsightsProcessor,
  INSTAGRAM_INSIGHTS_QUEUE,
} from './queues/instagram-insights.processor.js';
import { InstagramInsightsController } from './controllers/instagram-insights.controller.js';

import { BullModule } from '@nestjs/bullmq';

@Module({
  imports: [
    DatabaseModule,
    HttpModule,
    BullModule.registerQueue(
      { name: 'message-processing' },
      { name: INSTAGRAM_TOKEN_REFRESH_QUEUE },
      { name: INSTAGRAM_INSIGHTS_QUEUE },
    ),
  ],
  controllers: [
    InstagramInstancesController,
    InstagramWebhooksController,
    InstagramInsightsController,
  ],
  providers: [
    InstagramInstancesService,
    InstagramWebhookService,
    InstagramGraphService,
    InstagramTokenRefreshService,
    // The tick worker takes real queue jobs: not in one-off scripts / test servers.
    ...(process.env.DISABLE_BACKGROUND_WORKERS !== 'true' ? [InstagramTokenRefreshProcessor] : []),
    InstagramInsightsService,
    InstagramInsightsProcessor,
  ],
  exports: [
    InstagramGraphService,
    InstagramInstancesService,
    InstagramInsightsService,
  ],
})
export class InstagramModule {}
