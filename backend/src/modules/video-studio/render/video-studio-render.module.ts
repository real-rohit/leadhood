import { runsVideoWorkers } from '../../../common/video-worker.js';
import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { QueueModule } from '../../../core/queue/queue.module.js';
import { VideoStudioRenderProcessor } from './video-studio-render.processor.js';
import {
  VIDEO_STUDIO_RENDER_QUEUE,
  VideoStudioRenderQueue,
} from './video-studio-render.queue.js';
import { VideoStudioRenderService } from './video-studio-render.service.js';

const providers: any[] = [VideoStudioRenderService, VideoStudioRenderQueue];
// Same switch as the other workers: local test servers don't pick up queued renders.
// Off on the main server when a separate video worker runs them (common/video-worker.ts).
if (runsVideoWorkers()) providers.push(VideoStudioRenderProcessor);

/**
 * Video Studio render engine. Import it from the Video Studio module; StorageModule is global.
 * Exports VideoStudioRenderQueue (enqueue / status) and VideoStudioRenderService (direct render).
 */
@Module({
  imports: [
    QueueModule,
    BullModule.registerQueue({ name: VIDEO_STUDIO_RENDER_QUEUE }),
  ],
  providers,
  exports: [VideoStudioRenderService, VideoStudioRenderQueue],
})
export class VideoStudioRenderModule {}
