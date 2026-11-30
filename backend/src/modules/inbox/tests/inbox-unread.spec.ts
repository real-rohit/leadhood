import { sql } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { isUnreadOnly, withUnreadOnly } from '../utils/inbox-unread.util.js';

const dialect = new PgDialect();
const base = sql`org_id = ${'org-1'}`;

describe('inbox unread-only filter', () => {
  it('only the word unread turns it on', () => {
    expect(isUnreadOnly('unread')).toBe(true);
    expect(isUnreadOnly(' Unread ')).toBe(true);
    expect(isUnreadOnly('open')).toBe(false);
    expect(isUnreadOnly('')).toBe(false);
    expect(isUnreadOnly(undefined)).toBe(false);
  });

  it('adds unread_count > 0 to the list filter', () => {
    const q = dialect.sqlToQuery(withUnreadOnly(base, 'unread')!);
    expect(q.sql).toContain('"unread_count" >');
    expect(q.params).toEqual(expect.arrayContaining(['org-1', 0]));
  });

  it('leaves other statuses alone', () => {
    expect(withUnreadOnly(base, 'open')).toBe(base);
  });
});
