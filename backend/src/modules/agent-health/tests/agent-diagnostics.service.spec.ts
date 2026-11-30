import { AgentDiagnosticsService } from '../agent-diagnostics.service.js';

function fakeDb() {
  const inserted: any[] = [];
  const db = {
    insert: () => ({
      values: (v: any[]) => {
        inserted.push(...v);
        return { returning: async () => v.map((_, i) => ({ id: `id${i}` })) };
      },
    }),
    delete: () => ({ where: async () => undefined }),
  };
  return { service: new AgentDiagnosticsService({ db } as any), inserted };
}

describe('AgentDiagnosticsService.save', () => {
  const base = { organizationId: 'org', userId: 'u', appBuild: 29, deviceLabel: 'samsung SM-S711B' };

  it('stores each batched phone event under its own kind and time', async () => {
    const { service, inserted } = fakeDb();
    const res = await service.save({
      ...base,
      kind: 'events',
      payload: {
        events: [
          { kind: 'reconcile', at: '2026-10-09T12:10:37.000Z', due: 1 },
          { kind: 'upload_complete', at: '2026-10-09T12:11:00.000Z', totalMs: 3200 },
          'junk',
        ],
      },
    });
    expect(res.saved).toBe(2);
    expect(inserted.map((r) => r.kind)).toEqual(['reconcile', 'upload_complete']);
    expect(inserted[0].createdAt.toISOString()).toBe('2026-10-09T12:10:37.000Z');
    expect(inserted[1]).toMatchObject({ appBuild: 29, deviceLabel: 'samsung SM-S711B' });
  });

  it('keeps single reports and ignores a phone clock in the future', async () => {
    const { service, inserted } = fakeDb();
    await service.save({ ...base, kind: 'reconcile', payload: { due: 1 } });
    await service.save({
      ...base,
      kind: 'events',
      payload: { events: [{ kind: 'call_feed', at: '2999-01-01T00:00:00Z' }] },
    });
    expect(inserted[0]).toMatchObject({ kind: 'reconcile', payload: { due: 1 } });
    expect(inserted[1].createdAt).toBeUndefined();
  });
});
