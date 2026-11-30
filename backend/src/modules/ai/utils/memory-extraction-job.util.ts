import type { Queue } from 'bullmq';
import { strongestRefreshReason } from '../constants/lead-context-events.js';

/**
 * The lead's rolling summary (leads.ai_memory) is refreshed by the memory-extraction queue. Three
 * producers re-queue the same job (jobId = conversationId): every chat message, a note / call /
 * task remark (lead-context-refresh.listener.ts) and an automated follow-up send. Before 2 Nov 2026
 * the first two enqueued a job name the worker never ran, so the summary only moved after a
 * follow-up send. This util is the one place that knows the job name and the debounce rules:
 *  - each add pushes the run back by `debounceMs` (5 min for chat, 1 min for a note / call),
 *  - but never past MEMORY_EXTRACT_MAX_WAIT_MS after the first unsummarised add,
 *  - and a busy chat runs at once after MEMORY_EXTRACT_FORCE_AFTER_MESSAGES queued customer messages.
 */
export const MEMORY_EXTRACT_JOB = 'extract-memory';
/** Chat debounce: a burst of messages becomes one run. */
export const MEMORY_EXTRACT_DEBOUNCE_MS = 300_000;
/** A busy chat is summarised within this long of its first unsummarised message. */
export const MEMORY_EXTRACT_MAX_WAIT_MS = 15 * 60_000;
/** …or after this many queued customer messages, whichever comes first. */
export const MEMORY_EXTRACT_FORCE_AFTER_MESSAGES = 12;
/** A failed run is retried once (transient provider errors); never looped on every message. */
export const MEMORY_EXTRACT_ATTEMPTS = 2;

export type MemoryExtractTrigger = 'message' | 'context' | 'followup';

export interface MemoryExtractJobData {
  conversationId: string;
  organizationId: string;
  trigger: MemoryExtractTrigger;
  /** ms epoch of the first add since the last run. */
  firstQueuedAt: number;
  /** Customer messages that re-queued this job since the last run. */
  queuedMessages: number;
  /**
   * Why the summary was queued (LeadContextChangedEvent.reason); unset = a new message. The worker
   * re-runs the customer type classifier with it: facts / staff_edit / labels force the run, every
   * other reason obeys the message-count gate.
   */
  reason?: string;
}

/** Pure: where the re-added job lands. */
export function nextMemoryExtractJob(
  prev:
    | Partial<Pick<MemoryExtractJobData, 'firstQueuedAt' | 'queuedMessages' | 'trigger'>>
    | null
    | undefined,
  now: number,
  opts: { debounceMs: number; countMessage: boolean; trigger: MemoryExtractTrigger },
): { firstQueuedAt: number; queuedMessages: number; delay: number; trigger: MemoryExtractTrigger } {
  const firstQueuedAt = Number(prev?.firstQueuedAt) || now;
  const queuedMessages = (Number(prev?.queuedMessages) || 0) + (opts.countMessage ? 1 : 0);
  const untilMaxWait = Math.max(0, firstQueuedAt + MEMORY_EXTRACT_MAX_WAIT_MS - now);
  const delay =
    queuedMessages >= MEMORY_EXTRACT_FORCE_AFTER_MESSAGES
      ? 0
      : Math.min(opts.debounceMs, untilMaxWait);
  // 'followup' always runs (the org kill switch ignores it) — never downgrade it.
  const trigger = prev?.trigger === 'followup' ? 'followup' : opts.trigger;
  return { firstQueuedAt, queuedMessages, delay, trigger };
}

/** The follow-on job queued while the conversation's run is active (BullMQ ignores an add under an active id). */
/** BullMQ custom job ids cannot contain `:`. */
export const followOnJobId = (conversationId: string) => `${conversationId}-next`;

/**
 * Remove-and-re-add with jobId = conversationId, carrying firstQueuedAt / queuedMessages forward.
 * When that job is active (remove fails) the add lands under `<conversationId>-next` instead — a
 * message that arrives mid-run is outside that run's coverage watermark and must get its own run.
 * The follow-on is folded back into the primary id by the next requeue.
 */
export async function requeueMemoryExtraction(
  queue: Queue,
  ids: { conversationId: string; organizationId: string },
  opts: { debounceMs: number; countMessage: boolean; trigger: MemoryExtractTrigger; reason?: string },
  now = Date.now(),
): Promise<void> {
  const [existing, followOn] = await Promise.all([
    queue.getJob(ids.conversationId),
    queue.getJob(followOnJobId(ids.conversationId)),
  ]);
  let prev = existing?.data as Partial<MemoryExtractJobData> | undefined;
  let primaryActive = false;
  if (existing) {
    try {
      await existing.remove();
    } catch {
      // The active run already carries its own reason; this add starts a fresh one.
      primaryActive = true;
      prev = undefined;
    }
  }
  if (followOn) {
    // Carry the follow-on's counters: it already holds what arrived during the active run.
    const followOnData = (followOn.data || {}) as Partial<MemoryExtractJobData>;
    prev = {
      ...(prev || {}),
      ...followOnData,
      reason: strongestRefreshReason(prev?.reason, followOnData.reason),
    };
    try {
      await followOn.remove();
    } catch {
      /* the follow-on itself is active: it covers what it read; this add is its successor */
    }
  }
  const next = nextMemoryExtractJob(prev, now, opts);
  // A pending facts / labels / staff_edit refresh must keep forcing the classifier run when a
  // weaker event (a message, a note, a call) replaces the debounced job.
  const reason = strongestRefreshReason(prev?.reason, opts.reason);
  await queue.add(
    MEMORY_EXTRACT_JOB,
    {
      ...ids,
      trigger: next.trigger,
      firstQueuedAt: next.firstQueuedAt,
      queuedMessages: next.queuedMessages,
      ...(reason ? { reason } : {}),
    } satisfies MemoryExtractJobData,
    {
      jobId: primaryActive ? followOnJobId(ids.conversationId) : ids.conversationId,
      delay: next.delay,
      // One retry after a minute for a transient provider error — then stop, so a run that fails
      // for a hard reason is not re-run (and re-billed) on every later message.
      attempts: MEMORY_EXTRACT_ATTEMPTS,
      backoff: { type: 'fixed', delay: 60_000 },
      removeOnComplete: true,
      removeOnFail: false,
    },
  );
}
