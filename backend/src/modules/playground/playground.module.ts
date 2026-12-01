import { Module, forwardRef } from '@nestjs/common';
import { PlaygroundController } from './playground.controller.js';
import { PlaygroundCleanupService } from './playground-cleanup.service.js';
import { PlaygroundTemplateSimService } from './playground-template-sim.service.js';
import { DatabaseModule } from '../../core/database/database.module.js';
import { BullModule } from '@nestjs/bullmq';
import { InboxModule } from '../inbox/inbox.module.js';
import { AiModule } from '../ai/ai.module.js';
import { EvolutionModule } from '../evolution/evolution.module.js';

@Module({
  imports: [
    DatabaseModule,
    InboxModule,
    forwardRef(() => EvolutionModule),
    BullModule.registerQueue({
      name: 'evolution-webhooks',
    }),
    AiModule,
  ],
  controllers: [PlaygroundController],
  providers: [PlaygroundCleanupService, PlaygroundTemplateSimService],
  exports: [PlaygroundCleanupService],
})
export class PlaygroundModule {}
