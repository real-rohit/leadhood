import { Module, forwardRef } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { DatabaseModule } from '../../core/database/database.module.js';
import { QueueModule } from '../../core/queue/queue.module.js';
import { RealtimeModule } from '../../infrastructure/realtime/realtime.module.js';
import { EvolutionModule } from '../evolution/evolution.module.js';
import { InboxModule } from '../inbox/inbox.module.js';
import { LeadsModule } from '../leads/leads.module.js';
import { MetaAdsModule } from '../meta-ads/meta-ads.module.js';
import { MetaLeadgenController } from './meta-leadgen.controller.js';
import { MetaLeadgenListener } from './meta-leadgen.listener.js';
import { META_LEADGEN_QUEUE, MetaLeadgenProcessor } from './meta-leadgen.processor.js';
import { MetaLeadgenSettingsService } from './meta-leadgen-settings.service.js';
import { MetaLeadgenService } from './meta-leadgen.service.js';

const providers: any[] = [MetaLeadgenSettingsService, MetaLeadgenService, MetaLeadgenListener];

if (process.env.DISABLE_BACKGROUND_WORKERS !== 'true') {
  providers.push(MetaLeadgenProcessor);
}

/**
 * Meta 360 WS2: Meta lead-form leads in real time. The `leadgen` Page webhook and the hourly
 * poll raise an event; this module queues it, creates or merges the CRM lead, runs the routing
 * rules and sends the "Lead form auto-reply".
 */
@Module({
  imports: [
    DatabaseModule,
    QueueModule,
    RealtimeModule,
    MetaAdsModule,
    forwardRef(() => EvolutionModule),
    forwardRef(() => InboxModule),
    forwardRef(() => LeadsModule),
    BullModule.registerQueue({ name: META_LEADGEN_QUEUE }, { name: 'outbound-messages' }),
  ],
  controllers: [MetaLeadgenController],
  providers,
  exports: [MetaLeadgenSettingsService, MetaLeadgenService],
})
export class MetaLeadgenModule {}
