import { sql } from 'drizzle-orm';
import { inspect } from 'util';
import {
  collectRelatedConversationIds,
  sqlDigitsLast10Equals,
  taskMatchLast10,
} from './related-open-task-scope.util.js';

describe('taskMatchLast10', () => {
  it('prefers the WhatsApp conversation number over lead.phone', () => {
    expect(
      taskMatchLast10({
        leadPhone: '918002764771',
        conversationPhone: '919300604060',
      }),
    ).toBe('9300604060');
  });

  it('falls back to extracted / form phone when the thread is still a PSID', () => {
    expect(
      taskMatchLast10({
        leadPhone: '2161334831463455',
        conversationPhone: '2161334831463455',
        extractedData: { phone: '+91 80027 64771' },
      }),
    ).toBe('8002764771');
  });

  it('returns null for PSID-only identity so we never pair unrelated chats', () => {
    expect(
      taskMatchLast10({
        leadPhone: '2161334831463455',
        conversationPhone: '2161334831463455',
      }),
    ).toBeNull();
  });
});

describe('collectRelatedConversationIds', () => {
  it('unions live, merged-from, merged-into, and phone-twin conversation ids', () => {
    expect(
      collectRelatedConversationIds({
        conversationId: 'wa-1',
        mergedIntoId: null,
        mergedFromIds: ['ig-stub', 'wa-1'],
        phoneTwinIds: ['wa-1', 'msg-live'],
      }).sort(),
    ).toEqual(['ig-stub', 'msg-live', 'wa-1']);
  });
});

describe('sqlDigitsLast10Equals', () => {
  it('guards against 14+ digit PSIDs in the generated SQL', () => {
    const fragment = sqlDigitsLast10Equals(sql`l.phone`, '8002764771');
    const text = inspect(fragment, { depth: 8 });
    expect(text).toContain('BETWEEN 10 AND 13');
    expect(text).toContain('8002764771');
  });
});
