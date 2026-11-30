import { Module, forwardRef } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { DatabaseModule } from '../../core/database/database.module.js';
import { QueueModule } from '../../core/queue/queue.module.js';
import { EvolutionModule } from '../evolution/evolution.module.js';
import { SocialModule } from '../social/social.module.js';
import { VideosModule } from '../videos/videos.module.js';
import { WhatsappStatusController } from './whatsapp-status.controller.js';
import { WhatsappStatusService } from './whatsapp-status.service.js';
import { WhatsappStatusProcessor } from './whatsapp-status.processor.js';

const providers: any[] = [WhatsappStatusService];
// The scanner posts real statuses; local runs with DISABLE_BACKGROUND_WORKERS never post.
if (process.env.DISABLE_BACKGROUND_WORKERS !== 'true') {
  providers.push(WhatsappStatusProcessor);
}

/** WhatsApp Status planner: daily statuses per Evolution number + replies to them. */
@Module({
  imports: [
    DatabaseModule,
    QueueModule,
    forwardRef(() => EvolutionModule),
    forwardRef(() => SocialModule),
    forwardRef(() => VideosModule),
    BullModule.registerQueue({ name: 'whatsapp-status' }),
  ],
  controllers: [WhatsappStatusController],
  providers,
  exports: [WhatsappStatusService],
})
export class WhatsappStatusModule {}
