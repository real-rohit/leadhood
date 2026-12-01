import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, Logger, Optional, forwardRef } from '@nestjs/common';
import type { Job } from 'bullmq';
import { RULE_REPLAY_QUEUE, RuleReplayService } from '../services/rule-replay.service.js';
import { SEGMENT_REPLAY_JOB, SegmentReplayService } from '../../nurture/services/segment-replay.service.js';

/**
 * Runs rule replay tests (self-improving rules, Phase B). One at a time: each run spends real AI
 * budget and the run's cost is summed from ai_usage_logs over its own time window.
 * Registered only when background workers are on (ai.module.ts).
 */
@Processor(RULE_REPLAY_QUEUE, { concurrency: 1 })
export class RuleReplayProcessor extends WorkerHost {
  private readonly logger = new Logger(RuleReplayProcessor.name);

  constructor(
    private readonly replays: RuleReplayService,
    @Optional()
    @Inject(forwardRef(() => SegmentReplayService))
    private readonly segmentReplays?: SegmentReplayService,
  ) {
    super();
  }

  async process(job: Job<{ replayId: string; sinceDays?: number }>): Promise<void> {
    const replayId = job.data?.replayId;
    if (!replayId) return;
    // Classification replays (customer type accuracy) share this queue under their own job name.
    if (job.name === SEGMENT_REPLAY_JOB) {
      if (!this.segmentReplays) {
        this.logger.warn(`Segment replay ${replayId} skipped: service not available`);
        return;
      }
      this.logger.log(`Segment replay ${replayId} started`);
      await this.segmentReplays.run(replayId);
      return;
    }
    this.logger.log(`Rule replay ${replayId} started`);
    // Abandoned runs (worker restarted mid-run) are closed here, on the write path, not when listed.
    await this.replays.failStaleRuns().catch(() => 0);
    await this.replays.run(replayId, { sinceDays: job.data?.sinceDays });
  }
}
