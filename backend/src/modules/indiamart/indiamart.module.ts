import { Module, forwardRef } from '@nestjs/common';
import { LeadsModule } from '../leads/leads.module.js';
import { BullModule } from '@nestjs/bullmq';
import { DatabaseModule } from '../../core/database/database.module.js';
import { QueueModule } from '../../core/queue/queue.module.js';
import { InboxModule } from '../inbox/inbox.module.js';
import { RealtimeModule } from '../../infrastructure/realtime/realtime.module.js';
import { EventsModule } from '../../core/events/events.module.js';
import { IndiamartPullClient } from './indiamart-pull.client.js';
import { IndiamartPayloadMapper } from './indiamart-payload.mapper.js';
import { IndiamartIngestService } from './indiamart-ingest.service.js';
import { IndiamartWelcomeService } from './indiamart-welcome.service.js';
import { IndiamartConnectionsService } from './indiamart-connections.service.js';
import { IndiamartConnectionsController } from './indiamart-connections.controller.js';
import { IndiamartWebhooksController } from './indiamart-webhooks.controller.js';
import { IndiamartPullProcessor } from './indiamart-pull.processor.js';
import { BuyLeadCoachProcessor } from './buylead-coach.processor.js';
import { BuyLeadService } from './buylead.service.js';
import { BuyLeadController } from './buylead.controller.js';

const providers: any[] = [
  IndiamartPullClient,
  IndiamartPayloadMapper,
  IndiamartIngestService,
  IndiamartWelcomeService,
  IndiamartConnectionsService,
  BuyLeadService,
];

if (process.env.DISABLE_BACKGROUND_WORKERS !== 'true') {
  providers.push(IndiamartPullProcessor, BuyLeadCoachProcessor);
}

@Module({
  imports: [
    DatabaseModule,
    QueueModule,
    InboxModule,
    forwardRef(() => LeadsModule),
    RealtimeModule,
    EventsModule,
    BullModule.registerQueue(
      { name: 'indiamart-pull' },
      { name: 'outbound-messages' },
      { name: 'buylead-coach' },
    ),
  ],
  controllers: [IndiamartConnectionsController, IndiamartWebhooksController, BuyLeadController],
  providers,
  exports: [IndiamartConnectionsService, IndiamartIngestService, BuyLeadService],
})
export class IndiamartModule {}
