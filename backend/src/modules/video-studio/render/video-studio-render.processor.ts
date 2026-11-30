import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, Optional } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type { Job } from 'bullmq';
import {
  VIDEO_STUDIO_RENDER_EVENTS,
  VIDEO_STUDIO_RENDER_JOB,
  VIDEO_STUDIO_RENDER_QUEUE,
  type RenderCompletedEvent,
  type RenderFailedEvent,
  type RenderProgressEvent,
} from './video-studio-render.queue.js';
import {
  VideoStudioRenderService,
  type RenderJobData,
  type RenderResult,
} from './video-studio-render.service.js';

/**
 * Runs Video Studio renders one at a time (ffmpeg uses every core; the server is small).
 * Progress goes to job.updateProgress and to EventEmitter2 events.
 */
@Injectable()
@Processor(VIDEO_STUDIO_RENDER_QUEUE, {
  concurrency: 1,
  lockDuration: 10 * 60 * 1000,
})
export class VideoStudioRenderProcessor extends WorkerHost {
  private readonly logger = new Logger(VideoStudioRenderProcessor.name);

  constructor(
    private readonly renderer: VideoStudioRenderService,
    @Optional() private readonly events?: EventEmitter2,
  ) {
    super();
  }

  async process(job: Job<RenderJobData>): Promise<RenderResult | null> {
    if (job.name !== VIDEO_STUDIO_RENDER_JOB) {
      this.logger.warn(`Unknown video-studio-render job: ${job.name}`);
      return null;
    }
    const data = job.data;
    const jobId = String(job.id);
    let lastPercent = -1;
    try {
      const result = await this.renderer.render(data, (p) => {
        if (p.percent === lastPercent) return;
        lastPercent = p.percent;
        void job.updateProgress({ ...p }).catch(() => undefined);
        const event: RenderProgressEvent = {
          ...p,
          jobId,
          renderId: data.renderId,
          organizationId: data.organizationId,
          quality: data.quality,
        };
        this.events?.emit(VIDEO_STUDIO_RENDER_EVENTS.progress, event);
      });
      const done: RenderCompletedEvent = {
        jobId,
        organizationId: data.organizationId,
        result,
      };
      this.events?.emit(VIDEO_STUDIO_RENDER_EVENTS.completed, done);
      return result;
    } catch (err) {
      const failed: RenderFailedEvent = {
        jobId,
        renderId: data.renderId,
        organizationId: data.organizationId,
        quality: data.quality,
        error: (err as Error).message,
      };
      this.events?.emit(VIDEO_STUDIO_RENDER_EVENTS.failed, failed);
      this.logger.error(`Render ${data.renderId} failed: ${failed.error}`);
      throw err;
    }
  }
}
