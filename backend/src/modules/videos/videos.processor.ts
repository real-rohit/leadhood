import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Job, Queue } from 'bullmq';
import { VideosService } from './videos.service.js';
import { VideoCaptionsService } from './video-captions.service.js';

/**
 * Renders template videos and the caption copies of HeyGen videos (same queue, so never two at once). CPU-heavy (Chromium + ffmpeg), so one at a time per worker by
 * default; scale out with more workers or VIDEO_RENDER_CONCURRENCY.
 */
@Injectable()
@Processor('video-render', {
  concurrency: Math.max(1, Number(process.env.VIDEO_RENDER_CONCURRENCY) || 1),
  lockDuration: 10 * 60 * 1000,
})
export class VideosProcessor extends WorkerHost implements OnModuleInit {
  private readonly logger = new Logger(VideosProcessor.name);

  constructor(
    private readonly videos: VideosService,
    private readonly captions: VideoCaptionsService,
    @InjectQueue('video-render') private readonly queue: Queue,
  ) {
    super();
  }

  async onModuleInit() {
    try {
      await this.queue.add(
        'recover-stale',
        {},
        {
          repeat: { pattern: '*/10 * * * *' },
          jobId: 'video-recover-stale',
          removeOnComplete: true,
          removeOnFail: true,
        },
      );
    } catch (err) {
      this.logger.error(
        `Failed to register video recovery job: ${(err as Error).message}`,
      );
    }
  }

  async process(job: Job) {
    if (job.name === 'render') {
      await this.videos.process((job.data as { videoId: string }).videoId);
      return null;
    }
    if (job.name === 'captions') {
      await this.captions.process((job.data as { videoId: string }).videoId);
      return null;
    }
    if (job.name === 'recover-stale')
      return { failed: await this.videos.failStaleRenders() };
    this.logger.warn(`Unknown video-render job: ${job.name}`);
    return null;
  }
}
