import { Module, forwardRef } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { DatabaseModule } from '../../core/database/database.module.js';
import { InboxModule } from '../inbox/inbox.module.js';
import { AiModule } from '../ai/ai.module.js';
import { LeadsModule } from '../leads/leads.module.js';
import { FollowupsModule } from '../followups/followups.module.js';
import { EvolutionModule } from '../evolution/evolution.module.js';
import { BroadcastsController } from './broadcasts.controller.js';
import { BroadcastsService, BROADCASTS_QUEUE } from './broadcasts.service.js';
import { BroadcastsWorker } from './workers/broadcasts.worker.js';

const providers: any[] = [BroadcastsService];
if (process.env.DISABLE_BACKGROUND_WORKERS !== 'true') {
  providers.push(BroadcastsWorker);
}

@Module({
  imports: [
    DatabaseModule,
    BullModule.registerQueue({ name: BROADCASTS_QUEUE }),
    forwardRef(() => InboxModule),
    forwardRef(() => AiModule),
    forwardRef(() => LeadsModule),
    forwardRef(() => FollowupsModule),
    forwardRef(() => EvolutionModule),
  ],
  controllers: [BroadcastsController],
  providers,
  exports: [BroadcastsService],
})
export class BroadcastsModule {}
