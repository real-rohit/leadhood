import { runsVideoWorkers } from '../../common/video-worker.js';
import { VideoMusicService } from './video-music.service.js';
import { VideoDesignService } from './video-design.service.js';
import { Module, forwardRef } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { DatabaseModule } from '../../core/database/database.module.js';
import { QueueModule } from '../../core/queue/queue.module.js';
import { VideosController } from './videos.controller.js';
import { VideosService } from './videos.service.js';
import { VideoRendererService } from './video-renderer.service.js';
import { HyperframesRendererService } from './hyperframes-renderer.service.js';
import { VideosProcessor } from './videos.processor.js';
import { VideoCaptionsService } from './video-captions.service.js';
import { AiModule } from '../ai/ai.module.js';

const providers: any[] = [
  VideosService,
  VideoDesignService,
  VideoRendererService,
  HyperframesRendererService,
  VideoCaptionsService,
  VideoMusicService,
];
// Off on the main server when a separate video worker runs them (common/video-worker.ts).
if (runsVideoWorkers()) providers.push(VideosProcessor);

@Module({
  imports: [
    DatabaseModule,
    QueueModule,
    forwardRef(() => AiModule),
    BullModule.registerQueue({ name: 'video-render' }),
  ],
  controllers: [VideosController],
  providers,
  exports: [
    VideosService,
    VideoCaptionsService,
    VideoMusicService,
    // One renderer instance per box, shared with the Video Studio (showcase clips).
    VideoRendererService,
    HyperframesRendererService,
  ],
})
export class VideosModule {}
