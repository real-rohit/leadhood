/**
 * Emitted when something the AI should know about a lead changes outside the chat — a team note, a
 * lead-page note, a call log or a call recording (§10ba). The listener refreshes the lead's rolling
 * summary about a minute later, instead of waiting for the customer's next WhatsApp message.
 */
export const LEAD_CONTEXT_CHANGED = 'lead.context.changed';

export type LeadContextChangeReason =
  | 'internal_note'
  | 'lead_note'
  | 'call_log'
  | 'call_recording'
  /** A voice note's transcript arrived after the message row (media-ingest.service.ts). */
  | 'voice_transcript'
  /** A remark or completion remark written on one of the lead's tasks. */
  | 'task_remark'
  /** Staff saved lead fields — the customer type classifier re-checks. */
  | 'facts'
  /** Staff edited intents / engagement status on the lead page. */
  | 'staff_edit'
  /** Chat labels changed. */
  | 'labels';

export interface LeadContextChangedEvent {
  organizationId: string;
  conversationId: string | null | undefined;
  reason: LeadContextChangeReason;
}

/** Reasons that make the customer type classifier run regardless of its message-count gate. */
export const FORCED_CLASSIFY_REASONS: ReadonlySet<string> = new Set(['facts', 'staff_edit', 'labels']);

/**
 * The memory-extraction job is debounced per conversation (one job id): when a new message or
 * event replaces the pending job, the reason that forces a classifier run must not be lost.
 */
export function strongestRefreshReason(
  existing: string | null | undefined,
  next: string | null | undefined,
): string | undefined {
  if (existing && FORCED_CLASSIFY_REASONS.has(existing)) return existing;
  if (next && FORCED_CLASSIFY_REASONS.has(next)) return next;
  return next ?? existing ?? undefined;
}
