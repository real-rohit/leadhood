import { DeviceApprovedStepService, holdTargetFromProbe, type ApprovedStepInput } from './device-approved-step.service.js';
import { probeSealSecret } from './device.constants.js';
import { sealedProbeOf, withSeal } from './target-fingerprint.util.js';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'spec-secret';

const ORIGIN = 'https://seller.example.com';
const probeData = (over: Record<string, unknown> = {}) => ({
  found: true,
  fp: 'fp1',
  snap: 'snap1',
  origin: ORIGIN,
  url: `${ORIGIN}/enquiry`,
  commit: { is: true, why: 'submit' },
  field: { kind: 'text' },
  role: 'button',
  name: 'Send enquiry',
  formFields: ['name'],
  screenshotId: '44444444-4444-4444-4444-444444444444',
  ref: 'e4',
  ...over,
});

/** The commit:true call's args, as the gate stored them: the needs_approval fields under the seal. */
const sealedArgs = (over: Record<string, unknown> = {}) =>
  withSeal(probeSealSecret(), 'run-1', 'browser_click', {
    tabId: 7,
    origin: ORIGIN,
    snapshotId: 's1',
    ref: 'e4',
    fp: 'fp1',
    snap: 'snap1',
    screenshotId: '44444444-4444-4444-4444-444444444444',
    target: holdTargetFromProbe(probeData() as never, 'browser_click', {}),
    commit: true,
    ...over,
  });

function build(probes: unknown[], sent: unknown = { ok: true, data: { navigated: true }, origin: ORIGIN }) {
  const channel = {
    probe: jest.fn(async () => probes.shift() ?? { ok: false, error: 'stale' }),
    send: jest.fn(async () => sent),
  };
  const holds = { create: jest.fn(async () => ({ holdId: 'hold-2' })) };
  const svc = new DeviceApprovedStepService(channel as never, holds as never);
  return { svc, channel, holds };
}

const input = (holdArgs: Record<string, unknown>, over: Partial<ApprovedStepInput> = {}): ApprovedStepInput => ({
  organizationId: 'o1',
  userId: 'u1',
  runId: 'run-1',
  stepNo: 3,
  callIdx: 0,
  idemKey: 'run-1:3:0',
  hold: { id: 'hold-1', employeeId: 'emp-1', tool: 'browser_click', tier: 2 as never, args: holdArgs },
  args: holdArgs,
  target: { deviceId: 'd1', tabId: 7, origin: ORIGIN },
  orgRules: { blockedOrigins: [] },
  ...over,
});

describe('DeviceApprovedStepService (§7a)', () => {
  it('same page as approved: clicks with the fresh fp and the sealed target', async () => {
    const t = build([{ ok: true, data: probeData(), origin: ORIGIN }]);
    const out = await t.svc.run(input(sealedArgs()));
    expect(out.kind).toBe('ran');
    const cmd = (t.channel.send.mock.calls as unknown as unknown[][])[0][0] as { args: Record<string, unknown>; expectedFp: string };
    expect(cmd.expectedFp).toBe('fp1');
    expect((cmd.args.target as { name: string }).name).toBe('send enquiry');
    expect(cmd.args.seal).toBeUndefined();
  });

  it('probe keys are per hold, so a re-approval probes the page again', async () => {
    const t = build([{ ok: true, data: probeData(), origin: ORIGIN }]);
    await t.svc.run(input(sealedArgs()));
    expect(((t.channel.probe.mock.calls as unknown as unknown[][])[0][0] as { probeKey: string }).probeKey).toBe('run-1:3:0:hold-1:ap1');
  });

  it('a target the model wrote (no valid seal) never clicks: a new sealed hold from the real page', async () => {
    const forged = { ...sealedArgs(), target: { origin: ORIGIN, path: '/enquiry', role: 'button', name: 'save draft', formFields: ['name'] } };
    const t = build([{ ok: true, data: probeData(), origin: ORIGIN }]);
    const out = await t.svc.run(input(forged));
    expect(out.kind).toBe('rehold');
    expect(t.channel.send).not.toHaveBeenCalled();
    const req = (t.holds.create.mock.calls[0] as unknown[])[0] as {
      args: Record<string, unknown>;
      supersedesHoldId: string;
      approverIds: string[];
      selfApprove: boolean;
      preview: { params?: Record<string, unknown> };
    };
    // R3: a self hold for the person, linked to the old one (HoldsService.create marks it stale).
    expect(req).toMatchObject({ supersedesHoldId: 'hold-1', approverIds: ['u1'], selfApprove: true });
    // Approvals (web / app) read the screenshot from preview.params.
    expect(req.preview.params?.screenshotId).toBe(req.args.screenshotId);
    // The engine parks on the new hold: the gate's hold shape with the new id.
    expect(out).toMatchObject({ holdId: 'hold-2', result: { policy: { outcome: 'hold', holdId: 'hold-2' } } });
    // The new hold carries what the page showed, sealed by the server.
    const sealed = sealedProbeOf(probeSealSecret(), 'run-1', 'browser_click', req.args);
    expect(sealed?.target?.name).toBe('send enquiry');
  });

  it('the element is gone after the reload: no click, the new hold has the fresh screenshot, not the old one', async () => {
    const t = build([
      { ok: true, data: probeData({ found: false, screenshotId: null }), origin: ORIGIN },
      { ok: true, data: { found: false, screenshotId: '66666666-6666-6666-6666-666666666666' }, origin: ORIGIN },
    ]);
    const out = await t.svc.run(input(sealedArgs()));
    expect(out.kind).toBe('rehold');
    expect(t.channel.send).not.toHaveBeenCalled();
    const req = (t.holds.create.mock.calls[0] as unknown[])[0] as { args: Record<string, unknown>; preview: { params?: Record<string, unknown> } };
    expect(req.args.screenshotId).toBe('66666666-6666-6666-6666-666666666666');
    expect(req.preview.params?.screenshotId).toBe('66666666-6666-6666-6666-666666666666');
    expect(req.args.fp).toBeUndefined();
  });

  it('the server refuses a probe on a password field or another origin before anything is sent', async () => {
    const pwd = build([{ ok: true, data: probeData({ field: { kind: 'password' } }), origin: ORIGIN }]);
    expect(await pwd.svc.run(input(sealedArgs()))).toMatchObject({ kind: 'failed', result: { ok: false, error: 'failed' } });
    expect(pwd.channel.send).not.toHaveBeenCalled();
    const other = build([{ ok: true, data: probeData({ origin: 'https://evil.example', url: 'https://evil.example/x' }), origin: ORIGIN }]);
    expect(await other.svc.run(input(sealedArgs()))).toMatchObject({ kind: 'failed', result: { error: 'origin_mismatch' } });
    const blocked = build([{ ok: true, data: probeData(), origin: ORIGIN }]);
    expect(await blocked.svc.run(input(sealedArgs(), { orgRules: { blockedOrigins: [ORIGIN] } }))).toMatchObject({ kind: 'failed', result: { error: 'blocked_origin' } });
  });
});
