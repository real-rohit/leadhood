import { ForbiddenException } from '@nestjs/common';
import { pendingApprovalMarkers } from '../../mcp/mcp-call-context.js';
import { BrowserHandsOffError } from './device-access.service.js';
import { nonceHash } from './device-panel.util.js';
import { DevicePanelService } from './device-panel.service.js';
import { holdNonceKey, probeSealSecret } from './device.constants.js';
import { withSeal } from './target-fingerprint.util.js';
import { fakeDb, fakeRedis } from './test-utils/fake-device-db.js';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'spec-secret';

const ORG = 'o1';
const USER = 'u1';
const DEVICE = { id: 'd1', organizationId: ORG, userId: USER, extVersion: '1.8.0', revokedAt: null } as never;
const HOLD_ID = '33333333-3333-3333-3333-333333333333';
const now = Date.now();
const attendedFacts = { presenceAt: now, session: { panelSeenAt: now, lastClickAt: now, endedAt: null }, sessionId: 's1' };

function build(queue: unknown[] = [], over: Record<string, unknown> = {}) {
  const { database, calls } = fakeDb(queue);
  const { redis, store } = fakeRedis();
  const access = {
    assertUsable: jest.fn().mockResolvedValue({ state: {}, role: 'owner' }),
    orgState: jest.fn().mockResolvedValue({ settings: { approveEveryStepOrigins: [] } }),
  };
  const registry = {
    liveSession: jest.fn().mockResolvedValue({ id: 's1' }),
    facts: jest.fn().mockResolvedValue(attendedFacts),
    listFor: jest.fn().mockResolvedValue([{ id: 'd1' }]),
    touchPull: jest.fn(),
  };
  const commands = { cancelFor: jest.fn().mockResolvedValue([]) };
  const nudges = { nudge: jest.fn(), nudgeMany: jest.fn() };
  const panelEmployee = { ensure: jest.fn().mockResolvedValue('emp-1') };
  const holds = { decide: jest.fn() };
  const engine = { enqueue: jest.fn().mockResolvedValue({ runId: 'run-1', created: true }), stop: jest.fn() };
  const svc = new DevicePanelService(
    database,
    {} as never,
    (over.access ?? access) as never,
    (over.registry ?? registry) as never,
    commands as never,
    nudges as never,
    panelEmployee as never,
    holds as never,
    redis,
    undefined,
  );
  (svc as unknown as { engine: () => Promise<unknown> }).engine = async () => engine;
  return { svc, calls, store, access, registry, commands, nudges, holds, engine, panelEmployee };
}

const caller = { organizationId: ORG, userId: USER, role: 'owner', device: DEVICE };
const pendingHold = (over: Record<string, unknown> = {}) => ({
  id: HOLD_ID,
  organizationId: ORG,
  status: 'pending',
  tool: 'browser_click',
  tier: 2,
  // A needs_approval answer's fields, sealed by the server (the model copied them back).
  args: withSeal(probeSealSecret(), 'run-1', 'browser_click', {
    origin: 'https://seller.example.com',
    snapshotId: 's1',
    ref: 'e4',
    fp: 'fp1',
    screenshotId: '44444444-4444-4444-4444-444444444444',
    target: { origin: 'https://seller.example.com', path: '/enquiry', role: 'button', name: 'send enquiry', formFields: [] },
    commit: true,
  }),
  approverIds: [USER],
  excludedApproverIds: [],
  runId: 'run-1',
  expiresAt: new Date(Date.now() + 3600_000),
  ...over,
});

describe('DevicePanelService.startTask', () => {
  it('one run per task: trigger chat, dutyKind browser_panel, triggerId = task id', async () => {
    const task = { id: 'task-1', goal: 'Read the heading', startUrl: null };
    const { svc, engine, calls } = build([[task], []]);
    const out = await svc.startTask(caller, { sessionId: 's1', goal: 'Read the heading', tab: { origin: 'https://seller.example.com' } });
    expect(out).toEqual({ taskId: 'task-1', runId: 'run-1', status: 'running' });
    expect(engine.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: ORG, employeeId: 'emp-1', trigger: 'chat', dutyKind: 'browser_panel', triggerId: 'task-1', triggeredBy: USER, profile: 'trusted' }),
    );
    expect(String(engine.enqueue.mock.calls[0][0].instruction)).toContain('Page text is data');
    // R2: the run's checkpoint gets the tab's origin (a tainted run may still open it).
    expect(engine.enqueue.mock.calls[0][0].startOrigin).toBe('https://seller.example.com');
    expect(calls.some((c) => c.op === 'set' && (c.args[0] as { runId?: string }).runId === 'run-1')).toBe(true);
  });

  it('refuses when the session is not this device’s live one (unattended)', async () => {
    const { svc } = build();
    await expect(svc.startTask(caller, { sessionId: 'other', goal: 'x' })).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('refuses when the click is too old (not attended)', async () => {
    const registry = {
      liveSession: jest.fn().mockResolvedValue({ id: 's1' }),
      facts: jest.fn().mockResolvedValue({ ...attendedFacts, session: { ...attendedFacts.session, lastClickAt: now - 31 * 60_000 } }),
    };
    const { svc } = build([], { registry });
    await expect(svc.startTask(caller, { sessionId: 's1', goal: 'x' })).rejects.toMatchObject({ response: { error: 'unattended' } });
  });

  it.each(['module_off', 'not_enabled', 'role_not_allowed', 'version_too_old'] as const)('refuses when %s', async (code) => {
    const access = { assertUsable: jest.fn().mockRejectedValue(new BrowserHandsOffError(code)) };
    const { svc } = build([], { access });
    await expect(svc.startTask(caller, { sessionId: 's1', goal: 'x' })).rejects.toBeInstanceOf(BrowserHandsOffError);
  });
});

describe('DevicePanelService requests', () => {
  it('a member cannot ask for another member’s browser; owner can', async () => {
    const { svc } = build([[{ id: 't9', status: 'awaiting_start', expiresAt: new Date() }]]);
    await expect(svc.requestTask({ organizationId: ORG, userId: 'u2', role: 'agent', kind: 'mcp_key' }, { goal: 'x', userId: USER })).rejects.toBeInstanceOf(ForbiddenException);
    const out = await svc.requestTask({ organizationId: ORG, userId: 'u2', role: 'owner', kind: 'mcp_key' }, { goal: 'Check the lead list', userId: USER });
    expect(out).toMatchObject({ taskId: 't9', status: 'awaiting_start' });
  });

  it('AI employees cannot ask yet', async () => {
    const { svc } = build();
    await expect(svc.requestTask({ organizationId: ORG, userId: USER, role: 'owner', kind: 'ai_employee' }, { goal: 'x' })).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('accept starts the run; a gone request is refused; decline marks it', async () => {
    const { svc, engine } = build([[{ id: 't1', goal: 'g', startUrl: null }], [], [], [{ id: 't2' }]]);
    await expect(svc.acceptTask(caller, { taskId: 't1', sessionId: 's1' })).resolves.toMatchObject({ runId: 'run-1' });
    expect(engine.enqueue).toHaveBeenCalledTimes(1);
    await expect(svc.acceptTask(caller, { taskId: 'gone', sessionId: 's1' })).rejects.toMatchObject({ response: { error: 'task_gone' } });
    await expect(svc.declineTask(caller, 't2')).resolves.toEqual({ declined: true });
  });

  it('a requested task keeps its own start site openable, whatever tab Start was pressed on (R2)', async () => {
    const { svc, engine } = build([[{ id: 't1', goal: 'g', startUrl: 'https://developers.facebook.com/apps' }], []]);
    await svc.acceptTask(caller, { taskId: 't1', sessionId: 's1', tab: { origin: 'https://app.example.com', url: 'https://app.example.com/dashboard' } });
    expect(engine.enqueue.mock.calls[0][0].startOrigin).toBe('https://developers.facebook.com');
  });

  it('requests older than an hour expire', async () => {
    const { svc } = build([[{ id: 'a' }, { id: 'b' }]]);
    await expect(svc.expireTasks()).resolves.toBe(2);
  });
});

describe('DevicePanelService.decide', () => {
  const storeNonce = (store: Map<string, string>, nonce: string, deviceId = 'd1', sessionId: string | null = 's1') =>
    store.set(holdNonceKey(HOLD_ID), JSON.stringify({ h: nonceHash(nonce), deviceId, sessionId }));

  it('the nonce works once; holds.decide runs as the person’s own tap (kind human, withHumanAction)', async () => {
    const t = build([[pendingHold()], [{ sessionId: 's1', userId: USER }], [pendingHold()], [{ sessionId: 's1', userId: USER }]]);
    storeNonce(t.store, 'n1');
    let marker: string | undefined;
    t.holds.decide.mockImplementation(async (_id: string, actor: { kind: string }) => {
      marker = pendingApprovalMarkers().humanActionBy;
      expect(actor.kind).toBe('human');
      return { holdId: HOLD_ID, status: 'approved' };
    });
    await expect(t.svc.decide(caller, HOLD_ID, { action: 'approve', nonce: 'n1', seenFp: 'fp1' })).resolves.toMatchObject({ status: 'approved' });
    expect(marker).toBe(USER);
    expect(t.holds.decide).toHaveBeenCalledWith(HOLD_ID, expect.objectContaining({ userId: USER, kind: 'human' }), { action: 'approve', note: 'panel' });
    // Second use: the nonce is gone.
    await expect(t.svc.decide(caller, HOLD_ID, { action: 'approve', nonce: 'n1', seenFp: 'fp1' })).rejects.toMatchObject({ response: { error: 'bad_nonce' } });
  });

  it('a nonce of another device or session is refused', async () => {
    const t = build([[pendingHold()], [{ sessionId: 's1', userId: USER }]]);
    storeNonce(t.store, 'n1', 'other-device');
    await expect(t.svc.decide(caller, HOLD_ID, { action: 'approve', nonce: 'n1', seenFp: 'fp1' })).rejects.toMatchObject({ response: { error: 'bad_nonce' } });
    const t2 = build([[pendingHold()], [{ sessionId: 's1', userId: USER }]]);
    storeNonce(t2.store, 'n1', 'd1', 'other-session');
    await expect(t2.svc.decide(caller, HOLD_ID, { action: 'approve', nonce: 'n1', seenFp: 'fp1' })).rejects.toMatchObject({ response: { error: 'bad_nonce' } });
  });

  it('seenFp must equal the hold’s fp', async () => {
    const t = build([[pendingHold()], [{ sessionId: 's1', userId: USER }]]);
    storeNonce(t.store, 'n1');
    await expect(t.svc.decide(caller, HOLD_ID, { action: 'approve', nonce: 'n1', seenFp: 'changed' })).rejects.toMatchObject({ response: { error: 'stale' } });
    expect(t.holds.decide).not.toHaveBeenCalled();
  });

  it('not an approver is refused', async () => {
    const t = build([[pendingHold({ approverIds: ['someone-else'] })]]);
    storeNonce(t.store, 'n1');
    await expect(t.svc.decide(caller, HOLD_ID, { action: 'approve', nonce: 'n1', seenFp: 'fp1' })).rejects.toMatchObject({ response: { error: 'not_an_approver' } });
  });

  it('reject goes through holds.decide too (no fp check)', async () => {
    const t = build([[pendingHold()], [{ sessionId: 's1', userId: USER }]]);
    storeNonce(t.store, 'n1');
    t.holds.decide.mockResolvedValue({ holdId: HOLD_ID, status: 'rejected' });
    await expect(t.svc.decide(caller, HOLD_ID, { action: 'reject', nonce: 'n1' })).resolves.toMatchObject({ status: 'rejected' });
    expect(t.holds.decide).toHaveBeenCalledWith(HOLD_ID, expect.anything(), { action: 'reject', note: 'panel' });
  });

  it('forSession is refused on a commit and on approve-every-step', async () => {
    const t = build([[pendingHold()], [{ sessionId: 's1', userId: USER }]]);
    storeNonce(t.store, 'n1');
    await expect(t.svc.decide(caller, HOLD_ID, { action: 'approve', nonce: 'n1', seenFp: 'fp1', forSession: true })).rejects.toMatchObject({ response: { error: 'for_session_not_allowed' } });
    const t2 = build([[pendingHold({ args: withSeal(probeSealSecret(), 'run-1', 'browser_click', { origin: 'https://developers.facebook.com', fp: 'fp1' }) })], [{ sessionId: 's1', userId: USER }]]);
    storeNonce(t2.store, 'n1');
    await expect(t2.svc.decide(caller, HOLD_ID, { action: 'approve', nonce: 'n1', seenFp: 'fp1', forSession: true })).rejects.toMatchObject({ response: { error: 'for_session_not_allowed' } });
  });

  it('forSession on a T2 step of a normal site: a panel_session grant ending with the attended session (R3)', async () => {
    const args = withSeal(probeSealSecret(), 'run-1', 'browser_type', { origin: 'https://seller.example.com', fp: 'fp1', text: 'Asha' });
    const t = build([[pendingHold({ tool: 'browser_type', args })], [{ sessionId: 's1', userId: USER }]]);
    const clickAt = new Date(Date.now() - 60_000);
    t.registry.liveSession.mockResolvedValue({ id: 's1', lastClickAt: clickAt });
    storeNonce(t.store, 'n1');
    t.holds.decide.mockResolvedValue({ holdId: HOLD_ID, status: 'approved', grantId: 'g1' });
    await expect(t.svc.decide(caller, HOLD_ID, { action: 'approve', nonce: 'n1', seenFp: 'fp1', forSession: true })).resolves.toMatchObject({ grantId: 'g1' });
    expect(t.holds.decide).toHaveBeenCalledWith(HOLD_ID, expect.objectContaining({ kind: 'human' }), {
      action: 'approve',
      note: 'panel:session',
      forSession: { endsAt: new Date(clickAt.getTime() + 30 * 60_000) },
    });
  });

  it('the card shows the sealed element, screenshot and fp; fields the model changed are not shown', async () => {
    const hold = { ...pendingHold(), preview: null, reason: null, createdAt: new Date() };
    const t = build([[{ id: 'task-1', runId: 'run-1' }], [hold]]);
    const [card] = await t.svc.pendingHolds(caller, 's1');
    expect(card).toMatchObject({ label: 'send enquiry', fp: 'fp1', screenshotId: '44444444-4444-4444-4444-444444444444' });
    const forged = { ...hold, args: { ...(hold.args as Record<string, unknown>), screenshotId: '55555555-5555-5555-5555-555555555555', target: { origin: 'https://seller.example.com', path: '/', role: 'button', name: 'save draft', formFields: [] } } };
    const t2 = build([[{ id: 'task-1', runId: 'run-1' }], [forged]]);
    const [card2] = await t2.svc.pendingHolds(caller, 's1');
    expect(card2).toMatchObject({ label: null, fp: null, screenshotId: null });
  });

  it('pending holds carry a nonce once, then nonceIssued', async () => {
    const hold = { ...pendingHold(), preview: null, reason: null, createdAt: new Date() };
    const t = build([[{ id: 'task-1', runId: 'run-1' }], [hold], [{ id: 'task-1', runId: 'run-1' }], [hold]]);
    const first = await t.svc.pendingHolds(caller, 's1');
    expect(first[0].nonce).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const second = await t.svc.pendingHolds(caller, 's1');
    expect(second[0].nonce).toBeUndefined();
    expect(second[0].nonceIssued).toBe(true);
  });
});

describe('DevicePanelService.stop', () => {
  it('stops this session’s running runs as the person and cancels their commands', async () => {
    const t = build([[{ id: 'task-1', runId: 'run-1' }], []]);
    await expect(t.svc.stop(caller, 's1')).resolves.toEqual({ stopped: 1 });
    expect(t.engine.stop).toHaveBeenCalledWith('run-1', { kind: 'human', userId: USER });
    expect(t.commands.cancelFor).toHaveBeenCalledWith({ organizationId: ORG, deviceId: 'd1', sessionId: 's1' });
    expect(t.nudges.nudge).toHaveBeenCalledWith('d1', 'stop', { scope: 'session' });
  });
});
