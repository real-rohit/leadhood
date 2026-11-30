import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import {
  DescribeInstancesCommand,
  EC2Client,
  StartInstancesCommand,
  StopInstancesCommand,
} from '@aws-sdk/client-ec2';
import { fromInstanceMetadata } from '@aws-sdk/credential-providers';
import { videoWorkerMode } from '../../common/video-worker.js';

const env = (name: string) => process.env[name]?.trim() || undefined;

/**
 * Starts and stops the separate video worker machine (common/video-worker.ts).
 *
 * - Main server (VIDEO_WORKER_MODE=remote): every 30 s, when a video job is waiting or running
 *   and the worker machine is stopped, start it.
 * - Worker (VIDEO_WORKER_MODE=only): every minute, when no video job is waiting, running or due
 *   soon for VIDEO_WORKER_IDLE_MINUTES (default 15), stop its own machine.
 *
 * Needs VIDEO_WORKER_INSTANCE_ID. AWS access comes from the machine's own role (instance
 * metadata), never from the storage keys in the environment.
 */
@Injectable()
export class VideoWorkerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(VideoWorkerService.name);
  private timer?: NodeJS.Timeout;
  private ec2?: EC2Client;
  private lastStartAt = 0;
  private idleSince = Date.now();
  private readonly bootedAt = Date.now();
  private readonly queues: Queue[];

  constructor(
    @InjectQueue('video-studio') studio: Queue,
    @InjectQueue('video-studio-render') studioRender: Queue,
    @InjectQueue('video-render') videoRender: Queue,
  ) {
    this.queues = [studio, studioRender, videoRender];
  }

  onModuleInit() {
    const mode = videoWorkerMode();
    const id = env('VIDEO_WORKER_INSTANCE_ID');
    if (mode === 'local' || process.env.NODE_ENV === 'test') return;
    if (!id) {
      this.logger.warn(
        `VIDEO_WORKER_MODE=${mode} but VIDEO_WORKER_INSTANCE_ID is not set; the worker machine is not managed`,
      );
      return;
    }
    this.ec2 = new EC2Client({
      region: env('VIDEO_WORKER_REGION') || 'ap-south-1',
      credentials: fromInstanceMetadata({ timeout: 2000, maxRetries: 2 }),
    });
    const tick =
      mode === 'remote'
        ? () => this.wakeIfNeeded(id)
        : () => this.stopIfIdle(id);
    this.timer = setInterval(
      () => {
        tick().catch((e: Error) =>
          this.logger.warn(`Video worker check failed: ${e.message}`),
        );
      },
      mode === 'remote' ? 30_000 : 60_000,
    );
    this.logger.log(`Video worker control on (${mode}, ${id})`);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /**
   * Repeating upkeep jobs (`recover-stale` every few minutes) are not work: they run whenever
   * the worker is up, so they must neither wake it nor keep it awake.
   */
  private static isUpkeep(j: {
    repeatJobKey?: string;
    opts?: { repeat?: unknown };
  }) {
    return !!j.repeatJobKey || !!j.opts?.repeat;
  }

  /** Real jobs that need the worker now: waiting, prioritized or running. */
  private async pending(): Promise<number> {
    let n = 0;
    for (const q of this.queues) {
      const jobs = await q.getJobs(
        ['waiting', 'prioritized', 'active'],
        0,
        200,
      );
      n += jobs.filter((j) => j && !VideoWorkerService.isUpkeep(j)).length;
    }
    return n;
  }

  /** A real delayed job (a poll, a retry) that comes due within `ms` keeps the worker up. */
  private async dueSoon(ms: number): Promise<boolean> {
    const until = Date.now() + ms;
    for (const q of this.queues) {
      const jobs = await q.getDelayed(0, 200);
      if (
        jobs.some(
          (j) =>
            j &&
            !VideoWorkerService.isUpkeep(j) &&
            j.timestamp + (j.opts.delay ?? 0) <= until,
        )
      )
        return true;
    }
    return false;
  }

  private async state(id: string): Promise<string | undefined> {
    const out = await this.ec2!.send(
      new DescribeInstancesCommand({ InstanceIds: [id] }),
    );
    return out.Reservations?.[0]?.Instances?.[0]?.State?.Name;
  }

  async wakeIfNeeded(id: string) {
    if ((await this.pending()) === 0) return;
    if (Date.now() - this.lastStartAt < 60_000) return;
    const state = await this.state(id);
    if (state !== 'stopped') return;
    this.lastStartAt = Date.now();
    await this.ec2!.send(new StartInstancesCommand({ InstanceIds: [id] }));
    this.logger.log(`Video jobs waiting: started the video worker ${id}`);
  }

  async stopIfIdle(id: string) {
    const idleMs = (Number(env('VIDEO_WORKER_IDLE_MINUTES')) || 15) * 60_000;
    if ((await this.pending()) > 0 || (await this.dueSoon(idleMs))) {
      this.idleSince = Date.now();
      return;
    }
    const now = Date.now();
    if (now - this.idleSince < idleMs || now - this.bootedAt < idleMs) return;
    this.logger.log(`No video jobs for ${idleMs / 60_000} min: stopping ${id}`);
    await this.ec2!.send(new StopInstancesCommand({ InstanceIds: [id] }));
  }
}
