import { sql, type SQL } from 'drizzle-orm';

/**
 * Latest customer message (conversation_id, metadata) of each chat, for the lead list's channel
 * column. One LIMIT 1 per chat walks messages_conv_created_sender_idx backwards and stops at the
 * first customer row. The old DISTINCT ON read and sorted every customer message of every chat on
 * the page (thousands for long chats) on each list load; the rows it returns are the same.
 */
export function latestCustomerMessagePerConversationSql(
  conversationIds: string[],
): SQL {
  const ids = sql.join(
    conversationIds.map((id) => sql`${id}`),
    sql`, `,
  );
  return sql`
    SELECT c.id AS conversation_id, m.metadata
    FROM unnest(ARRAY[${ids}]::uuid[]) AS c(id)
    CROSS JOIN LATERAL (
      SELECT metadata
      FROM messages
      WHERE conversation_id = c.id
        AND sender_type = 'customer'
        AND deleted_at IS NULL
      ORDER BY created_at DESC
      LIMIT 1
    ) m
  `;
}
