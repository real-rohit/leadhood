import { buildConversation } from './brain-v3-conversation.util.js';

const row = (
  i: number,
  senderType: string,
  content: string,
  metadata: Record<string, unknown> = {},
) => ({
  id: `m${i}`,
  senderType,
  content,
  metadata,
  createdAt: new Date(Date.UTC(2026, 10, 24, 10, i)),
  isInternal: false,
});

describe('buildConversation', () => {
  it('keeps the whole chat (no 10-message cut), user first and last', () => {
    const rows = Array.from({ length: 40 }, (_, i) =>
      row(i, i % 2 ? 'ai' : 'customer', `message ${i}`),
    );
    rows.push(row(40, 'customer', 'Gorakhpur'));
    const c = buildConversation(rows, {
      maxTokens: 60_000,
      timeZone: 'Asia/Kolkata',
    });
    expect(c.stats.included).toBe(41);
    expect(c.stats.omitted).toBe(0);
    expect(c.messages[0].role).toBe('user');
    expect(c.messages.at(-1)!.role).toBe('user');
    expect(JSON.stringify(c.messages)).toContain('message 0');
    expect(c.lastCustomerMessageId).toBe('m40');
  });

  it('merges a burst into one turn and returns it as the customer burst', () => {
    const c = buildConversation(
      [
        row(1, 'ai', 'Namaste'),
        row(2, 'customer', 'rate?'),
        row(3, 'customer', 'tiles bhi btayiye'),
      ],
      { maxTokens: 60_000 },
    );
    expect(c.customerBurst).toBe('rate?\ntiles bhi btayiye');
    expect(c.messages.at(-1)!.content).toHaveLength(2);
    expect(c.previousOutbound).toEqual(['Namaste']);
  });

  it('marks team replies and skips internal notes', () => {
    const team = row(1, 'user', 'Rate 150 final', {
      sentBy: '8b0f3a10-8a5e-4d5f-9b1e-1a2b3c4d5e6f',
    });
    const note = {
      ...row(2, 'user', 'internal: do not discount'),
      isInternal: true,
    };
    const c = buildConversation(
      [row(0, 'customer', 'hi'), team, note, row(3, 'customer', 'ok')],
      { maxTokens: 60_000 },
    );
    const text = JSON.stringify(c.messages);
    expect(text).toContain('[Team reply] Rate 150 final');
    expect(text).not.toContain('do not discount');
  });

  it('drops only the oldest lines past the budget and puts the summary in their place', () => {
    const rows = Array.from({ length: 300 }, (_, i) =>
      row(i, i % 2 ? 'ai' : 'customer', `${'long text '.repeat(40)}${i}`),
    );
    rows.push(row(300, 'customer', 'latest'));
    const c = buildConversation(rows, {
      maxTokens: 4000,
      olderSummary: 'Wants Alaska for kitchen.',
    });
    expect(c.stats.summarized).toBe(true);
    expect(c.stats.omitted).toBeGreaterThan(0);
    expect(JSON.stringify(c.messages[0])).toContain(
      'Wants Alaska for kitchen.',
    );
    expect(JSON.stringify(c.messages.at(-1))).toContain('latest');
  });

  it('ends with a user note when our message is last (system resume)', () => {
    const c = buildConversation(
      [row(0, 'customer', 'hi'), row(1, 'ai', 'Namaste')],
      { maxTokens: 60_000 },
    );
    expect(c.messages.at(-1)!.role).toBe('user');
    expect(JSON.stringify(c.messages.at(-1))).toContain(
      'No new customer message',
    );
  });
});
