import { Injectable } from '@nestjs/common';
import { RedisService } from '../../core/redis/redis.service.js';

/** Redis `assistant:open:<org>:<user>` = conversationId; written by the socket `conversation:focus` message. */
export const openKey = (orgId: string, userId: string) => `assistant:open:${orgId}:${userId}`;

/** Heartbeat every 30 s from the clients; a chat is "open" for 90 s after the last one. */
export const OPEN_TTL_SEC = 90;

/**
 * Rule 2 (spec §1): the ONE data source for "is this chat open on the member's screen".
 * Unknown, expired or Redis down = closed, so a model call is never made by mistake.
 */
@Injectable()
export class AssistantOpenService {
  constructor(private readonly redis: RedisService) {}

  /** `conversation:focus { conversationId }`: null (or empty) clears the key. */
  async setOpen(orgId: string, userId: string, conversationId: string | null): Promise<void> {
    const key = openKey(orgId, userId);
    try {
      if (!conversationId) {
        await this.redis.del(key);
        return;
      }
      await this.redis.set(key, conversationId, OPEN_TTL_SEC);
    } catch {
      /* Redis down: treated as closed everywhere */
    }
  }

  /** The chat on screen now, or null. */
  async openConversation(orgId: string, userId: string): Promise<string | null> {
    try {
      return (await this.redis.get(openKey(orgId, userId))) || null;
    } catch {
      return null;
    }
  }

  async isOpen(orgId: string, userId: string, conversationId: string): Promise<boolean> {
    if (!conversationId) return false;
    const open = await this.openConversation(orgId, userId);
    return !!open && open === conversationId;
  }

  /** Health card: how many members have a chat open right now (any org when orgId is omitted). */
  async openChats(orgId?: string): Promise<number> {
    try {
      const client = this.redis.getClient();
      const pattern = orgId ? `assistant:open:${orgId}:*` : 'assistant:open:*';
      let cursor = '0';
      let n = 0;
      do {
        const [next, keys] = await client.scan(cursor, 'MATCH', pattern, 'COUNT', 200);
        cursor = next;
        n += keys.length;
      } while (cursor !== '0');
      return n;
    } catch {
      return 0;
    }
  }
}
