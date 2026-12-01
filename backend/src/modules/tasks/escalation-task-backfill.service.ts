import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { EscalationTaskService } from './escalation-task.service.js';

@Injectable()
export class EscalationTaskBackfillService implements OnApplicationBootstrap {
  private readonly logger = new Logger(EscalationTaskBackfillService.name);

  constructor(private readonly escalationTasks: EscalationTaskService) {}

  onApplicationBootstrap(): void {
    // Creates tasks and writes AI briefs (AI spend): never from a one-off script or a local test server.
    if (
      process.env.DISABLE_ESCALATION_TASK_BACKFILL === 'true' ||
      process.env.DISABLE_BACKGROUND_WORKERS === 'true'
    ) {
      this.logger.log('Escalation task backfill disabled via env');
      return;
    }

    setImmediate(() => {
      void this.runBackfill();
    });
  }

  private async runBackfill(): Promise<void> {
    try {
      const assignResult =
        await this.escalationTasks.backfillUnassignedPausedEscalations();
      if (assignResult.assigned > 0) {
        this.logger.log(
          `Startup backfill assigned ${assignResult.assigned} paused unassigned escalation(s) via round-robin`,
        );
      }

      const openTaskResult =
        await this.escalationTasks.backfillUnassignedOpenTasks();
      if (
        openTaskResult.syncedFromOwner > 0 ||
        openTaskResult.assignedRoundRobin > 0
      ) {
        this.logger.log(
          `Startup backfill open tasks: ${openTaskResult.syncedFromOwner} synced from owner, ${openTaskResult.assignedRoundRobin} round-robin`,
        );
      }

      const result = await this.escalationTasks.backfillMissingOpenTasks();
      if (result.created > 0) {
        this.logger.log(
          `Startup backfill created ${result.created} escalation task(s)`,
        );
      }

      const waitingResult =
        await this.escalationTasks.backfillCustomerWaitingWhilePaused();
      if (waitingResult.created > 0) {
        this.logger.log(
          `Startup backfill created ${waitingResult.created} task(s) for paused customers waiting on a reply`,
        );
      }

      const briefResult =
        await this.escalationTasks.backfillMissingAgentBriefs();
      if (briefResult.filled > 0) {
        this.logger.log(
          `Startup backfill generated AI briefs for ${briefResult.filled} open task(s)`,
        );
      }
    } catch (err) {
      this.logger.error(`Escalation task startup backfill failed: ${err}`);
    }
  }
}
