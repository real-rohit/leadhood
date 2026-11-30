import {
  chunk,
  isAccountLevelFailure,
  mapWithConcurrency,
  parseDoubletickBatchResult,
  pickReadyBatch,
} from './doubletick-batch.util.js';

describe('pickReadyBatch', () => {
  it('takes in-window rows in order up to the batch size', () => {
    const pick = pickReadyBatch([1, 2, 3, 4, 5], (n) => (n === 2 ? 500 : 0), 3);
    expect(pick).toEqual({ kind: 'ready', recipients: [1, 3, 4] });
  });

  it('waits for the soonest window when nobody is ready', () => {
    expect(pickReadyBatch([1, 2], (n) => n * 1000, 10)).toEqual({
      kind: 'wait',
      delayMs: 1000,
    });
    expect(pickReadyBatch([], () => 0, 10)).toEqual({ kind: 'empty' });
  });
});

describe('isAccountLevelFailure', () => {
  it('separates account problems from per-number problems', () => {
    for (const m of ['Insufficient wallet balance', 'Messaging limit reached', '(#130429) Rate limit hit', 'Too many requests', 'Send rate exceeded']) {
      expect(isAccountLevelFailure(m)).toBe(true);
    }
    for (const m of ['Invalid WhatsApp number', 'Recipient is not a WhatsApp user', 'Unable to generate preview']) {
      expect(isAccountLevelFailure(m)).toBe(false);
    }
  });
});

describe('chunk / mapWithConcurrency', () => {
  it('splits rows and keeps result order with a concurrency cap', async () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    let inFlight = 0;
    let peak = 0;
    const out = await mapWithConcurrency([5, 1, 3, 2], 2, async (n) => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, n));
      inFlight--;
      return n * 10;
    });
    expect(out).toEqual([50, 10, 30, 20]);
    expect(peak).toBe(2);
  });
});

describe('parseDoubletickBatchResult', () => {
  const sent = [
    { to: '911111111111', messageId: 'id-a' },
    { to: '912222222222', messageId: 'id-b' },
  ];

  it('matches entries by our messageId, then phone, regardless of order', () => {
    const result = parseDoubletickBatchResult(
      [
        { recipient: '+91 2222222222', messageId: 'other', status: 'SENT' },
        { messageId: 'id-a', status: 'SENT' },
      ],
      sent,
    );
    expect(result.map((r) => r.ok && r.messageId)).toEqual(['id-a', 'id-b']);
  });

  it('reads the documented v2 response with errorMessage and ENQUEUED', () => {
    const result = parseDoubletickBatchResult(
      {
        messages: [
          { status: 'ENQUEUED', recipient: '911111111111', messageId: 'id-a' },
          { status: 'FAILED', recipient: '912222222222', messageId: 'id-b', errorMessage: 'Insufficient wallet balance' },
        ],
      },
      sent,
    );
    expect(result[0]).toEqual(expect.objectContaining({ ok: true, messageId: 'id-a' }));
    expect(result[1]).toEqual(
      expect.objectContaining({ ok: false, error: 'Insufficient wallet balance', retryable: false }),
    );
  });

  it('reads the documented single-object 201 response', () => {
    const result = parseDoubletickBatchResult(
      { status: 'SENT', recipient: '911111111111', messageId: 'id-a' },
      sent.slice(0, 1),
    );
    expect(result).toEqual([
      expect.objectContaining({ ok: true, messageId: 'id-a' }),
    ]);
  });

  it('reports per-message failures and falls back to position', () => {
    const result = parseDoubletickBatchResult(
      { messages: [{ status: 'SENT' }, { status: 'FAILED', message: 'bad number' }] },
      [{ to: '1' }, { to: '2' }],
    );
    expect(result[0]).toEqual(expect.objectContaining({ ok: true }));
    expect(result[1]).toEqual(
      expect.objectContaining({ ok: false, error: 'bad number', retryable: false }),
    );
  });

  it('marks a reason-less FAILED as retryable and keeps the raw entry', () => {
    const [result] = parseDoubletickBatchResult(
      [{ messageId: 'id-a', status: 'FAILED' }],
      [{ to: '911111111111', messageId: 'id-a' }],
    );
    expect(result).toEqual(expect.objectContaining({ ok: false, retryable: true }));
    expect(!result.ok && result.error).toContain('"status":"FAILED"');
  });

  it('treats an accepted request without per-message entries as sent', () => {
    expect(parseDoubletickBatchResult({ skipped: true }, sent)).toEqual([
      { ok: true, messageId: 'id-a', raw: { skipped: true } },
      { ok: true, messageId: 'id-b', raw: { skipped: true } },
    ]);
  });
});
