import {
  diffTarget,
  fingerprintFromProbe,
  fingerprintHash,
  reconcileAfterRefind,
  reconcileFirst,
  reholdRequest,
  sealedProbeOf,
  withSeal,
  type ProbedTarget,
} from './target-fingerprint.util.js';

const probe = (over: Partial<ProbedTarget> = {}): ProbedTarget => ({
  found: true,
  origin: 'https://seller.example.com',
  url: 'https://seller.example.com/leads/42?tab=1',
  role: 'button',
  name: '  Send   quote ',
  formFields: ['price', 'qty'],
  formValues: { qty: '10' },
  fp: 'fp1',
  snap: 'snap1',
  screenshotId: 'shot-1',
  ref: 'r12',
  ...over,
});

describe('target-fingerprint.util (§7a)', () => {
  const approved = fingerprintFromProbe(probe(), { price: '450' });

  it('stores origin + path + role + name + form fields + values', () => {
    expect(approved).toEqual({
      origin: 'https://seller.example.com',
      path: '/leads/42',
      url: 'https://seller.example.com/leads/42?tab=1',
      role: 'button',
      name: 'send quote',
      formFields: ['price', 'qty'],
      formValues: { qty: '10' },
      values: { price: '450' },
    });
    expect(fingerprintHash(approved)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('page reloaded but the same → run', () => {
    const step = reconcileFirst(approved, probe({ fp: 'fp2', snap: 'snap2', ref: 'r99' }), { price: '450' });
    expect(step.action).toBe('run');
  });

  it('button moved (fp changed, same role+name) → run with the fresh probe', () => {
    const step = reconcileFirst(approved, probe({ fp: 'moved' }), { price: '450' });
    expect(step).toMatchObject({ action: 'run' });
  });

  it('button removed → refind by role and name, then rehold when not found', () => {
    const first = reconcileFirst(approved, { found: false });
    expect(first).toEqual({
      action: 'refind',
      url: 'https://seller.example.com/leads/42?tab=1',
      role: 'button',
      name: 'send quote',
      diffs: ['gone'],
    });
    const second = reconcileAfterRefind(approved, { found: false });
    expect(second).toEqual({ action: 'rehold', diffs: ['gone'], probe: null });
  });

  it('found again after reload with the same role+name → run', () => {
    expect(reconcileFirst(approved, probe({ name: 'Cancel' })).action).toBe('refind');
    expect(reconcileAfterRefind(approved, probe({ ref: 'r5' }), { price: '450' }).action).toBe('run');
  });

  it('a different form at the same URL → no click, rehold', () => {
    const other = probe({ formFields: ['price', 'qty', 'coupon'] });
    expect(diffTarget(approved, other)).toEqual(['form_fields']);
    expect(reconcileAfterRefind(approved, other).action).toBe('rehold');
    const otherValues = probe({ formValues: { qty: '99' } });
    expect(diffTarget(approved, otherValues)).toEqual(['form_values']);
    expect(reconcileAfterRefind(approved, otherValues).action).toBe('rehold');
  });

  it('different values to type are never the same step', () => {
    const step = reconcileFirst(approved, probe(), { price: '1' });
    expect(step).toMatchObject({ action: 'rehold', diffs: ['values'] });
  });

  it('the rehold request links the old hold and carries the fresh screenshot', () => {
    const r = reholdRequest({
      oldHoldId: 'hold-1',
      tool: 'browser_click',
      args: { tabId: 3, origin: 'https://seller.example.com', ref: 'r12', commit: true, fp: 'fp1', approvedHoldId: 'x' },
      diffs: ['gone'],
      probe: probe({ fp: 'fp9', snap: 'snap9', ref: 'r40', screenshotId: 'shot-9' }),
    });
    expect(r.supersedesHoldId).toBe('hold-1');
    expect(r.screenshotId).toBe('shot-9');
    expect(r.args).toMatchObject({ fp: 'fp9', snap: 'snap9', ref: 'r40', screenshotId: 'shot-9', commit: true });
    expect(r.args.approvedHoldId).toBeUndefined();
    expect((r.args.target as { name: string }).name).toBe('send quote');
  });
});

describe('probe seal (the card and the approved step use what the server saw)', () => {
  const secret = 'k'.repeat(64);
  const fields = () => ({
    snapshotId: 's1',
    ref: 'e4',
    fp: 'fp1',
    snap: 'snap1',
    screenshotId: 'shot-1',
    target: fingerprintFromProbe(probe(), { text: 'ABC Traders' }),
    commit: true,
  });

  it('a sealed call verifies for the same run and tool only', () => {
    const args = withSeal(secret, 'run-1', 'browser_click', fields());
    expect(sealedProbeOf(secret, 'run-1', 'browser_click', args)).toMatchObject({ fp: 'fp1', ref: 'e4', screenshotId: 'shot-1' });
    expect(sealedProbeOf(secret, 'run-2', 'browser_click', args)).toBeNull();
    expect(sealedProbeOf(secret, 'run-1', 'browser_type', args)).toBeNull();
    expect(sealedProbeOf('other'.repeat(13), 'run-1', 'browser_click', args)).toBeNull();
  });

  it('any field the model changes breaks the seal (target, values, screenshot, ref, fp)', () => {
    const args = withSeal(secret, 'run-1', 'browser_click', fields());
    const t = args.target as Record<string, unknown>;
    for (const forged of [
      { ...args, screenshotId: 'shot-0' },
      { ...args, ref: 'e9' },
      { ...args, fp: 'fp2' },
      { ...args, target: { ...t, name: 'save draft' } },
      { ...args, target: { ...t, values: { text: 'Other' } } },
      { ...args, target: { ...t, formValues: undefined } },
      { ...args, seal: undefined },
    ])
      expect(sealedProbeOf(secret, 'run-1', 'browser_click', forged)).toBeNull();
    // Fields outside the probe (commit, origin, the text itself) are not sealed: values are checked
    // against target.values at execution.
    expect(sealedProbeOf(secret, 'run-1', 'browser_click', { ...args, commit: true, origin: 'https://seller.example.com' })).not.toBeNull();
  });

  it('no secret: nothing is ever sealed', () => {
    const args = withSeal(null, 'run-1', 'browser_click', fields());
    expect(args.seal).toBeUndefined();
    expect(sealedProbeOf(null, 'run-1', 'browser_click', { ...args, seal: 'a'.repeat(64) })).toBeNull();
  });
});
