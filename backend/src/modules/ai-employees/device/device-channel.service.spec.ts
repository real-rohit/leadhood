import { DeviceChannelService, toResult } from './device-channel.service.js';
import { DeviceCommandsService, mayRearm } from './device-commands.service.js';
import { resultHashOf } from './device-commands.util.js';
import { fakeDb, fakeRedis } from './test-utils/fake-device-db.js';

const ORG = 'o1';
const USER = 'u1';
const now = Date.now();
const device = { id: 'd1', organizationId: ORG, userId: USER, extVersion: '1.8.0', revokedAt: null };
const attended = { presenceAt: now, session: { panelSeenAt: now, lastClickAt: now, endedAt: null }, sessionId: 's1' };
const row = (over: Record<string, unknown> = {}) => ({
  idemKey: 'run:1:0',
  deviceId: 'd1',
  status: 'done',
  result: { data: { navigated: false }, origin: 'https://seller.example.com', tabId: 7 },
  error: null,
  message: null,
  ...over,
});

function build(over: { facts?: unknown; device?: unknown; usable?: boolean; existing?: unknown; waited?: unknown; timedOut?: unknown } = {}) {
  const { database } = fakeDb([]);
  const registry = {
    liveDeviceFor: jest.fn().mockResolvedValue(over.device === undefined ? device : over.device),
    facts: jest.fn().mockResolvedValue(over.facts ?? attended),
  };
  const commands = {
    enqueue: jest.fn().mockResolvedValue(over.existing ? { row: over.existing, created: false } : { row: row({ status: 'queued' }), created: true }),
    waitFor: jest.fn().mockResolvedValue(over.waited === undefined ? row() : over.waited),
    timeOut: jest.fn().mockResolvedValue(over.timedOut ?? row({ status: 'expired' })),
    get: jest.fn(),
  };
  const access = {
    orgState: jest.fn().mockResolvedValue({ usable: over.usable ?? true, settings: { blockedOrigins: [] } }),
  };
  const nudges = { nudge: jest.fn() };
  const svc = new DeviceChannelService(database, {} as never, registry as never, commands as never, access as never, nudges as never);
  return { svc, registry, commands, nudges };
}

const cmd = (over: Record<string, unknown> = {}) => ({
  organizationId: ORG,
  userId: USER,
  target: { deviceId: 'd1', origin: 'https://seller.example.com', tabId: 7 },
  tool: 'browser_read_page' as const,
  args: { tabId: 7, origin: 'https://seller.example.com' },
  idemKey: 'run:1:0',
  ...over,
});

describe('DeviceChannelService', () => {
  it('without the device providers (S0 wiring) it is offline', async () => {
    const svc = new DeviceChannelService(fakeDb().database, {} as never);
    expect(await svc.isOnline(ORG, USER)).toBe(false);
    expect(await svc.send(cmd())).toEqual({ ok: false, error: 'offline' });
  });

  it('isOnline: attended only', async () => {
    expect(await build().svc.isOnline(ORG, USER)).toBe(true);
    expect(await build({ usable: false }).svc.isOnline(ORG, USER)).toBe(false);
    expect(await build({ device: null }).svc.isOnline(ORG, USER)).toBe(false);
    expect(await build({ facts: { ...attended, session: { ...attended.session, panelSeenAt: now - 120_000 } } }).svc.isOnline(ORG, USER)).toBe(false);
  });

  it('send: switch off → stopped; no device → offline', async () => {
    expect(await build({ usable: false }).svc.send(cmd())).toMatchObject({ ok: false, error: 'stopped' });
    expect(await build({ device: null }).svc.send(cmd())).toEqual({ ok: false, error: 'offline' });
  });

  it('send: never-touch → blocked_origin; acting on a guide-only site → guide_only (before queuing)', async () => {
    const a = build();
    expect(await a.svc.send(cmd({ target: { deviceId: 'd1', origin: 'https://netbanking.hdfcbank.com' } }))).toEqual({ ok: false, error: 'blocked_origin' });
    expect(a.commands.enqueue).not.toHaveBeenCalled();
    const b = build();
    expect(await b.svc.send(cmd({ tool: 'browser_click', target: { deviceId: 'd1', origin: 'https://adsmanager.facebook.com/adsmanager' } }))).toEqual({ ok: false, error: 'guide_only' });
    const c = build();
    expect(await c.svc.send(cmd({ tool: 'browser_open_tab', args: { url: 'https://mail.google.com/' } }))).toEqual({ ok: false, error: 'blocked_origin' });
  });

  it('send: hand_over is never blocked by the site rule (it only shows the person a card)', async () => {
    const t = build();
    const r = await t.svc.send(cmd({ tool: 'browser_hand_over', target: { deviceId: 'd1', origin: '' }, args: { message: 'Please sign in' } }));
    expect(r).toMatchObject({ ok: true });
    const u = build();
    expect(await u.svc.send(cmd({ tool: 'browser_hand_over', target: { deviceId: 'd1', origin: 'https://accounts.google.com' }, args: { message: 'Sign in' } }))).toMatchObject({ ok: true });
  });

  it('send: reachable but not attended → unattended; not reachable → offline', async () => {
    const unattended = { ...attended, session: { ...attended.session, lastClickAt: now - 31 * 60_000 } };
    expect(await build({ facts: unattended }).svc.send(cmd())).toEqual({ ok: false, error: 'unattended' });
    expect(await build({ facts: { lastPullAt: now - 5 * 60_000 } }).svc.send(cmd())).toEqual({ ok: false, error: 'offline' });
  });

  it('send: queues, nudges cmd and returns the result', async () => {
    const t = build();
    expect(await t.svc.send(cmd())).toEqual({ ok: true, data: { navigated: false }, origin: 'https://seller.example.com', tabId: 7 });
    expect(t.commands.enqueue).toHaveBeenCalledWith(expect.objectContaining({ idemKey: 'run:1:0', kind: 'tool', deviceId: 'd1', sessionId: 's1' }));
    expect(t.nudges.nudge).toHaveBeenCalledWith('d1', 'cmd', { n: 1 });
  });

  it('send: an idem key already done answers with the stored result (never twice)', async () => {
    const t = build({ existing: row() });
    expect(await t.svc.send(cmd())).toMatchObject({ ok: true });
    expect(t.commands.waitFor).not.toHaveBeenCalled();
    expect(t.nudges.nudge).not.toHaveBeenCalled();
    expect(await build({ existing: row({ status: 'cancelled' }) }).svc.send(cmd())).toEqual({ ok: false, error: 'failed', message: 'lost' });
  });

  it('send: a timeout expires the queued command', async () => {
    const t = build({ waited: null });
    expect(await t.svc.send(cmd())).toEqual({ ok: false, error: 'timeout' });
    expect(t.commands.timeOut).toHaveBeenCalledWith('run:1:0');
  });

  it('result rows map to DeviceResult', () => {
    expect(toResult(row({ status: 'failed', error: 'origin_mismatch', result: null }) as never)).toEqual({ ok: false, error: 'origin_mismatch' });
    expect(toResult(row({ status: 'failed', error: 'stale_ref', message: 'ref gone', result: null }) as never)).toEqual({ ok: false, error: 'failed', message: 'ref gone' });
    // A refusal keeps what the extension sent with it (the executor seals needs_approval from it).
    const shown = { fp: 'f'.repeat(64), snap: 's'.repeat(64), screenshotId: null, target: { origin: 'https://seller.example.com', role: 'button', name: 'send' } };
    expect(toResult(row({ status: 'failed', error: 'needs_approval', result: { data: shown } }) as never)).toEqual({ ok: false, error: 'needs_approval', data: shown });
    expect(toResult(row({ status: 'cancelled' }) as never)).toEqual({ ok: false, error: 'stopped' });
    expect(toResult(row({ status: 'lost' }) as never)).toEqual({ ok: false, error: 'failed', message: 'lost' });
  });

  it('wakeWaitingRuns resumes the person’s waiting_device runs with device_online', async () => {
    const { database } = fakeDb([[{ id: 'r1' }, { id: 'r2' }]]);
    const svc = new DeviceChannelService(database, {} as never);
    const engine = { resume: jest.fn().mockResolvedValue(undefined) };
    (svc as unknown as { engine: () => Promise<unknown> }).engine = async () => engine;
    expect(await svc.wakeWaitingRuns(ORG, USER)).toBe(2);
    expect(engine.resume).toHaveBeenCalledWith('r1', { reason: 'device_online' });
    expect(engine.resume).toHaveBeenCalledWith('r2', { reason: 'device_online' });
  });
});

describe('DeviceCommandsService', () => {
  it('the waiter resolves through the result message (pub/sub path)', async () => {
    const { database } = fakeDb([[row({ status: 'queued' })], [row()]]);
    const svc = new DeviceCommandsService(database, fakeRedis().redis);
    const p = svc.waitFor('run:1:0', 5000);
    await new Promise((r) => setTimeout(r, 10));
    svc.onResultMessage('run:1:0');
    await expect(p).resolves.toMatchObject({ status: 'done' });
  });

  it('the waiter falls back to the DB poll (1.5 s)', async () => {
    const { database } = fakeDb([[row({ status: 'queued' })], [row()]]);
    const svc = new DeviceCommandsService(database, fakeRedis().redis);
    const t0 = Date.now();
    await expect(svc.waitFor('run:1:0', 5000)).resolves.toMatchObject({ status: 'done' });
    expect(Date.now() - t0).toBeGreaterThanOrEqual(1400);
  });

  it('the waiter gives up at its deadline', async () => {
    const { database } = fakeDb([[row({ status: 'queued' })], [row({ status: 'leased' })]]);
    const svc = new DeviceCommandsService(database, fakeRedis().redis);
    await expect(svc.waitFor('run:1:0', 200)).resolves.toBeNull();
  });

  it('postResult: stored once; same answer again → duplicate; different → 409; late after cancel → 409', async () => {
    const posted = { ok: true, data: { x: 1 } };
    const hash = resultHashOf(posted);
    // An ok answer first reads the command's tool (recipe rows get a larger budget).
    const { database } = fakeDb([
      [{ tool: 'browser_read_page' }],
      [{ id: 'c1' }],
      [{ tool: 'browser_read_page' }],
      [],
      [row({ status: 'done', resultHash: hash })],
      [],
      [row({ status: 'done', resultHash: hash })],
      [{ tool: 'browser_read_page' }],
      [],
      [row({ status: 'cancelled', resultHash: null })],
    ]);
    const { redis, published } = fakeRedis();
    const svc = new DeviceCommandsService(database, redis);
    expect(await svc.postResult('d1', 'run:1:0', posted)).toEqual({ http: 200, body: { ok: true } });
    expect(published).toEqual([['device:res', 'run:1:0']]);
    expect(await svc.postResult('d1', 'run:1:0', posted)).toEqual({ http: 200, body: { duplicate: true } });
    expect(await svc.postResult('d1', 'run:1:0', { ok: false, error: 'failed' })).toEqual({ http: 409, body: { state: 'done' } });
    expect(await svc.postResult('d1', 'run:1:0', posted)).toEqual({ http: 409, body: { state: 'cancelled' } });
  });

  it('expireDue: queued past expiry → expired; leased past lease: T0 back to the queue once, T1+ lost', async () => {
    const created = new Date(Date.now() - 60_000);
    const expiresAt = new Date(Date.now() - 30_000);
    const { database, calls } = fakeDb([
      [{ idemKey: 'q1' }],
      [
        { id: 'a', idemKey: 'r:1:0', kind: 'tool', tool: 'browser_read_page', attempts: 1, createdAt: created, expiresAt },
        { id: 'b', idemKey: 'r:2:0', kind: 'tool', tool: 'browser_click', attempts: 1, createdAt: created, expiresAt },
      ],
      [{ id: 'a' }],
      [{ id: 'b' }],
    ]);
    const svc = new DeviceCommandsService(database, fakeRedis().redis);
    expect(await svc.expireDue(new Date())).toEqual({ expired: 1, lost: 1, released: 1 });
    const sets = calls.filter((c) => c.op === 'set').map((c) => (c.args[0] as { status: string }).status);
    expect(sets).toEqual(['expired', 'queued', 'lost']);
  });

  it('mayRearm: only a refused step (stale / needs_approval) and only for another approval', () => {
    const failed = { status: 'failed', error: 'stale', holdId: 'h1', kind: 'tool' };
    expect(mayRearm(failed, { holdId: 'h2', kind: 'tool' })).toBe(true);
    expect(mayRearm({ ...failed, error: 'needs_approval' }, { holdId: 'h2', kind: 'tool' })).toBe(true);
    expect(mayRearm(failed, { holdId: 'h1', kind: 'tool' })).toBe(false);
    expect(mayRearm(failed, { holdId: null, kind: 'tool' })).toBe(false);
    expect(mayRearm({ ...failed, status: 'done', error: null }, { holdId: 'h2', kind: 'tool' })).toBe(false);
    expect(mayRearm({ ...failed, error: 'timeout' }, { holdId: 'h2', kind: 'tool' })).toBe(false);
    expect(mayRearm({ ...failed, kind: 'probe' }, { holdId: 'h2', kind: 'probe' })).toBe(false);
  });
});
