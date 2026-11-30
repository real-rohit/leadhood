import { EscalationTaskService, OPEN_TASK_CREATE_LOCK_NS } from './escalation-task.service.js';

/**
 * A photo burst / webhook fan-out runs several "create task" handlers for one chat at the
 * same time. Fake Postgres: transactions on the same advisory key run one after another
 * (like pg_advisory_xact_lock), and the open-task lookup sees committed inserts.
 */
function makeLockingDb() {
  const committed: Array<Record<string, unknown>> = [];
  const lockQueues = new Map<string, Promise<void>>();
  let lockKeys: string[] = [];
  const db = {
    transaction: async (fn: (tx: unknown) => Promise<unknown>) => {
      const pending: Array<Record<string, unknown>> = [];
      let release: () => void = () => undefined;
      let heldKey: string | null = null;
      const tx = {
        execute: async (query: { queryChunks?: unknown[] }) => {
          const key = JSON.stringify(query?.queryChunks ?? query);
          lockKeys.push(key);
          heldKey = key;
          const prev = lockQueues.get(key) ?? Promise.resolve();
          let done!: () => void;
          const mine = new Promise<void>((r) => (done = r));
          lockQueues.set(key, prev.then(() => mine));
          release = done;
          await prev;
        },
        insert: () => ({
          values: (v: Record<string, unknown>) => ({
            returning: async () => {
              // A real insert takes a round-trip; other handlers run meanwhile.
              await new Promise((r) => setTimeout(r, 5));
              const row = { id: `task-${committed.length + pending.length + 1}`, ...v };
              pending.push(row);
              return [row];
            },
          }),
        }),
      };
      try {
        return await fn(tx);
      } finally {
        committed.push(...pending); // commit before the lock is released
        if (heldKey) release();
      }
    },
  };
  return { db, committed, lockKeys: () => lockKeys, reset: () => (lockKeys = []) };
}

function makeService(db: unknown) {
  return new EscalationTaskService(
    { db } as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
  );
}

describe('EscalationTaskService.insertTaskUnlessOpen', () => {
  it('8 handlers at once for one chat → exactly one task', async () => {
    const fake = makeLockingDb();
    const service = makeService(fake.db) as any;
    // Lookup sees only committed rows, after a small await (like a real query).
    jest
      .spyOn(service, 'findOpenTaskAcrossTypes')
      .mockImplementation(async () => {
        await new Promise((r) => setTimeout(r, 1));
        return fake.committed[0] ?? null;
      });

    const results = await Promise.all(
      Array.from({ length: 8 }, () =>
        service.insertTaskUnlessOpen('org-1', 'lead-1', 'conv-1', {
          organizationId: 'org-1',
          leadId: 'lead-1',
          conversationId: 'conv-1',
          title: 'Human follow up: X',
          taskType: 'human_owned_follow_up',
          source: 'passive_activity',
        }),
      ),
    );

    expect(fake.committed).toHaveLength(1);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(OPEN_TASK_CREATE_LOCK_NS).toBe(814229);
  });

  it('returns null and inserts nothing when a task is already open', async () => {
    const fake = makeLockingDb();
    const service = makeService(fake.db) as any;
    jest.spyOn(service, 'findOpenTaskAcrossTypes').mockResolvedValue({ id: 'open-1' });

    const out = await service.insertTaskUnlessOpen('org-1', 'lead-1', 'conv-1', {
      organizationId: 'org-1',
      title: 'x',
    });

    expect(out).toBeNull();
    expect(fake.committed).toHaveLength(0);
    expect(fake.lockKeys()).toHaveLength(1);
  });
});
