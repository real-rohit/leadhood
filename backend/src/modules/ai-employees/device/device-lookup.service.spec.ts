import { ForbiddenException } from '@nestjs/common';
import { DeviceLookupService } from './device-lookup.service.js';
import { fakeDb } from './test-utils/fake-device-db.js';

const JOB_ID = '55555555-5555-5555-5555-555555555555';
const device = { id: 'd1', organizationId: 'o1', userId: 'u1' };
// 12:00 IST
const noon = new Date('2026-11-10T06:30:00Z');

const job = (over: Record<string, unknown> = {}) => ({
  id: JOB_ID,
  organizationId: 'o1',
  userId: 'u1',
  deviceId: 'd1',
  datasetId: 'ds1',
  nameColumn: 'name',
  cityColumn: 'city',
  extraColumns: [],
  sources: ['google', 'justdial'],
  status: 'running',
  pauseReason: null,
  perDay: 150,
  minGapSec: 75,
  limitRows: null,
  doneCount: 0,
  foundCount: 0,
  failedCount: 0,
  leasedRowId: null,
  leaseUntil: null,
  nextAt: null,
  dayDate: null,
  dayDone: 0,
  createdAt: noon,
  finishedAt: null,
  ...over,
});

function build(queue: unknown[], settings: Record<string, unknown> = {}) {
  const { database, calls } = fakeDb(queue);
  const access = {
    orgState: jest.fn().mockResolvedValue({
      usable: true,
      timeZone: 'Asia/Kolkata',
      settings: { lookup: { enabled: true, quietHours: { from: '21:00', to: '08:00' }, ...settings } },
    }),
  };
  const nudges = { nudge: jest.fn(), nudgeMany: jest.fn() };
  const svc = new DeviceLookupService(database, {} as never, access as never, { listFor: jest.fn().mockResolvedValue([]) } as never, nudges as never);
  svc.random = () => 0;
  const merge = jest.fn().mockResolvedValue({ merged: 1 });
  (svc as unknown as { datasets: () => Promise<unknown> }).datasets = async () => ({ mergeValues: merge });
  return { svc, calls, merge };
}

describe('DeviceLookupService', () => {
  it('next leases one row and builds the fixed search URL', async () => {
    const leased = job({ leasedRowId: 'row-1', leaseUntil: new Date(noon.getTime() + 180_000) });
    const { svc } = build([[job()], [{ id: 'row-1', data: { name: 'Shree Marbles', city: 'Kishangarh' } }], [leased]]);
    const out = await svc.next(device, JOB_ID, noon);
    expect(out).toMatchObject({ state: 'lookup', rowId: 'row-1', source: 'google', query: 'Shree Marbles Kishangarh phone' });
    expect((out as { url: string }).url).toBe('https://www.google.com/search?q=Shree%20Marbles%20Kishangarh%20phone');
  });

  it('a still-valid lease is handed out again (one lease at a time)', async () => {
    const leased = job({ leasedRowId: 'row-1', leaseUntil: new Date(noon.getTime() + 60_000) });
    const { svc } = build([[leased], [{ id: 'row-1', data: { name: 'A' } }]]);
    await expect(svc.next(device, JOB_ID, noon)).resolves.toMatchObject({ state: 'lookup', rowId: 'row-1' });
  });

  it('quiet hours and the daily cap pause; next_at waits', async () => {
    const night = new Date('2026-11-10T17:00:00Z');
    await expect(build([[job()]]).svc.next(device, JOB_ID, night)).resolves.toEqual({ state: 'paused', jobId: JOB_ID, reason: 'quiet_hours' });
    await expect(build([[job({ perDay: 10, dayDate: '2026-11-10', dayDone: 10 })]]).svc.next(device, JOB_ID, noon)).resolves.toEqual({ state: 'paused', jobId: JOB_ID, reason: 'daily_cap' });
    await expect(build([[job({ nextAt: new Date(noon.getTime() + 30_000) })]]).svc.next(device, JOB_ID, noon)).resolves.toEqual({ state: 'wait', jobId: JOB_ID, waitSec: 30 });
  });

  it('another browser gets not_running', async () => {
    await expect(build([[job({ deviceId: 'd2' })]]).svc.next(device, JOB_ID, noon)).resolves.toEqual({ state: 'not_running', jobId: JOB_ID });
  });

  it('result merges the phone with its source page (no detail fields) and paces the next lookup', async () => {
    const t = build([[job({ leasedRowId: 'row-1' })], [job({ doneCount: 1 })]]);
    const out = await t.svc.result(device, { jobId: JOB_ID, rowId: 'row-1', phone: '098290 12345', sourceUrl: 'https://www.justdial.com/x', source: 'justdial', status: 'found' }, noon);
    expect(out).toMatchObject({ accepted: true, phone: '+919829012345' });
    const [org, datasetId, items] = t.merge.mock.calls[0];
    expect([org, datasetId]).toEqual(['o1', 'ds1']);
    expect(items[0].values).toMatchObject({ phone: '+919829012345', phone_source: 'justdial', phone_source_url: 'https://www.justdial.com/x', phone_lookup: 'found' });
    expect(Object.keys(items[0].values).some((k: string) => k.startsWith('detail'))).toBe(false);
    const set = t.calls.find((c) => c.op === 'set')!.args[0] as { nextAt: Date };
    expect(set.nextAt.getTime()).toBe(noon.getTime() + 75_000);
  });

  it('a check-you-are-human page pauses the job (challenge); nothing is merged', async () => {
    const t = build([[job({ leasedRowId: 'row-1' })], []]);
    await expect(t.svc.result(device, { jobId: JOB_ID, rowId: 'row-1', status: 'challenge' }, noon)).resolves.toEqual({ accepted: true, paused: 'challenge' });
    expect(t.merge).not.toHaveBeenCalled();
    expect((t.calls.find((c) => c.op === 'set')!.args[0] as { pauseReason: string }).pauseReason).toBe('challenge');
  });

  it('a result for a row that is not leased is refused', async () => {
    const t = build([[job({ leasedRowId: 'row-9' })]]);
    await expect(t.svc.result(device, { jobId: JOB_ID, rowId: 'row-1', phone: '9829012345', source: 'google' }, noon)).resolves.toEqual({ accepted: false, reason: 'not_leased' });
  });

  it('try_next moves to the next source for the same row', async () => {
    const t = build([[job({ leasedRowId: 'row-1' })], [{ id: 'row-1', data: { name: 'A', city: 'B' } }]]);
    const out = (await t.svc.result(device, { jobId: JOB_ID, rowId: 'row-1', source: 'google', status: 'try_next' }, noon)) as { next: { source: string } };
    expect(out.next.source).toBe('justdial');
    expect(t.merge).not.toHaveBeenCalled();
  });

  it('a lookup the person paused resumes only by their own tap (panel or web), never by owner/admin, MCP or AI', async () => {
    const paused = job({ status: 'paused', pauseReason: 'person' });
    const owner = { organizationId: 'o1', userId: 'owner-1', role: 'owner', kind: 'mcp_key' as never };
    await expect(build([[paused]]).svc.resume(owner, JOB_ID)).rejects.toBeInstanceOf(ForbiddenException);
    const ownersWeb = { ...owner, kind: 'human' as never };
    await expect(build([[paused]]).svc.resume(ownersWeb, JOB_ID)).rejects.toBeInstanceOf(ForbiddenException);
    // A panel run's MCP call carries kind extension and the person's userId: still not their tap.
    const panelRun = { organizationId: 'o1', userId: 'u1', role: 'agent', kind: 'extension' as never };
    await expect(build([[paused]]).svc.resume(panelRun, JOB_ID)).rejects.toBeInstanceOf(ForbiddenException);
    const ownWeb = { ...panelRun, kind: 'human' as never };
    await expect(build([[paused], [{ ...paused, status: 'running', pauseReason: null }]]).svc.resume(ownWeb, JOB_ID)).resolves.toMatchObject({ status: 'running' });
    await expect(
      build([[paused], [{ ...paused, status: 'running', pauseReason: null }]]).svc.resume(panelRun, JOB_ID, { personsOwnClick: true }),
    ).resolves.toMatchObject({ status: 'running' });
    // Automatic pauses (device offline, quiet hours, daily cap) may be resumed by owner / admin.
    const offline = job({ status: 'paused', pauseReason: 'device_offline' });
    await expect(build([[offline], [{ ...offline, status: 'running', pauseReason: null }]]).svc.resume(owner, JOB_ID)).resolves.toMatchObject({ status: 'running' });
  });
});

describe('DeviceLookupService estimate (get_phone_lookup_jobs)', () => {
  const owner = { organizationId: 'o1', userId: 'u1', role: 'agent', kind: 'extension' as never };

  it('a job that is not finished carries the estimate for the rows still to do', async () => {
    const waiting = job({ status: 'awaiting_start' });
    const { svc } = build([[{ job: waiting, key: 'cpwd-contractors' }, { job: job({ id: 'done-1', status: 'done' }), key: 'cpwd-contractors' }], [{ n: 29 }]]);
    const [live, done] = await svc.list(owner);
    expect(live).toMatchObject({ jobId: JOB_ID, datasetKey: 'cpwd-contractors', status: 'awaiting_start' });
    expect(live.estimate).toMatchObject({ rows: 29, secondsPerRow: 120, rowsPerHour: 30, perDay: 150, minutes: 58, days: 1, quietHours: { from: '21:00', to: '08:00', timeZone: 'Asia/Kolkata' } });
    expect(done.estimate).toBeNull();
  });

  it('limitRows caps the rows of the estimate', async () => {
    const limited = job({ limitRows: 20, doneCount: 5 });
    const { svc } = build([[{ job: limited, key: 'k' }], [{ n: 500 }]]);
    const [view] = await svc.list(owner);
    expect(view.estimate).toMatchObject({ rows: 15, minutes: 30 });
  });

  it('finished jobs only: no extra query', async () => {
    const { svc, calls } = build([[{ job: job({ status: 'stopped' }), key: 'k' }]]);
    const [view] = await svc.list(owner);
    expect(view.estimate).toBeNull();
    expect(calls.filter((c) => c.op === 'select')).toHaveLength(1);
  });
});
