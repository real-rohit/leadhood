/**
 * Is this outbound line something a human team member typed to the customer?
 *
 * Human sends carry `metadata.sentBy = <userId>`. The AI and the system also write `senderType = 'user'`
 * rows but mark them: `sentBy` 'system_agent' / 'system', `isEscalationHolding` (the "a human will reply"
 * holding line), `isFollowup` (automatic follow-ups). Mirrors the SQL twin in escalations.service.ts
 * (agent engagement metrics) so every reader labels agents the same way.
 */
export function isHumanAgentMessage(m: {
  senderType: string;
  isInternal?: boolean | null;
  metadata?: unknown;
}): boolean {
  if (m.senderType !== 'user') return false;
  if (m.isInternal) return false;
  const meta = (m.metadata && typeof m.metadata === 'object' ? m.metadata : {}) as Record<string, unknown>;
  const sentBy = typeof meta.sentBy === 'string' ? meta.sentBy : '';
  if (sentBy === 'system' || sentBy === 'system_agent') return false;
  if (meta.isEscalationHolding === true) return false;
  if (meta.isFollowup === true) return false;
  return true;
}
