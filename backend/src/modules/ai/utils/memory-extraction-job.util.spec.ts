import {
  followOnJobId,
  MEMORY_EXTRACT_ATTEMPTS,
  MEMORY_EXTRACT_DEBOUNCE_MS,
  MEMORY_EXTRACT_JOB,
  nextMemoryExtractJob,
  requeueMemoryExtraction,
} from './memory-extraction-job.util';

/** getJob that knows only the given ids (the follow-on id resolves to null unless listed). */
const jobs = (byId: Record<string, unknown>) => jest.fn(async (id: string) => byId[id] ?? null);

const NOW = Date.parse('2026-11-02T10:00:00Z');
const MIN = 60_000;

describe('nextMemoryExtractJob (memory refresh debounce)', () => {
  it('a fresh chat message waits the full 5 minutes and starts the counter', () => {
    const r = nextMemoryExtractJob(null, NOW, {
      debounceMs: MEMORY_EXTRACT_DEBOUNCE_MS,
      countMessage: true,
      trigger: 'message',
    });
    expect(r).toEqual({ firstQueuedAt: NOW, queuedMessages: 1, delay: 300_000, trigger: 'message' });
  });

  it('never waits past 15 minutes after the first unsummarised message', () => {
    const r = nextMemoryExtractJob(
      { firstQueuedAt: NOW - 14 * MIN, queuedMessages: 3, trigger: 'message' },
      NOW,
      { debounceMs: MEMORY_EXTRACT_DEBOUNCE_MS, countMessage: true, trigger: 'message' },
    );
    expect(r.delay).toBe(MIN);
    expect(r.firstQueuedAt).toBe(NOW - 14 * MIN);
    expect(r.queuedMessages).toBe(4);
    const late = nextMemoryExtractJob(
      { firstQueuedAt: NOW - 16 * MIN, queuedMessages: 3, trigger: 'message' },
      NOW,
      { debounceMs: MEMORY_EXTRACT_DEBOUNCE_MS, countMessage: true, trigger: 'message' },
    );
    expect(late.delay).toBe(0);
  });

  it('runs at once after 12 queued customer messages', () => {
    const r = nextMemoryExtractJob(
      { firstQueuedAt: NOW - MIN, queuedMessages: 11, trigger: 'message' },
      NOW,
      { debounceMs: MEMORY_EXTRACT_DEBOUNCE_MS, countMessage: true, trigger: 'message' },
    );
    expect(r.queuedMessages).toBe(12);
    expect(r.delay).toBe(0);
  });

  it('a note / call keeps the counter and the first-queued time but uses its own short debounce', () => {
    const r = nextMemoryExtractJob(
      { firstQueuedAt: NOW - 2 * MIN, queuedMessages: 2, trigger: 'message' },
      NOW,
      { debounceMs: 60_000, countMessage: false, trigger: 'context' },
    );
    expect(r).toEqual({ firstQueuedAt: NOW - 2 * MIN, queuedMessages: 2, delay: 60_000, trigger: 'context' });
  });

  it('a pending follow-up trigger is never downgraded', () => {
    const r = nextMemoryExtractJob(
      { firstQueuedAt: NOW, queuedMessages: 0, trigger: 'followup' },
      NOW,
      { debounceMs: MEMORY_EXTRACT_DEBOUNCE_MS, countMessage: true, trigger: 'message' },
    );
    expect(r.trigger).toBe('followup');
  });
});

describe('requeueMemoryExtraction', () => {
  it('removes the old job and re-adds extract-memory with jobId = conversationId and the carried data', async () => {
    const existing = {
      data: { firstQueuedAt: NOW - 3 * MIN, queuedMessages: 2, trigger: 'message' },
      remove: jest.fn().mockResolvedValue(undefined),
    };
    const queue = { getJob: jobs({ 'conv-1': existing }), add: jest.fn() };
    await requeueMemoryExtraction(
      queue as any,
      { conversationId: 'conv-1', organizationId: 'org' },
      { debounceMs: MEMORY_EXTRACT_DEBOUNCE_MS, countMessage: true, trigger: 'message' },
      NOW,
    );
    expect(existing.remove).toHaveBeenCalled();
    expect(queue.add).toHaveBeenCalledWith(
      MEMORY_EXTRACT_JOB,
      {
        conversationId: 'conv-1',
        organizationId: 'org',
        trigger: 'message',
        firstQueuedAt: NOW - 3 * MIN,
        queuedMessages: 3,
      },
      {
        jobId: 'conv-1',
        delay: 300_000,
        // One retry only: a hard failure must not re-run (and re-bill) on every later message.
        attempts: MEMORY_EXTRACT_ATTEMPTS,
        backoff: { type: 'fixed', delay: 60_000 },
        removeOnComplete: true,
        removeOnFail: false,
      },
    );
    expect(MEMORY_EXTRACT_ATTEMPTS).toBe(2);
  });

  it('folds a pending follow-on job back into the primary id, carrying its counters', async () => {
    const followOn = {
      data: { firstQueuedAt: NOW - 2 * MIN, queuedMessages: 4, trigger: 'message' },
      remove: jest.fn().mockResolvedValue(undefined),
    };
    const queue = { getJob: jobs({ [followOnJobId('conv-1')]: followOn }), add: jest.fn() };
    await requeueMemoryExtraction(
      queue as any,
      { conversationId: 'conv-1', organizationId: 'org' },
      { debounceMs: MEMORY_EXTRACT_DEBOUNCE_MS, countMessage: true, trigger: 'message' },
      NOW,
    );
    expect(followOn.remove).toHaveBeenCalled();
    expect(queue.add).toHaveBeenCalledWith(
      MEMORY_EXTRACT_JOB,
      expect.objectContaining({ firstQueuedAt: NOW - 2 * MIN, queuedMessages: 5 }),
      expect.objectContaining({ jobId: 'conv-1' }),
    );
  });

  it("when the primary job is active (cannot be removed) the add lands under '<id>-next' with fresh counters", async () => {
    const existing = {
      data: { firstQueuedAt: NOW, queuedMessages: 1, trigger: 'message' },
      remove: jest.fn().mockRejectedValue(new Error('locked')),
    };
    const queue = { getJob: jobs({ 'conv-1': existing }), add: jest.fn() };
    await requeueMemoryExtraction(
      queue as any,
      { conversationId: 'conv-1', organizationId: 'org' },
      { debounceMs: 60_000, countMessage: false, trigger: 'context' },
      NOW,
    );
    expect(followOnJobId('conv-1')).toBe('conv-1-next');
    // The active run's counters are NOT carried: what it reads is covered by its own watermark.
    expect(queue.add).toHaveBeenCalledWith(
      MEMORY_EXTRACT_JOB,
      expect.objectContaining({ conversationId: 'conv-1', trigger: 'context', queuedMessages: 0, firstQueuedAt: NOW }),
      expect.objectContaining({ jobId: 'conv-1-next', delay: 60_000 }),
    );
  });
});
