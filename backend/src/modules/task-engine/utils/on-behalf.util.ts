/**
 * "Done for someone": the owner (or a team role that may fill for its team) works from a
 * member's Tasks view. The step then stays the member's — their task, their score — and the
 * record says who really did it.
 *
 * The mark is put on the open task just before the slip is submitted and read when that slip
 * closes the step (the chain moves on from the slip, after the request has returned).
 */
export interface OnBehalfRecord {
  /** The member the work counts for. */
  forUserId: string;
  /** Who did it. */
  byUserId: string;
  at: string;
}

/** A mark older than this is stale: its submit failed or never came. */
export const ON_BEHALF_MAX_MS = 15 * 60_000;

export function readOnBehalf(
  metadata: Record<string, unknown> | null | undefined,
): OnBehalfRecord | null {
  const raw = metadata?.onBehalf;
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (
    typeof r.forUserId !== 'string' ||
    typeof r.byUserId !== 'string' ||
    typeof r.at !== 'string'
  )
    return null;
  return { forUserId: r.forUserId, byUserId: r.byUserId, at: r.at };
}

/**
 * The mark that applies to a slip submitted by `submittedBy` at `at`: same person, fresh, and for
 * somebody else. Null = the slip counts for whoever submitted it, as always.
 */
export function onBehalfFor(
  metadata: Record<string, unknown> | null | undefined,
  submittedBy: string | null | undefined,
  at: Date,
): OnBehalfRecord | null {
  const mark = readOnBehalf(metadata);
  if (!mark || !submittedBy || mark.byUserId !== submittedBy) return null;
  if (mark.forUserId === mark.byUserId) return null;
  const age = at.getTime() - new Date(mark.at).getTime();
  if (!Number.isFinite(age) || age < -60_000 || age > ON_BEHALF_MAX_MS)
    return null;
  return mark;
}

/**
 * Whether `targetUserId` is someone this task belongs to (its person, or one of the people it is
 * shared with) — the only people a step can be done for.
 */
export function canBeDoneFor(
  task: { assignedToId: string | null; candidateUserIds: string[] | null },
  targetUserId: string,
): boolean {
  return (
    task.assignedToId === targetUserId ||
    (task.candidateUserIds ?? []).includes(targetUserId)
  );
}
