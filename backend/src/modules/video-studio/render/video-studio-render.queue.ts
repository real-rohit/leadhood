import { InjectQueue } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import type { Job, Queue } from 'bullmq';
import type {
  RenderJobData,
  RenderProgress,
  RenderResult,
} from './video-studio-render.service.js';

export const VIDEO_STUDIO_RENDER_QUEUE = 'video-studio-render';
export const VIDEO_STUDIO_RENDER_JOB = 'render';

/** Events emitted (EventEmitter2) while a queued render runs. */
export const VIDEO_STUDIO_RENDER_EVENTS = {
  progress: 'video-studio.render.progress',
  completed: 'video-studio.render.completed',
  failed: 'video-studio.render.failed',
} as const;

export interface RenderProgressEvent extends RenderProgress {
  renderId: string;
  organizationId: string;
  quality: RenderJobData['quality'];
  jobId: string;
}
export interface RenderCompletedEvent {
  jobId: string;
  organizationId: string;
  result: RenderResult;
}
export interface RenderFailedEvent {
  jobId: string;
  renderId: string;
  organizationId: string;
  quality: RenderJobData['quality'];
  error: string;
}

export interface RenderJobStatus {
  jobId: string;
  state: string;
  progress: RenderProgress | null;
  result: RenderResult | null;
  error: string | null;
}

/** Adds renders to the queue and reads their state. */
@Injectable()
export class VideoStudioRenderQueue {
  constructor(
    @InjectQueue(VIDEO_STUDIO_RENDER_QUEUE) private readonly queue: Queue,
  ) {}

  /** Queue a render; returns the BullMQ job id. One render runs at a time. */
  async enqueue(
    data: RenderJobData,
    opts: { jobId?: string; priority?: number } = {},
  ) {
    const job = await this.queue.add(VIDEO_STUDIO_RENDER_JOB, data, {
      jobId: opts.jobId,
      // Previews jump ahead of long final renders.
      priority: opts.priority ?? (data.quality === 'preview' ? 1 : 5),
      // A failed render is not retried blindly: it is heavy and usually fails the same way.
      attempts: 1,
      removeOnComplete: { age: 24 * 3600, count: 500 },
      removeOnFail: { age: 7 * 24 * 3600 },
    });
    return { jobId: String(job.id) };
  }

  async status(jobId: string): Promise<RenderJobStatus | null> {
    const job = (await this.queue.getJob(jobId)) as
      Job<RenderJobData, RenderResult> | undefined;
    if (!job) return null;
    const progress = job.progress;
    return {
      jobId,
      state: await job.getState(),
      progress:
        progress && typeof progress === 'object' && 'percent' in progress
          ? (progress as unknown as RenderProgress)
          : null,
      result: job.returnvalue ?? null,
      error: job.failedReason || null,
    };
  }

  /** Removes a render that has not started yet. Returns false when it is already running/done. */
  async cancelQueued(jobId: string): Promise<boolean> {
    const job = await this.queue.getJob(jobId);
    if (!job) return false;
    const state = await job.getState();
    if (state !== 'waiting' && state !== 'delayed' && state !== 'prioritized')
      return false;
    await job.remove();
    return true;
  }
}
