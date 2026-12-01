import { StatusOnlyNumbersService } from './services/status-only-numbers.service.js';
import { StatusRepliesService } from './services/status-replies.service.js';
import { PlanLimitsModule } from '../billing/plan-limits.module.js';
import { Module, forwardRef } from '@nestjs/common';
import { EvolutionWebhooksController } from './controllers/evolution-webhooks.controller.js';
import { WhatsappInstancesController } from './controllers/whatsapp-instances.controller.js';
import { WhatsappInstancesService } from './services/whatsapp-instances.service.js';
import { ConversationResolver } from './services/conversation.resolver.js';
import { MediaIngestService } from './services/media-ingest.service.js';
import { MediaIngestRecoveryService } from './services/media-ingest-recovery.service.js';
import { EvolutionLidMapService } from './services/evolution-lid-map.service.js';
import { EvolutionInboundCatchupService } from './services/evolution-inbound-catchup.service.js';
import { EvolutionStatusReconcileService } from './services/evolution-status-reconcile.service.js';
import { EvolutionDeafWatchdogService } from './services/evolution-deaf-watchdog.service.js';
import { WrongNumberGuardService } from './services/wrong-number-guard.service.js';
import { WhatsappSendSafetyService } from './services/whatsapp-send-safety.service.js';
import { MessageDeduplicationService } from './deduplication/message-deduplication.service.js';
import { MessageNormalizer } from './normalization/message.normalizer.js';
import { EvolutionApiClient } from './providers/evolution-api.client.js';
import { EvolutionProvider } from './providers/evolution.provider.js';
import { EvolutionWebhooksProcessor } from './queues/evolution-webhooks.processor.js';
import { MessageProcessingProcessor } from './queues/message-processing.processor.js';
import { MessageAggregationProcessor } from './queues/message-aggregation.processor.js';
import { MediaIngestProcessor } from './queues/media-ingest.processor.js';
import { OutboundMessagesProcessor } from './queues/outbound-messages.processor.js';
import { SentPhotoLogoService } from './services/sent-photo-logo.service.js';
import { SentPhotoController } from './controllers/sent-photo.controller.js';
import { InstanceHealthProcessor } from './queues/instance-health.processor.js';
import { DoubletickApiClient } from './providers/doubletick-api.client.js';
import { DoubletickProvider } from './providers/doubletick.provider.js';
import { DoubletickWebhooksController } from './controllers/doubletick-webhooks.controller.js';
import { DoubletickMessageNormalizer } from './normalization/doubletick-message.normalizer.js';
import { MetaCloudApiClient } from './providers/meta-cloud-api.client.js';
import { MetaCloudMessageNormalizer } from './normalization/meta-cloud-message.normalizer.js';
import { MetaCloudTemplateSenderService } from './services/meta-cloud-template-sender.service.js';
import { MetaCloudHealthService } from './services/meta-cloud-health.service.js';
import { WhatsappBalanceService } from './services/whatsapp-balance.service.js';
import { MetaCloudWebhooksController } from './controllers/meta-cloud-webhooks.controller.js';
import { MessageDeliveryStatusService } from './services/message-delivery-status.service.js';
import { WhatsappContactNameService } from './services/whatsapp-contact-name.service.js';
import { OutboundTemplateInboxMirrorService } from './services/outbound-template-inbox-mirror.service.js';
import { WhatsappGroupsService } from './services/whatsapp-groups.service.js';
import { WhatsappGroupsController } from './controllers/whatsapp-groups.controller.js';
import { WhatsappTemplatesService } from './services/whatsapp-templates.service.js';
import { MetaCloudTemplateAutoSyncService } from './services/meta-cloud-template-auto-sync.service.js';
import { WhatsappTemplateSendService } from './services/whatsapp-template-send.service.js';
import { WhatsappTemplatesController } from './controllers/whatsapp-templates.controller.js';
import { DatabaseModule } from '../../core/database/database.module.js';
import { QueueModule } from '../../core/queue/queue.module.js';
import { RedisModule } from '../../core/redis/redis.module.js';
import { HttpModule } from '@nestjs/axios';

import { InstagramModule } from '../instagram/instagram.module.js';
import { MessengerModule } from '../messenger/messenger.module.js';
import { EmailModule } from '../email/email.module.js';
import { MetaAdsModule } from '../meta-ads/meta-ads.module.js';
import { MarketingGrowthModule } from '../social/growth/marketing-growth.module.js';
import { InboxModule } from '../inbox/inbox.module.js';
import { RealtimeModule } from '../../infrastructure/realtime/realtime.module.js';
import { TasksModule } from '../tasks/tasks.module.js';
import { CustomersModule } from '../customers/customers.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { LeadsModule } from '../leads/leads.module.js';
import { AiModule } from '../ai/ai.module.js';
import { BlockBotModule } from '../block-bot/block-bot.module.js';

const baseProviders: any[] = [
  WhatsappInstancesService,
  StatusRepliesService,
  ConversationResolver,
  MessageDeduplicationService,
  MessageNormalizer,
  MediaIngestService,
  MediaIngestRecoveryService,
  EvolutionLidMapService,
  EvolutionInboundCatchupService,
  EvolutionStatusReconcileService,
  EvolutionDeafWatchdogService,
  WrongNumberGuardService,
  WhatsappSendSafetyService,
  MessageDeliveryStatusService,
  DoubletickMessageNormalizer,
  EvolutionApiClient,
  StatusOnlyNumbersService,
  EvolutionProvider,
  DoubletickApiClient,
  DoubletickProvider,
  MetaCloudApiClient,
  MetaCloudMessageNormalizer,
  MetaCloudTemplateSenderService,
  MetaCloudHealthService,
  WhatsappBalanceService,
  WhatsappContactNameService,
  OutboundTemplateInboxMirrorService,
  WhatsappGroupsService,
  WhatsappTemplatesService,
  WhatsappTemplateSendService,
  SentPhotoLogoService,
  MetaCloudTemplateAutoSyncService,
];

const workersDisabled = process.env.DISABLE_BACKGROUND_WORKERS === 'true';
// Dev-only (§10aw): with workers disabled, SANDBOX_MESSAGE_WORKERS=true still runs just the inbound
// message pipeline so the AI Sandbox can reply — follow-ups, memory extraction, rule auto-heal,
// media ingest and health checks stay off. No effect when workers are enabled (production).
const runMessagePipeline =
  !workersDisabled || process.env.SANDBOX_MESSAGE_WORKERS === 'true';

if (runMessagePipeline) {
  baseProviders.push(
    EvolutionWebhooksProcessor,
    MessageProcessingProcessor,
    MessageAggregationProcessor,
    OutboundMessagesProcessor,
  );
}
if (!workersDisabled) {
  baseProviders.push(MediaIngestProcessor, InstanceHealthProcessor);
}

@Module({
  imports: [
    DatabaseModule,
    PlanLimitsModule,
    QueueModule,
    RedisModule,
    HttpModule,
    RealtimeModule,
    InstagramModule,
    MessengerModule,
    EmailModule,
    MetaAdsModule,
    MarketingGrowthModule,
    forwardRef(() => InboxModule),
    TasksModule,
    CustomersModule,
    NotificationsModule,
    forwardRef(() => LeadsModule),
    forwardRef(() => AiModule),
    BlockBotModule,
  ],
  controllers: [
    EvolutionWebhooksController,
    WhatsappInstancesController,
    DoubletickWebhooksController,
    MetaCloudWebhooksController,
    WhatsappGroupsController,
    WhatsappTemplatesController,
    SentPhotoController,
  ],
  providers: baseProviders,
  exports: [
    WhatsappInstancesService,
    StatusOnlyNumbersService,
    EvolutionProvider,
    EvolutionApiClient,
    DoubletickProvider,
    MetaCloudApiClient,
    MetaCloudTemplateSenderService,
    MetaCloudHealthService,
    WhatsappBalanceService,
    WhatsappSendSafetyService,
    MessageDeliveryStatusService,
    OutboundTemplateInboxMirrorService,
    WhatsappGroupsService,
    EvolutionApiClient,
    WhatsappTemplatesService,
    WhatsappTemplateSendService,
  ],
})
export class EvolutionModule {}
