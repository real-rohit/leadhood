/**
 * Stale reply guard: a customer message saved after the AI turn read the chat means the draft
 * answers an old question ("Flooring" answered while "750 square feet hai" was already in).
 * The draft is dropped and the follow-up aggregation job answers the whole burst in one reply.
 */

import { isAutoReplyMetadata } from './auto-reply.util.js';
import { closedDealHoldOf } from '../../leads/utils/closed-deal-reopen-guard.util.js';

/** Drops in a row before the draft goes out anyway, so a customer typing non-stop still hears back. */
export const STALE_REPLY_MAX_DROPS = 2;

/** Seconds the drop count lives; a sent reply clears it. */
export const STALE_REPLY_DROP_TTL_SECONDS = 10 * 60;

export function staleReplyDropKey(conversationId: string): string {
  return `ai-stale-reply-drops:${conversationId}`;
}

/** Newest customer message the turn read (rows are newest first); null when it read none. */
export function newestCustomerMessageAt(
  rowsNewestFirst: Array<{ senderType: string; createdAt: Date | string | null }>,
): Date | null {
  const row = rowsNewestFirst.find((m) => m.senderType === 'customer' && m.createdAt);
  return row ? new Date(row.createdAt as Date | string) : null;
}

/**
 * A customer row the inbound worker saves but gives no AI turn (message-processing.processor.ts):
 * his own bot's auto-reply, or a message the closed-deal guard held. Such a row never makes a
 * draft stale — dropping for it would answer the auto-reply / bypass the hold.
 */
export function customerMessageGetsNoTurn(metadata: unknown): boolean {
  return isAutoReplyMetadata(metadata) || closedDealHoldOf(metadata) !== null;
}

/** The newest row (newest first) that gets its own AI turn; null when there is none. */
export function newestTurnWorthyCustomerMessage<T extends { metadata?: unknown }>(
  rowsNewestFirst: T[],
): T | null {
  return rowsNewestFirst.find((m) => !customerMessageGetsNoTurn(m.metadata)) ?? null;
}

/**
 * What to do with a finished draft:
 *   send                 nothing newer arrived;
 *   drop                 a newer customer message exists and the cap is not reached — its turn
 *                        answers the whole burst;
 *   send_then_follow_up  cap reached: the draft goes out so the customer hears back, and a
 *                        follow-up turn must answer the newer message (its own job finds our
 *                        reply on top of it and would skip it).
 */
export type StaleDraftVerdict = 'send' | 'drop' | 'send_then_follow_up';

export function staleDraftVerdict(p: {
  newerCustomerMessage: boolean;
  dropsSoFar: number;
  maxDrops?: number;
}): StaleDraftVerdict {
  if (!p.newerCustomerMessage) return 'send';
  return p.dropsSoFar < (p.maxDrops ?? STALE_REPLY_MAX_DROPS) ? 'drop' : 'send_then_follow_up';
}
