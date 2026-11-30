import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import {
  conversations,
} from '../../../core/database/schema/conversations.js';
import { leads } from '../../../core/database/schema/leads.js';
import { isPlatformSenderId } from './phone.util.js';

export type ConversationRow = typeof conversations.$inferSelect;

const MAX_MERGE_HOPS = 4;

/**
 * Follow `merged_into_conversation_id` until a live (not deleted) conversation.
 */
export async function followMergedIntoConversation(
  db: any,
  organizationId: string,
  startId: string,
): Promise<ConversationRow | null> {
  let id = startId;
  const seen = new Set<string>();
  for (let hop = 0; hop < MAX_MERGE_HOPS; hop++) {
    if (!id || seen.has(id)) return null;
    seen.add(id);
    const [row] = await db
      .select()
      .from(conversations)
      .where(
        and(
          eq(conversations.id, id),
          eq(conversations.organizationId, organizationId),
        ),
      )
      .limit(1);
    if (!row) return null;
    // Live thread, or a blocked thread that left inbox (deleted_at + blocked_at).
    if (!row.deletedAt || row.blockedAt) return row;
    if (!row.mergedIntoConversationId) return null;
    id = row.mergedIntoConversationId;
  }
  return null;
}

/**
 * Resolve Messenger/IG inbound PSID to the surviving WhatsApp thread.
 *
 * 1. Deleted PSID alias with `merged_into_conversation_id` (post-merge).
 *    A live PSID row can be a post-merge ghost (Axon echo / unique index
 *    only covers live rows) — never let that ghost beat the parked pointer.
 * 2. Live conversation keyed by the PSID (pre-merge, no alias yet).
 * 3. Legacy fallback: open lead `ai_memory.social_sender_id` (can be wiped).
 */
export async function findLiveConversationForSocialPsid(
  db: any,
  organizationId: string,
  psid: string,
): Promise<ConversationRow | null> {
  const rows: ConversationRow[] = await db
    .select()
    .from(conversations)
    .where(
      and(
        eq(conversations.organizationId, organizationId),
        eq(conversations.customerPhone, psid),
      ),
    )
    .orderBy(desc(conversations.updatedAt))
    .limit(20);

  for (const row of rows) {
    if (!row.mergedIntoConversationId) continue;
    const successor = await followMergedIntoConversation(
      db,
      organizationId,
      row.mergedIntoConversationId,
    );
    if (successor) return successor;
  }

  const live = rows.find((row) => !row.deletedAt);
  if (live) return live;

  const [bridgedLead] = await db
    .select({ conversationId: leads.conversationId })
    .from(leads)
    .where(
      and(
        eq(leads.organizationId, organizationId),
        eq(leads.isOpen, true),
        isNull(leads.deletedAt),
        sql`${leads.aiMemory}->>'social_sender_id' = ${psid}`,
      ),
    )
    .limit(1);
  if (!bridgedLead?.conversationId) return null;

  const [conversation] = await db
    .select()
    .from(conversations)
    .where(
      and(
        eq(conversations.id, bridgedLead.conversationId),
        eq(conversations.organizationId, organizationId),
        isNull(conversations.deletedAt),
      ),
    )
    .limit(1);
  return conversation || null;
}

/**
 * Meta Axon / page AI echoes must not open a new PSID-only inbox thread.
 * Real customer inbound on an unknown PSID still creates a conversation.
 */
export function shouldSkipCreatingPsidConversationForAutomatedEcho(params: {
  hasConversation: boolean;
  customerPhone: string | null | undefined;
  isAutomatedPageReply: boolean;
}): boolean {
  if (params.hasConversation) return false;
  if (!params.isAutomatedPageReply) return false;
  return isPlatformSenderId(params.customerPhone);
}
