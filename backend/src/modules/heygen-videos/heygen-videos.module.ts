import { Module, forwardRef } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { DatabaseModule } from '../../core/database/database.module.js';
import { QueueModule } from '../../core/queue/queue.module.js';
import { ConnectedAppsModule } from '../connected-apps/connected-apps.module.js';
import { AiModule } from '../ai/ai.module.js';
import { SocialModule } from '../social/social.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { VideosModule } from '../videos/videos.module.js';
import { VideoCaptionsController } from './video-captions.controller.js';
import { HeygenVideosController } from './heygen-videos.controller.js';
import { HeygenVideosService } from './heygen-videos.service.js';
import { HeygenVideosProcessor } from './heygen-videos.processor.js';
import { HeygenPlanController } from './heygen-plan.controller.js';
import { HeygenPlanService } from './heygen-plan.service.js';
import { HeygenPlanProcessor } from './heygen-plan.processor.js';

const providers: any[] = [HeygenVideosService, HeygenPlanService];
// The plan scanner writes AI scripts and may make paid videos; local runs never start it.
if (process.env.DISABLE_BACKGROUND_WORKERS !== 'true') providers.push(HeygenVideosProcessor, HeygenPlanProcessor);

/** HeyGen avatar videos over the org's HeyGen MCP connection (Connected Apps) + the auto plan. */
@Module({
  imports: [
    DatabaseModule,
    QueueModule,
    ConnectedAppsModule,
    NotificationsModule,
    VideosModule,
    forwardRef(() => AiModule),
    forwardRef(() => SocialModule),
    BullModule.registerQueue({ name: 'heygen-videos' }, { name: 'heygen-video-plans' }),
  ],
  // The plan controller first: its fixed paths (heygen-videos/plan/…) never meet the other's.
  controllers: [HeygenPlanController, HeygenVideosController, VideoCaptionsController],
  providers,
  exports: [HeygenVideosService, HeygenPlanService],
})
export class HeygenVideosModule {}
