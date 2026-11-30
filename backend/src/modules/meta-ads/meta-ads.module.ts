import { MetaAudiencesService } from './meta-audiences.service.js';
import { MetaCplAlertsService } from './meta-cpl-alerts.service.js';
import { MetaLeadFormsService } from './meta-lead-forms.service.js';
import { MetaCatalogService } from './meta-catalog.service.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { BullModule } from '@nestjs/bullmq';
import { DatabaseModule } from '../../core/database/database.module.js';
import { QueueModule } from '../../core/queue/queue.module.js';
import { MetaAdsGraphClient } from './meta-ads-graph.client.js';
import { MetaAdsSyncService } from './meta-ads-sync.service.js';
import { MetaAdsConnectionsService } from './meta-ads-connections.service.js';
import { MetaAdsDashboardService } from './meta-ads-dashboard.service.js';
import { MetaAdsController } from './meta-ads.controller.js';
import { MetaAdsSyncProcessor } from './meta-ads-sync.processor.js';
import { MetaCapiService } from './meta-capi.service.js';
import { MetaCapiRealtimeService } from './meta-capi-realtime.service.js';
import { MetaSignalAttributionService } from './meta-signal-attribution.service.js';
import { MetaSignalHealthService } from './meta-signal-health.service.js';
import { MetaAdAiService } from './ad-ai/meta-ad-ai.service.js';
import { MetaAdAiController } from './ad-ai/meta-ad-ai.controller.js';

const providers: any[] = [
  MetaAdsGraphClient,
  MetaCapiService,
  MetaCapiRealtimeService,
  MetaSignalAttributionService,
  MetaSignalHealthService,
  MetaAdsSyncService,
  MetaAdsConnectionsService,
  MetaAdsDashboardService,
  MetaAudiencesService,
  MetaCplAlertsService,
  MetaLeadFormsService,
  MetaCatalogService,
  MetaAdAiService,
];

if (process.env.DISABLE_BACKGROUND_WORKERS !== 'true') {
  providers.push(MetaAdsSyncProcessor);
}

@Module({
  imports: [
    DatabaseModule,
    QueueModule,
    HttpModule,
    NotificationsModule,
    BullModule.registerQueue({ name: 'meta-ads-sync' }, { name: 'outbound-messages' }),
  ],
  controllers: [MetaAdsController, MetaAdAiController],
  providers,
  exports: [
    // MetaLeadgenModule reads form leads through the same Graph client.
    MetaAdsGraphClient,
    MetaAdsSyncService,
    MetaAdsConnectionsService,
    MetaAdsDashboardService,
    MetaCapiService,
    MetaCapiRealtimeService,
    MetaSignalAttributionService,
    MetaSignalHealthService,
    MetaAudiencesService,
    MetaCplAlertsService,
    MetaLeadFormsService,
    MetaCatalogService,
    MetaAdAiService,
  ],
})
export class MetaAdsModule {}
