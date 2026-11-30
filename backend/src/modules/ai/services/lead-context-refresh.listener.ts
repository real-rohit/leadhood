import { Injectable, Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { OnEvent } from '@nestjs/event-emitter';
import { Queue } from 'bullmq';
import {
  LEAD_CONTEXT_CHANGED,
  type LeadContextChangedEvent,
} from '../constants/lead-context-events.js';
import {
  MEMORY_EXTRACT_DEBOUNCE_MS,
  requeueMemoryExtraction,
} from '../utils/memory-extraction-job.util.js';

/** Summary refresh delay after a note / call — short, but lets a burst of notes batch into one run. */
export const LEAD_CONTEXT_REFRESH_DELAY_MS = 60_000;

/**
 * Re-queues the lead's memory extraction (rolling summary) when a note or call is added (§10ba).
 * Same job id as the per-message debounce in conversation.resolver.ts, so the two never double-run.
 * The event's reason rides along in the job data: the memory worker re-runs the customer type
 * classifier with it (facts / staff_edit / labels force the run, everything else obeys the
 * message-count gate), and requeueMemoryExtraction keeps a pending forcing reason when a weaker
 * event replaces the debounced job.
 */
@Injectable()
export class LeadContextRefreshListener {
  private readonly logger = new Logger(LeadContextRefreshListener.name);

  constructor(
    @InjectQueue('memory-extraction') private readonly memoryQueue: Queue,
  ) {}

  @OnEvent(LEAD_CONTEXT_CHANGED, { async: true })
  async handle(event: LeadContextChangedEvent): Promise<void> {
    if (!event?.conversationId || !event.organizationId) return;
    try {
      if (event.reason === 'voice_transcript') {
        // A transcript is chat, not team context: the pending chat run (5 min debounce) picks up
        // the bumped updated_at on its own. Only when nothing is pending does it queue a chat run —
        // never the 1-minute note/call debounce, which would run the summariser mid-burst.
        if (await this.memoryQueue.getJob(event.conversationId)) return;
        await requeueMemoryExtraction(
          this.memoryQueue,
          { conversationId: event.conversationId, organizationId: event.organizationId },
          { debounceMs: MEMORY_EXTRACT_DEBOUNCE_MS, countMessage: false, trigger: 'message' },
        );
        return;
      }
      await requeueMemoryExtraction(
        this.memoryQueue,
        { conversationId: event.conversationId, organizationId: event.organizationId },
        {
          debounceMs: LEAD_CONTEXT_REFRESH_DELAY_MS,
          countMessage: false,
          trigger: 'context',
          reason: event.reason,
        },
      );
    } catch (err: any) {
      this.logger.warn(
        `Summary refresh after ${event.reason} failed to queue: ${err?.message || err}`,
      );
    }
  }
}
