import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger, type OnModuleInit } from '@nestjs/common';
import { cpus } from 'node:os';
import type { Job, Queue } from 'bullmq';
import { AI_EMPLOYEE_REAPER_QUEUE, AI_EMPLOYEE_RUNS_QUEUE, RUN_CAPS } from '../contracts.js';
import { ReaperService } from './reaper.service.js';
import { RunEngineService } from './run-engine.service.js';

/** max(2, CPUs − 1) runs at once (plan §4). */
export const RUN_CONCURRENCY = Math.max(2, cpus().length - 1);

/**
 * Worker of `ai-employee-runs`. maxStalledCount 0: a run whose worker died is never re-run by
 * BullMQ (that could send twice); the reaper resumes it from its checkpoint instead.
 */
@Processor(AI_EMPLOYEE_RUNS_QUEUE, { concurrency: RUN_CONCURRENCY, maxStalledCount: 0 })
export class RunEngineProcessor extends WorkerHost {
  private readonly logger = new Logger(RunEngineProcessor.name);

  constructor(private readonly engine: RunEngineService) {
    super();
  }

  async process(job: Job<{ runId: string }>): Promise<string> {
    try {
      return await this.engine.execute(job.data.runId);
    } catch (err) {
      // Never rethrow: attempts is 1 and the reaper owns retries.
      this.logger.warn(`run job ${job.id} failed: ${String((err as Error)?.message || err)}`);
      return 'error';
    }
  }
}

/** Worker of `ai-employee-reaper`: one repeatable job every 60 s (one worker at a time). */
@Processor(AI_EMPLOYEE_REAPER_QUEUE, { concurrency: 1 })
export class ReaperProcessor extends WorkerHost implements OnModuleInit {
  private readonly logger = new Logger(ReaperProcessor.name);

  constructor(
    private readonly reaper: ReaperService,
    @InjectQueue(AI_EMPLOYEE_REAPER_QUEUE) private readonly queue: Queue,
  ) {
    super();
  }

  async onModuleInit(): Promise<void> {
    await this.queue
      .add('tick', {}, { jobId: 'reaper-tick', repeat: { every: RUN_CAPS.reaperEverySec * 1000 }, removeOnComplete: true, removeOnFail: 50 })
      .catch((err) => this.logger.warn(`reaper schedule failed: ${String(err)}`));
  }

  async process(): Promise<Record<string, number>> {
    return this.reaper.tick();
  }
}
