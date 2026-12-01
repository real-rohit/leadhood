import { DeviceScheduleAdapter } from './device-schedule.adapter.js';
import { scheduleCommands, scheduleResultOf } from './device-schedule.util.js';
import { fakeDb } from './test-utils/fake-device-db.js';

const limits = { pagesPerSitePerDay: 60, quietHours: { from: '21:00', to: '08:00' } };
const expiresAt = new Date(Date.now() + 6 * 3600_000);
const RUN = '11111111-1111-1111-1111-111111111111';

describe('scheduled capture reads over the device queue', () => {
  it('one schedule command per page address: sched:<runId>:<i>, run_recipe, read-only args', () => {
    const cmds = scheduleCommands(
      {
        organizationId: 'o1',
        userId: 'u1',
        runId: RUN,
        kind: 'list',
        recipeKey: 'cpwd',
        datasetKey: 'cpwd',
        pages: [{ url: 'https://etenders.gov.in/list?p=1' }, { url: 'javascript:alert(1)' }, { url: 'https://etenders.gov.in/list?p=2' }],
        maxPages: 50,
        expiresAt,
      },
      limits,
    );
    expect(cmds.map((c) => c.idemKey)).toEqual([`sched:${RUN}:0`, `sched:${RUN}:2`]);
    expect(cmds[0]).toMatchObject({
      tool: 'run_recipe',
      origin: 'https://etenders.gov.in',
      args: { url: 'https://etenders.gov.in/list?p=1', recipeKey: 'cpwd', maxPages: 20, kind: 'list', datasetKey: 'cpwd', limits },
    });
    expect(cmds[0].args.rowKey).toBeUndefined();
  });

  it('detail pages carry their rowKey; a lookup run is one command', () => {
    const detail = scheduleCommands(
      { organizationId: 'o1', userId: 'u1', runId: RUN, kind: 'detail', recipeKey: 'cpwd', datasetKey: 'cpwd', pages: [{ url: 'https://a.example/x', rowKey: 'r1' }], maxPages: 1, expiresAt },
      limits,
    );
    expect(detail[0].args).toMatchObject({ kind: 'detail', rowKey: 'r1' });
    const lookup = scheduleCommands({ organizationId: 'o1', userId: 'u1', runId: RUN, kind: 'lookup', recipeKey: null, datasetKey: 'leads', pages: [], maxPages: 1, expiresAt }, limits);
    expect(lookup).toHaveLength(1);
    expect(lookup[0].args.kind).toBe('lookup');
  });

  it('the posted answer in saveDeviceResult shape (strings only, sizes capped)', () => {
    const out = scheduleResultOf(`sched:${RUN}:0`, {
      ok: true,
      data: { rows: [{ name: 'A', n: 3, bad: { x: 1 } }, 'junk'], detailUrls: ['https://a/1', 7], pages: 2, firstPageRows: 1, emptyColumns: ['phone'], challenge: true },
    });
    expect(out).toEqual({
      idemKey: `sched:${RUN}:0`,
      ok: true,
      rows: [{ name: 'A', n: '3' }],
      detailUrls: ['https://a/1'],
      pages: 2,
      firstPageRows: 1,
      emptyColumns: ['phone'],
      challenge: true,
      error: null,
    });
    expect(scheduleResultOf('k', { ok: false, error: 'failed', message: 'quiet_hours' })).toEqual({ idemKey: 'k', ok: false, error: 'quiet_hours' });
  });
});

describe('DeviceScheduleAdapter (CAPTURE_SCHEDULE_DEVICE)', () => {
  function build(device: unknown) {
    const { database } = fakeDb([[{ settings: { captureSchedules: { pagesPerSitePerDay: 30 } } }]]);
    const adapter = new DeviceScheduleAdapter({} as never, database);
    const svc = {
      registry: { liveDeviceFor: jest.fn().mockResolvedValue(device) },
      commands: { enqueue: jest.fn().mockResolvedValue({ created: true }), cancelSchedule: jest.fn().mockResolvedValue(1) },
      nudges: { nudge: jest.fn().mockResolvedValue(undefined) },
    };
    (adapter as unknown as { services: () => Promise<unknown> }).services = async () => svc;
    return { adapter, svc };
  }
  const input = { organizationId: 'o1', userId: 'u1', runId: RUN, kind: 'list' as const, recipeKey: 'cpwd', datasetKey: 'cpwd', pages: [{ url: 'https://a.example/l' }], maxPages: 3, expiresAt };

  it('a paired device: queued, one enqueue per page with the run expiry, then a nudge', async () => {
    const { adapter, svc } = build({ id: 'd1' });
    await expect(adapter.dispatch(input)).resolves.toEqual({ state: 'queued', deviceId: 'd1', commands: [`sched:${RUN}:0`] });
    expect(svc.commands.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({ deviceId: 'd1', kind: 'schedule', tool: 'run_recipe', idemKey: `sched:${RUN}:0`, expiresAt, target: { origin: 'https://a.example' }, args: expect.objectContaining({ limits: { pagesPerSitePerDay: 30, quietHours: { from: '21:00', to: '08:00' } } }) }),
    );
    expect(svc.nudges.nudge).toHaveBeenCalledWith('d1', 'cmd', { n: 1 });
  });

  it('no paired device: waiting_device, nothing queued; cancel cancels the run’s commands', async () => {
    const { adapter, svc } = build(null);
    await expect(adapter.dispatch(input)).resolves.toEqual({ state: 'waiting_device', deviceId: null, commands: [] });
    expect(svc.commands.enqueue).not.toHaveBeenCalled();
    await adapter.cancel(RUN);
    expect(svc.commands.cancelSchedule).toHaveBeenCalledWith(null, RUN);
  });
});
