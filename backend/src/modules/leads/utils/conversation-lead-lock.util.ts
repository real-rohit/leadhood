/**
 * Serialize lead creation per conversation so DoubleTick multi-webhook
 * fan-out cannot insert 2–3 leads for the same inbound message.
 */
export const CONVERSATION_LEAD_LOCK_NS = 814227; // arbitrary namespace int4

/**
 * Serialize conversation create per org+phone so concurrent webhooks cannot
 * insert duplicate open conversations for the same customer.
 */
export const ORG_PHONE_CONVERSATION_LOCK_NS = 814228;

export function isPgUniqueViolation(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: string; cause?: { code?: string } };
  return e.code === '23505' || e.cause?.code === '23505';
}
