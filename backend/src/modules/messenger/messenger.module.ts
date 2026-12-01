import { Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { DatabaseModule } from '../../core/database/database.module.js';
import { MessengerInstancesController } from './controllers/messenger-instances.controller.js';
import { MessengerWebhooksController } from './controllers/messenger-webhooks.controller.js';
import { MessengerInstancesService } from './services/messenger-instances.service.js';
import { MessengerWebhookService } from './services/messenger-webhook.service.js';
import { MessengerGraphService } from './services/messenger-graph.service.js';
import { BullModule } from '@nestjs/bullmq';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { MessengerTokenHealthService } from './services/messenger-token-health.service.js';
import {
  MessengerTokenHealthProcessor,
  MESSENGER_TOKEN_HEALTH_QUEUE,
} from './queues/messenger-token-health.processor.js';

// Local runs (DISABLE_BACKGROUND_WORKERS) never start the daily token check.
const backgroundProviders: any[] =
  process.env.DISABLE_BACKGROUND_WORKERS === 'true'
    ? []
    : [MessengerTokenHealthProcessor];

@Module({
  imports: [
    DatabaseModule,
    HttpModule,
    NotificationsModule,
    BullModule.registerQueue(
      { name: 'message-processing' },
      { name: MESSENGER_TOKEN_HEALTH_QUEUE },
    ),
  ],
  controllers: [MessengerInstancesController, MessengerWebhooksController],
  providers: [
    MessengerInstancesService,
    MessengerWebhookService,
    MessengerGraphService,
    MessengerTokenHealthService,
    ...backgroundProviders,
  ],
  exports: [MessengerGraphService, MessengerInstancesService],
})
export class MessengerModule {}
