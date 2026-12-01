/**
 * Soft pause after an agent inbox/WhatsApp reply.
 * These are NOT escalations — AI auto-resumes after a short window and no
 * escalation task should be created. When the auto-resume marker is lost but
 * the pause reason remains, treat as leftover soft pause (not needs-agent).
 */
export const AGENT_REPLY_SOFT_PAUSE_REASON_PREFIX =
  'Agent replied — AI auto-resumes';

export function isAgentReplySoftPauseReason(
  reason: string | null | undefined,
): boolean {
  if (!reason) return false;
  return reason.startsWith(AGENT_REPLY_SOFT_PAUSE_REASON_PREFIX);
}
