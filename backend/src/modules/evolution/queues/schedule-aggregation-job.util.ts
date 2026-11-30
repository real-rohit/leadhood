/**
 * One debounced "aggregate" job per conversation, without losing a message that arrives while
 * the AI turn for the previous burst is still running.
 *
 * The job's own id is the debounce key, and BullMQ ignores `add` for an id that still exists. The
 * job stays active for the whole AI turn (emitAsync awaits it) and an active job cannot be removed
 * ("locked by another worker"), so before this a customer message sent mid-turn queued nothing:
 * the turn replied to the first message only and the second one was never answered
 * ("Flooring" → "750 square feet hai" got "Roughly kitne sqft ka area hai?", prod 2026-11-03).
 * A second id takes the follow-up burst while the first one runs; its turn aborts or follows the
 * running one (the AI lock + "last message must be the customer's" gate keep it to one reply).
 * A third fixed id is debounced the same way, so a customer typing on while two turns run still
 * gets one more turn, not one per message.
 */

export type AggregationJobData = {
  organizationId: string;
  conversationId: string;
  providerInstanceId?: string;
  channel?: string;
  /** Follow-up turn after a stale draft went out at the cap: answer customer messages after this. */
  answerCustomerMessagesAfter?: string;
  /** Set on the re-queued job when a turn could not get the AI lock (see lockRetryJob). */
  lockRetryAttempt?: number;
};

type JobLike = {
  getState(): Promise<string>;
  remove(): Promise<void>;
};

export type AggregationQueueLike = {
  getJob(id: string): Promise<JobLike | undefined | null>;
  add(name: string, data: AggregationJobData, opts: Record<string, unknown>): Promise<unknown>;
};

/** States of a job that has not started yet (it will still read every pending message). */
const PENDING_STATES = new Set(['waiting', 'delayed', 'prioritized', 'waiting-children']);

export function aggregationJobIds(conversationId: string): [string, string, string] {
  return [
    `aggregate-${conversationId}`,
    `aggregate-${conversationId}-next`,
    `aggregate-${conversationId}-later`,
  ];
}

export type ScheduleAggregationResult = {
  jobId: string;
  action: 'added' | 'kept';
};

/**
 * Queues the aggregation job for a conversation. Any job that has not started is removed and
 * re-added with a fresh delay (debounce); an active one is left alone and the other id is used.
 * keepPending: leave a not-yet-started job as it is (the caller only needs a turn to happen).
 */
export async function scheduleAggregationJob(
  queue: AggregationQueueLike,
  data: AggregationJobData,
  opts: {
    delayMs: number;
    keepPending?: boolean;
    warn?: (msg: string) => void;
    now?: () => number;
  },
): Promise<ScheduleAggregationResult> {
  const free: string[] = [];
  for (const id of aggregationJobIds(data.conversationId)) {
    const job = await queue.getJob(id).catch(() => undefined);
    if (!job) {
      free.push(id);
      continue;
    }
    const state = await job.getState().catch(() => 'unknown');
    if (state === 'active') continue;
    if (opts.keepPending && PENDING_STATES.has(state)) return { jobId: id, action: 'kept' };
    try {
      await job.remove();
      free.push(id);
    } catch (err) {
      // It started between getState and remove — treat it as running.
      opts.warn?.(`Aggregation job ${id} could not be removed (${String(err)}); using another id`);
    }
  }
  // All three ids are running (rare): a one-off id so the message still gets a turn. That turn
  // waits on the AI lock and skips when a reply already went out.
  const jobId = free[0] ?? `aggregate-${data.conversationId}-${(opts.now ?? Date.now)()}`;
  await queue.add('aggregate', data, {
    jobId,
    delay: opts.delayMs,
    removeOnComplete: true,
    removeOnFail: false,
  });
  return { jobId, action: 'added' };
}

/** Times a turn that could not get the AI lock is queued again before it gives up. */
export const LOCK_RETRY_MAX_ATTEMPTS = 3;
export const LOCK_RETRY_DELAY_MS = 5000;

/**
 * A newer turn aborts the running one and then waits up to 10 s for the AI lock. The abort only
 * stops an LLM call, so a running embedding / tool / DB step can hold the lock longer; before this
 * the newer turn then skipped and, the older one being aborted, the burst got no reply at all.
 * Returns the job to queue again (null for turns that do not come from an aggregation job — a
 * resume, a process continuation or an API retry have their own content — or past the cap).
 */
export function lockRetryJob(event: {
  organizationId: string;
  conversationId: string;
  providerInstanceId?: string;
  channel?: string;
  answerCustomerMessagesAfter?: string;
  lockRetryAttempt?: number;
  apiFailureRetryAttempt?: number;
  isSystemResume?: boolean;
  isClosingContinuation?: boolean;
  isProcessContinuation?: boolean;
  isArbiterRecoveryPass?: boolean;
}): { jobId: string; data: AggregationJobData; delayMs: number } | null {
  if (
    event.apiFailureRetryAttempt ||
    event.isSystemResume ||
    event.isClosingContinuation ||
    event.isProcessContinuation ||
    event.isArbiterRecoveryPass
  ) {
    return null;
  }
  const attempt = (event.lockRetryAttempt ?? 0) + 1;
  if (attempt > LOCK_RETRY_MAX_ATTEMPTS) return null;
  return {
    jobId: `aggregate-${event.conversationId}-lock-${attempt}`,
    delayMs: LOCK_RETRY_DELAY_MS,
    data: {
      organizationId: event.organizationId,
      conversationId: event.conversationId,
      providerInstanceId: event.providerInstanceId,
      channel: event.channel,
      ...(event.answerCustomerMessagesAfter
        ? { answerCustomerMessagesAfter: event.answerCustomerMessagesAfter }
        : {}),
      lockRetryAttempt: attempt,
    },
  };
}
