import { PgDialect } from 'drizzle-orm/pg-core';
import { latestCustomerMessagePerConversationSql } from './lead-list-last-message.sql.js';

describe('latestCustomerMessagePerConversationSql', () => {
  it('takes one latest customer message per chat with a LIMIT 1 lateral', () => {
    const { sql, params } = new PgDialect().sqlToQuery(
      latestCustomerMessagePerConversationSql(['c-1', 'c-2']),
    );
    const flat = sql.replace(/\s+/g, ' ');
    expect(params).toEqual(['c-1', 'c-2']);
    expect(flat).toContain('unnest(ARRAY[$1, $2]::uuid[]) AS c(id)');
    expect(flat).toContain('CROSS JOIN LATERAL');
    expect(flat).toContain(
      "WHERE conversation_id = c.id AND sender_type = 'customer' AND deleted_at IS NULL",
    );
    expect(flat).toContain('ORDER BY created_at DESC LIMIT 1');
    // Same output columns the lead list reads.
    expect(flat).toContain('SELECT c.id AS conversation_id, m.metadata');
  });
});
