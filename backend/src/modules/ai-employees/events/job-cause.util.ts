/**
 * Cause across queue hops (plan §4 "Cause across hops"): a job queued during an employee's step
 * carries `{employeeId, runId, stepNo, depth}`, and the processor restores it into the actor channel,
 * so events and rows written by the job keep their cause (and the loop guard still sees them).
 *
 *   await queue.add('x', withJobCause({ leadId }));          // producer, inside a step
 *   process(job) { return runWithJobCause(job.data, () => this.work(job.data)); }  // processor
 *
 * Outside an employee step both are no-ops.
 */
import {
  currentActorChannel,
  runWithActorChannel,
} from '../../../shared/utils/actor-context.js';
import type { CauseStamp } from '../contracts.js';

export const JOB_CAUSE_KEY = '_aiCause';

export function currentCause(): CauseStamp | null {
  const ch = currentActorChannel();
  if (!ch?.employeeId || !ch.runId) return null;
  return {
    employeeId: ch.employeeId,
    runId: ch.runId,
    ...(ch.stepNo != null ? { stepNo: ch.stepNo } : {}),
    depth: Math.max(0, ch.depth ?? 0),
  };
}

/** Adds the current step's cause to job data (unchanged outside a step). */
export function withJobCause<T extends Record<string, unknown>>(data: T): T {
  const cause = currentCause();
  return cause ? { ...data, [JOB_CAUSE_KEY]: cause } : data;
}

export function jobCauseOf(data: unknown): CauseStamp | null {
  const c = (data as Record<string, unknown> | null | undefined)?.[
    JOB_CAUSE_KEY
  ] as Partial<CauseStamp> | undefined;
  if (!c || typeof c.employeeId !== 'string' || typeof c.runId !== 'string')
    return null;
  return {
    employeeId: c.employeeId,
    runId: c.runId,
    ...(typeof c.stepNo === 'number' ? { stepNo: c.stepNo } : {}),
    depth: Math.max(0, Number(c.depth) || 0),
  };
}

/** Runs a job's work with its cause restored (plain `fn()` when the job has none). */
export function runWithJobCause<T>(data: unknown, fn: () => T): T {
  const cause = jobCauseOf(data);
  if (!cause) return fn();
  const outer = currentActorChannel();
  return runWithActorChannel(
    {
      via: outer?.via ?? 'ai_employee',
      client: outer?.client ?? null,
      employeeId: cause.employeeId,
      runId: cause.runId,
      stepNo: cause.stepNo,
      depth: cause.depth,
    },
    fn,
  );
}
