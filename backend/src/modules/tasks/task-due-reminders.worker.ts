import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { EscalationTaskService } from './escalation-task.service.js';

/**
 * Every minute: push "Task due now" for owner / MCP tasks that just fell due. Every 2 minutes:
 * close lead tasks the agent already worked on leads touched in the last 15 min; every 6 hours a
 * full sweep of all open lead tasks (EscalationTaskService.sweepWorkedTasks). Every 5 minutes:
 * rewrite briefs that went stale; every 30 minutes: urgent → high on tasks whose customer is quiet.
 */
@Injectable()
export class TaskDueRemindersWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TaskDueRemindersWorker.name);
  private timer?: ReturnType<typeof setInterval>;
  private running = false;
  private ticks = 0;

  constructor(private readonly tasks: EscalationTaskService) {}

  onModuleInit() {
    if (process.env.DISABLE_BACKGROUND_WORKERS === 'true') return;
    this.timer = setInterval(() => void this.tick(), 60_000);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  private async tick() {
    if (this.running) return;
    this.running = true;
    try {
      const sent = await this.tasks.sendDueTaskReminders();
      if (sent) this.logger.log(`Sent ${sent} task due reminder(s)`);
      const tick = this.ticks++;
      if (tick % 2 === 0) {
        // Every 2 min: leads touched in the last 15 min (fast). Every 6 h (and at start): all.
        const full = tick % 360 === 0;
        const closed = await this.tasks.sweepWorkedTasks(full ? {} : { recentMinutes: 15 });
        if (closed) this.logger.log(`Closed ${closed} already-worked task(s)${full ? ' (full sweep)' : ''}`);
      }
      if (tick % 5 === 0) {
        const refreshed = await this.tasks.refreshStaleAgentBriefs({ limit: 10 });
        if (refreshed) this.logger.log(`Refreshed ${refreshed} stale task brief(s)`);
      }
      if (tick % 30 === 0) {
        const relaxed = await this.tasks.relaxQuietUrgentTasks();
        if (relaxed) this.logger.log(`Urgent → high on ${relaxed} task(s) with a quiet customer`);
      }
    } catch (err) {
      this.logger.warn(`Task due reminders failed: ${err}`);
    } finally {
      this.running = false;
    }
  }
}
