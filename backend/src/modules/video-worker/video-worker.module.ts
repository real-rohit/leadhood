import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { VIDEO_WORKER_QUEUES } from '../../common/video-worker.js';
import { VideoWorkerService } from './video-worker.service.js';

/** Starts / stops the separate video worker machine (see common/video-worker.ts). */
@Module({
  imports: VIDEO_WORKER_QUEUES.map((name) =>
    BullModule.registerQueue({ name }),
  ),
  providers: [VideoWorkerService],
})
export class VideoWorkerModule {}
