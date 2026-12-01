import { EscalationTaskService } from './escalation-task.service.js';

/** Chainable stand-in for db.selectDistinctOn(...).from().where().orderBy(). */
function makeDb(rows: unknown[]) {
  const chain: any = {
    from: jest.fn(() => chain),
    where: jest.fn(() => chain),
    orderBy: jest.fn(() => Promise.resolve(rows)),
  };
  return { selectDistinctOn: jest.fn(() => chain), chain };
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

describe('EscalationTaskService.loadLastAgentNotifyAt', () => {
  it('maps one row per lead, preferring metadata.lastPingAt over createdAt', async () => {
    const db = makeDb([
      {
        leadId: 'lead-a',
        createdAt: new Date('2026-10-01T10:00:00.000Z'),
        metadata: { lastPingAt: '2026-10-02T08:30:00.000Z' },
      },
      {
        leadId: 'lead-b',
        createdAt: new Date('2026-10-03T12:00:00.000Z'),
        metadata: null,
      },
    ]);
    const service = makeService(db);

    const map: Map<string, string> = await (service as any).loadLastAgentNotifyAt(
      'org-1',
      ['lead-a', 'lead-b', 'lead-c'],
    );

    expect(db.selectDistinctOn).toHaveBeenCalledTimes(1);
    expect(map.get('lead-a')).toBe('2026-10-02T08:30:00.000Z');
    expect(map.get('lead-b')).toBe('2026-10-03T12:00:00.000Z');
    // No notify activity → absent, so the list row gets null as before.
    expect(map.has('lead-c')).toBe(false);
  });

  it('skips the query when there are no leads', async () => {
    const db = makeDb([]);
    const service = makeService(db);

    const map = await (service as any).loadLastAgentNotifyAt('org-1', []);

    expect(map.size).toBe(0);
    expect(db.selectDistinctOn).not.toHaveBeenCalled();
  });
});
