import { Logger, type OnModuleInit } from '@nestjs/common';
import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job, Queue } from 'bullmq';
import { HUNT_QUEUE, type HuntJob } from './hunt.constants.js';
import { HuntService } from './hunt.service.js';

/** Monitors are checked this often; a due monitor starts a hunt run. */
const TICK_MS = 5 * 60_000;

/**
 * Hunt runs and the monitor tick (BullMQ). Not registered when DISABLE_BACKGROUND_WORKERS=true;
 * hunts then run in the API process and monitors run only from "Run now".
 */
@Processor(HUNT_QUEUE, { concurrency: 2 })
export class HuntWorker extends WorkerHost implements OnModuleInit {
  private readonly logger = new Logger(HuntWorker.name);

  constructor(
    private readonly hunts: HuntService,
    @InjectQueue(HUNT_QUEUE) private readonly queue: Queue<HuntJob>,
  ) {
    super();
  }

  async onModuleInit() {
    await this.queue.add('tick', { type: 'tick' }, { repeat: { every: TICK_MS }, jobId: 'leadhood-monitor-tick', removeOnComplete: 10, removeOnFail: 10 });
  }

  async process(job: Job<HuntJob>): Promise<void> {
    const data = job.data;
    if (data?.type === 'tick') {
      const n = await this.hunts.tickMonitors();
      if (n) this.logger.log(`Started ${n} monitor run(s)`);
      return;
    }
    if (data?.type === 'run') await this.hunts.run(data);
  }
}
