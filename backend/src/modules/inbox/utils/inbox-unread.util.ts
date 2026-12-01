import { and, gt, type SQL } from 'drizzle-orm';
import { conversations } from '../../../core/database/schema/conversations.js';

/** `status=unread` is not a conversation status: it means "chats with unread messages". */
export function isUnreadOnly(status?: string | null): boolean {
  return (status || '').trim().toLowerCase() === 'unread';
}

/** Adds `unread_count > 0` to a list filter when the caller asked for unread chats only. */
export function withUnreadOnly(where: SQL | undefined, status?: string | null): SQL | undefined {
  return isUnreadOnly(status) ? and(where, gt(conversations.unreadCount, 0)) : where;
}
