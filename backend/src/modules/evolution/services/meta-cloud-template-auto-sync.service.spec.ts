import { MetaCloudTemplateAutoSyncService } from './meta-cloud-template-auto-sync.service';

function fakeDb(rows: unknown[]) {
  const chain: any = {};
  for (const m of ['select', 'from', 'where']) chain[m] = jest.fn(() => chain);
  chain.then = (resolve: (v: unknown) => unknown) => resolve(rows);
  return { db: { select: () => chain } };
}

describe('MetaCloudTemplateAutoSyncService', () => {
  it('syncs every connected Cloud API number and keeps going after one fails', async () => {
    const db = fakeDb([
      { id: 'a', organizationId: 'org-1', status: 'CONNECTED' },
      { id: 'b', organizationId: 'org-1', status: 'DISCONNECTED' },
      { id: 'c', organizationId: 'org-2', status: 'CONNECTED' },
      { id: 'd', organizationId: 'org-3', status: 'CONNECTED' },
    ]);
    const templates = {
      sync: jest.fn(async (_org: string, id: string) => {
        if (id === 'c') throw new Error('token expired');
        return { synced: 6, removed: 0, templates: [] };
      }),
    };
    const service = new MetaCloudTemplateAutoSyncService(
      db as any,
      templates as any,
    );
    const result = await service.runAll();
    expect(templates.sync.mock.calls.map((c) => c[1])).toEqual(['a', 'c', 'd']);
    expect(result).toEqual({ numbers: 3, synced: 12, failed: 1 });
  });

  it('does not start a timer when background workers are disabled', () => {
    const saved = process.env.DISABLE_BACKGROUND_WORKERS;
    process.env.DISABLE_BACKGROUND_WORKERS = 'true';
    const spy = jest.spyOn(global, 'setInterval');
    const service = new MetaCloudTemplateAutoSyncService(
      fakeDb([]) as any,
      {} as any,
    );
    service.onModuleInit();
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
    process.env.DISABLE_BACKGROUND_WORKERS = saved;
  });
});
