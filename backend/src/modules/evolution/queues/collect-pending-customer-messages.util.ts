import { isAiWrittenMessage } from '../../ai/utils/ai-written-message.util.js';
import { customerMessageGetsNoTurn } from '../../ai/utils/stale-reply-guard.util.js';

/**
 * Walk newest-first messages and collect the trailing customer burst.
 * Internal CRM notes and senderType=system (e.g. Messenger→WA merge) must
 * not sit on top of the burst or AI never sees the inbound.
 */
export function collectPendingCustomerMessages<
  T extends {
    senderType: string;
    isInternal?: boolean | null;
    deletedAt?: Date | null;
  },
>(recentNewestFirst: T[]): T[] {
  const out: T[] = [];
  for (const msg of recentNewestFirst) {
    if (msg.deletedAt) continue;
    if (msg.isInternal || msg.senderType === 'system') continue;
    if (msg.senderType !== 'customer') break;
    out.push(msg);
  }
  return out;
}

/**
 * Customer messages saved after `after` that our own AI reply now sits on top of. The stale-reply
 * guard lets a draft out at its cap although a newer customer message exists; that reply is dated
 * now() while the message keeps its provider timestamp, so collectPendingCustomerMessages stops at
 * the reply and the message is never answered. The follow-up turn reads them with this instead.
 * Empty when a person or a template answered after them, or when nothing newer is there. Rows the
 * inbound worker gives no turn (auto-reply, closed-deal hold) are left out.
 */
export function collectCustomerMessagesAfter<
  T extends {
    senderType: string;
    isInternal?: boolean | null;
    deletedAt?: Date | null;
    createdAt: Date | string | null;
    metadata?: unknown;
  },
>(recentNewestFirst: T[], after: Date): T[] {
  const out: T[] = [];
  for (const msg of recentNewestFirst) {
    if (msg.deletedAt) continue;
    if (msg.isInternal || msg.senderType === 'system') continue;
    const at = msg.createdAt ? new Date(msg.createdAt).getTime() : 0;
    if (!(at > after.getTime())) break;
    if (msg.senderType === 'customer') {
      if (!customerMessageGetsNoTurn(msg.metadata)) out.push(msg);
      continue;
    }
    if (isAiWrittenMessage(msg)) continue;
    return [];
  }
  return out;
}
