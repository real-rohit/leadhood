import { Processor, WorkerHost } from '@nestjs/bullmq';
import {
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import type { Job } from 'bullmq';
import { AI_EMPLOYEE_DISPATCH_QUEUE, DISPATCH_LIMITS } from '../contracts.js';
import { DISPATCH_NUDGE_JOB } from './domain-events.service.js';
import {
  DISPATCH_TRIGGER_JOB,
  EventDispatcherService,
} from './event-dispatcher.service.js';

const SWEEP_MS = 5 * 60_000;
const PURGE_MS = 6 * 3600_000;

/**
 * Worker of `ai-employee-dispatch`: a nudge after each new event and one timer job per debounced
 * trigger, with a 5 s poll as the fallback (plan §4). Every step is idempotent, so a lost or doubled
 * job only costs a query. Off under DISABLE_BACKGROUND_WORKERS (ai-employees-v2.module.ts).
 */
@Processor(AI_EMPLOYEE_DISPATCH_QUEUE, { concurrency: 2 })
export class EventDispatchProcessor
  extends WorkerHost
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(EventDispatchProcessor.name);
  private timers: NodeJS.Timeout[] = [];
  private ticking = false;

  constructor(private readonly dispatcher: EventDispatcherService) {
    super();
  }

  onModuleInit(): void {
    const every = (ms: number, fn: () => Promise<unknown>) => {
      const t = setInterval(
        () =>
          void fn().catch((err) =>
            this.logger.warn(String((err as Error)?.message || err)),
          ),
        ms,
      );
      t.unref();
      this.timers.push(t);
    };
    every(DISPATCH_LIMITS.pollMs, () => this.tick());
    every(SWEEP_MS, () => this.dispatcher.sweepOverdueTasks());
    every(PURGE_MS, () => this.dispatcher.purge());
  }

  onModuleDestroy(): void {
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
  }

  /** One poll at a time per process (other replicas skip locked rows). */
  private async tick(): Promise<unknown> {
    if (this.ticking) return null;
    this.ticking = true;
    try {
      return await this.dispatcher.tick();
    } finally {
      this.ticking = false;
    }
  }

  async process(job: Job<{ triggerId?: string }>): Promise<unknown> {
    try {
      if (job.name === DISPATCH_TRIGGER_JOB && job.data?.triggerId)
        return await this.dispatcher.fireTrigger(job.data.triggerId);
      if (job.name === DISPATCH_NUDGE_JOB) return await this.tick();
      return null;
    } catch (err) {
      this.logger.warn(
        `dispatch job ${job.id} failed: ${String((err as Error)?.message || err)}`,
      );
      return 'error';
    }
  }
}
