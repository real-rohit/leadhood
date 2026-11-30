/**
 * A chat row the AI itself wrote. AI replies are saved as senderType "user" with
 * metadata.sentBy "system_agent" (or "system" for AI follow-ups); a human agent's row has his user
 * id there and a WhatsApp template has metadata.templateName. Older rows may use senderType "ai".
 */
export function isAiWrittenMessage(row: {
  senderType?: string | null;
  metadata?: unknown;
}): boolean {
  if (row.senderType === 'ai') return true;
  if (row.senderType !== 'user') return false;
  const meta = (row.metadata && typeof row.metadata === 'object' ? row.metadata : {}) as Record<
    string,
    unknown
  >;
  if (typeof meta.templateName === 'string' && meta.templateName.trim()) return false;
  return meta.sentBy === 'system_agent' || meta.sentBy === 'system';
}
