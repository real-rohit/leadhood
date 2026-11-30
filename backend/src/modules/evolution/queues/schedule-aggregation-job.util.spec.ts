import {
  LOCK_RETRY_MAX_ATTEMPTS,
  aggregationJobIds,
  lockRetryJob,
  scheduleAggregationJob,
} from './schedule-aggregation-job.util.js';

type FakeJob = { state: string; removable?: boolean; removed?: boolean };

function fakeQueue(jobs: Record<string, FakeJob>) {
  const added: Array<{ name: string; data: unknown; opts: Record<string, unknown> }> = [];
  const queue = {
    getJob: jest.fn(async (id: string) => {
      const j = jobs[id];
      if (!j || j.removed) return undefined;
      return {
        getState: async () => j.state,
        remove: async () => {
          if (j.removable === false || j.state === 'active') {
            throw new Error(`Job ${id} could not be removed because it is locked by another worker`);
          }
          j.removed = true;
        },
      };
    }),
    add: jest.fn(async (name: string, data: unknown, opts: Record<string, unknown>) => {
      added.push({ name, data, opts });
    }),
  };
  return { queue, added };
}

const data = { organizationId: 'org', conversationId: 'c1', channel: 'whatsapp' };
const [MAIN, NEXT, LATER] = aggregationJobIds('c1');

describe('scheduleAggregationJob', () => {
  it('adds the main job when none exists', async () => {
    const { queue, added } = fakeQueue({});
    const res = await scheduleAggregationJob(queue, data, { delayMs: 7000 });
    expect(res).toEqual({ jobId: MAIN, action: 'added' });
    expect(added[0].opts).toMatchObject({ jobId: MAIN, delay: 7000, removeOnComplete: true });
  });

  it('debounces a waiting job: removes it and re-adds with a fresh delay', async () => {
    const jobs: Record<string, FakeJob> = { [MAIN]: { state: 'delayed' } };
    const { queue, added } = fakeQueue(jobs);
    const res = await scheduleAggregationJob(queue, data, { delayMs: 7000 });
    expect(jobs[MAIN].removed).toBe(true);
    expect(res.jobId).toBe(MAIN);
    expect(added).toHaveLength(1);
  });

  // Prod 2026-11-03: "750 square feet hai" arrived while the "Flooring" turn ran → nothing queued.
  it('queues the follow-up id when the main job is still running the AI turn', async () => {
    const { queue, added } = fakeQueue({ [MAIN]: { state: 'active' } });
    const res = await scheduleAggregationJob(queue, data, { delayMs: 7000 });
    expect(res).toEqual({ jobId: NEXT, action: 'added' });
    expect(added[0].opts).toMatchObject({ jobId: NEXT });
  });

  it('keeps only one pending job: a pending follow-up is folded into the free main id', async () => {
    const jobs: Record<string, FakeJob> = { [NEXT]: { state: 'delayed' } };
    const { queue, added } = fakeQueue(jobs);
    await scheduleAggregationJob(queue, data, { delayMs: 7000 });
    expect(jobs[NEXT].removed).toBe(true);
    expect(added.map((a) => a.opts.jobId)).toEqual([MAIN]);
  });

  it('treats a job that became active before remove as running', async () => {
    const warn = jest.fn();
    const { queue, added } = fakeQueue({ [MAIN]: { state: 'delayed', removable: false } });
    const res = await scheduleAggregationJob(queue, data, { delayMs: 7000, warn });
    expect(res.jobId).toBe(NEXT);
    expect(warn).toHaveBeenCalled();
    expect(added).toHaveLength(1);
  });

  it('uses the third fixed id when both ids are running', async () => {
    const { queue, added } = fakeQueue({ [MAIN]: { state: 'active' }, [NEXT]: { state: 'active' } });
    const res = await scheduleAggregationJob(queue, data, { delayMs: 7000, now: () => 42 });
    expect(res).toEqual({ jobId: LATER, action: 'added' });
    expect(added).toHaveLength(1);
  });

  // Before, every extra message while two turns ran added its own un-debounced one-off turn.
  it('debounces the third id: more messages while two turns run add one turn, not one each', async () => {
    const jobs: Record<string, FakeJob> = {
      [MAIN]: { state: 'active' },
      [NEXT]: { state: 'active' },
      [LATER]: { state: 'delayed' },
    };
    const { queue, added } = fakeQueue(jobs);
    const res = await scheduleAggregationJob(queue, data, { delayMs: 7000, now: () => 42 });
    expect(jobs[LATER].removed).toBe(true);
    expect(res.jobId).toBe(LATER);
    expect(added.map((a) => a.opts.jobId)).toEqual([LATER]);
  });

  it('uses a one-off id only when all three ids are running', async () => {
    const { queue, added } = fakeQueue({
      [MAIN]: { state: 'active' },
      [NEXT]: { state: 'active' },
      [LATER]: { state: 'active' },
    });
    const res = await scheduleAggregationJob(queue, data, { delayMs: 7000, now: () => 42 });
    expect(res.jobId).toBe('aggregate-c1-42');
    expect(added).toHaveLength(1);
  });

  it('keepPending leaves a not-yet-started job alone and adds nothing', async () => {
    const jobs: Record<string, FakeJob> = { [MAIN]: { state: 'active' }, [NEXT]: { state: 'delayed' } };
    const { queue, added } = fakeQueue(jobs);
    const res = await scheduleAggregationJob(queue, data, { delayMs: 2000, keepPending: true });
    expect(res).toEqual({ jobId: NEXT, action: 'kept' });
    expect(jobs[NEXT]).not.toHaveProperty('removed');
    expect(added).toHaveLength(0);
  });

  it('keepPending adds a job when only the running one exists', async () => {
    const { queue, added } = fakeQueue({ [MAIN]: { state: 'active' } });
    const res = await scheduleAggregationJob(queue, data, { delayMs: 2000, keepPending: true });
    expect(res).toEqual({ jobId: NEXT, action: 'added' });
    expect(added[0].opts).toMatchObject({ delay: 2000 });
  });

  it('clears a failed job left under the main id so the new message is not ignored', async () => {
    const jobs: Record<string, FakeJob> = { [MAIN]: { state: 'failed' } };
    const { queue, added } = fakeQueue(jobs);
    await scheduleAggregationJob(queue, data, { delayMs: 7000 });
    expect(jobs[MAIN].removed).toBe(true);
    expect(added.map((a) => a.opts.jobId)).toEqual([MAIN]);
  });
});

describe('lockRetryJob', () => {
  const event = { organizationId: 'org', conversationId: 'c1', providerInstanceId: 'p1', channel: 'whatsapp' };

  // B aborted A, then A held the lock past B's 10 s wait: B must not just give up.
  it('queues the turn again with the attempt counted', () => {
    const job = lockRetryJob(event);
    expect(job).toMatchObject({
      jobId: 'aggregate-c1-lock-1',
      data: { organizationId: 'org', conversationId: 'c1', providerInstanceId: 'p1', lockRetryAttempt: 1 },
    });
    expect(job!.delayMs).toBeGreaterThan(0);
    expect(lockRetryJob({ ...event, lockRetryAttempt: 1 })?.jobId).toBe('aggregate-c1-lock-2');
  });

  it('keeps the unanswered-after marker of a follow-up turn', () => {
    const job = lockRetryJob({ ...event, answerCustomerMessagesAfter: '2026-11-04T10:00:00.000Z' });
    expect(job?.data.answerCustomerMessagesAfter).toBe('2026-11-04T10:00:00.000Z');
  });

  it('gives up after the cap', () => {
    expect(lockRetryJob({ ...event, lockRetryAttempt: LOCK_RETRY_MAX_ATTEMPTS })).toBeNull();
  });

  it('never re-queues turns that carry their own content', () => {
    expect(lockRetryJob({ ...event, isSystemResume: true })).toBeNull();
    expect(lockRetryJob({ ...event, isClosingContinuation: true })).toBeNull();
    expect(lockRetryJob({ ...event, isProcessContinuation: true })).toBeNull();
    expect(lockRetryJob({ ...event, apiFailureRetryAttempt: 1 })).toBeNull();
    expect(lockRetryJob({ ...event, isArbiterRecoveryPass: true })).toBeNull();
  });
});
