import {
  planGoLive,
  type PlanBlock,
  type PlanSlip,
  type PlanStep,
} from './golive.util.js';

const steps: PlanStep[] = [
  {
    key: 'gantry',
    seq: 10,
    formIds: ['f-gantry'],
    active: true,
    nextRules: [
      { when: { field: 'next_action', value: 'Tenex' }, go: 'tenex' },
      { when: { field: 'next_action', value: 'Cutting' }, go: 'cutting' },
      { when: null, go: 'tenex' },
    ],
  },
  {
    key: 'tenex',
    seq: 20,
    formIds: ['f-tenex'],
    active: true,
    nextRules: [{ when: null, go: 'dressing' }],
  },
  {
    key: 'dressing',
    seq: 40,
    formIds: ['f-dress'],
    active: true,
    nextRules: [{ when: null, go: 'cutting' }],
  },
  {
    key: 'cutting',
    seq: 50,
    formIds: ['f-blade'],
    active: true,
    nextRules: [{ when: null, go: 'polish' }],
  },
  {
    key: 'polish',
    seq: 60,
    formIds: ['f-polish'],
    active: true,
    nextRules: [{ when: null, go: 'challan' }],
  },
  {
    key: 'challan',
    seq: 70,
    formIds: ['f-challan'],
    active: true,
    nextRules: [
      { when: { field: 'destination', value: 'Customer' }, go: 'dispatch' },
      { when: { field: 'destination', value: 'Dusri factory' }, go: '@stop' },
      { when: null, go: 'dispatch' },
    ],
  },
  {
    key: 'dispatch',
    seq: 80,
    formIds: ['f-dispatch'],
    active: true,
    nextRules: [{ when: null, go: '@end' }],
  },
];

const now = new Date('2026-10-14T05:00:00.000Z');
const daysAgo = (n: number) => new Date(now.getTime() - n * 86400000);
const block = (
  id: string,
  num: string,
  age: number,
  linked: string[] | null = null,
): PlanBlock => ({
  id,
  key: num.toLowerCase(),
  blockNumber: num,
  createdAt: daysAgo(age),
  linkedSubmissionIds: linked,
});
const slip = (
  id: string,
  formId: string,
  blockId: string,
  age: number,
  payload: Record<string, unknown> = {},
): PlanSlip => ({
  id,
  formId,
  createdAt: daysAgo(age),
  payload,
  refs: { submissionIds: [blockId], keys: [] },
});

function plan(
  blocks: PlanBlock[],
  slips: PlanSlip[],
  opts: { existing?: string[]; staleDays?: number | null } = {},
) {
  const rows = planGoLive({
    steps,
    blocks,
    slips,
    existing: new Set(opts.existing ?? []),
    now,
    staleDays: opts.staleDays ?? null,
  });
  return new Map(rows.map((r) => [r.blockSubmissionId, r]));
}

describe('planGoLive', () => {
  it('a block with only its slip starts at the first step', () => {
    const r = plan([block('b1', '1/1', 2)], []).get('b1')!;
    expect(r).toMatchObject({
      status: 'start',
      nextStepKey: 'gantry',
      lastStepKey: null,
    });
  });

  it('the furthest step filled decides, routed by that slip (Gantry → Cutting)', () => {
    const r = plan(
      [block('b1', '1/1', 9)],
      [slip('s1', 'f-gantry', 'b1', 8, { next_action: 'Cutting' })],
    ).get('b1')!;
    expect(r).toMatchObject({
      status: 'continue',
      lastStepKey: 'gantry',
      nextStepKey: 'cutting',
    });
  });

  it('later steps win over earlier ones even if filled first (data entered out of order)', () => {
    const r = plan(
      [block('b1', '1/1', 30)],
      [slip('s1', 'f-polish', 'b1', 10), slip('s2', 'f-tenex', 'b1', 5)],
    ).get('b1')!;
    expect(r).toMatchObject({ lastStepKey: 'polish', nextStepKey: 'challan' });
  });

  it('dispatched → done; another factory → stopped', () => {
    const rows = plan(
      [block('b1', '1/1', 30), block('b2', '1/2', 30)],
      [
        slip('s1', 'f-dispatch', 'b1', 2),
        slip('s2', 'f-challan', 'b2', 3, { destination: 'Dusri factory' }),
      ],
    );
    expect(rows.get('b1')!.status).toBe('done');
    expect(rows.get('b2')!.status).toBe('stopped');
  });

  it('a split block hands over to its pieces; a piece with no slip starts after Dressing', () => {
    const rows = plan(
      [
        block('p', '9/1', 20),
        block('c1', '9/1-A', 5, ['p', 'sd']),
        block('c2', '9/1-B', 5, ['p', 'sd']),
      ],
      [slip('sd', 'f-dress', 'p', 5), slip('sc', 'f-blade', 'c1', 1)],
    );
    expect(rows.get('p')!.status).toBe('split');
    expect(rows.get('c1')).toMatchObject({
      status: 'continue',
      lastStepKey: 'cutting',
      nextStepKey: 'polish',
      parentBlockId: 'p',
    });
    expect(rows.get('c2')).toMatchObject({
      status: 'continue',
      lastStepKey: 'dressing',
      nextStepKey: 'cutting',
    });
  });

  it('marks long-quiet blocks stale only when asked', () => {
    const blocks = [block('b1', '1/1', 120)];
    expect(plan(blocks, []).get('b1')!.status).toBe('start');
    expect(plan(blocks, [], { staleDays: 60 }).get('b1')!).toMatchObject({
      status: 'stale',
      nextStepKey: 'gantry',
    });
  });

  it('matches by block number when the slip has no link, but not when the number repeats', () => {
    const bySlipKey = (s: PlanSlip): PlanSlip => ({
      ...s,
      refs: { submissionIds: [], keys: ['1/1'] },
    });
    const one = plan(
      [block('b1', '1/1', 9)],
      [bySlipKey(slip('s1', 'f-tenex', 'x', 1))],
    ).get('b1')!;
    expect(one.lastStepKey).toBe('tenex');
    const dup = plan(
      [block('b1', '1/1', 9), block('b2', '1/1', 8)],
      [bySlipKey(slip('s1', 'f-tenex', 'x', 1))],
    );
    expect(dup.get('b1')!.lastStepKey).toBeNull();
  });

  it('skips over inactive steps like the engine', () => {
    const off = steps.map((s) =>
      s.key === 'dressing' ? { ...s, active: false } : s,
    );
    const rows = planGoLive({
      steps: off,
      blocks: [block('b1', '1/1', 9)],
      slips: [slip('s1', 'f-tenex', 'b1', 1)],
      existing: new Set(),
      now,
      staleDays: null,
    });
    expect(rows[0].nextStepKey).toBe('cutting');
  });

  it('leaves blocks the engine already follows alone', () => {
    expect(
      plan([block('b1', '1/1', 2)], [], { existing: ['b1'] }).get('b1')!.status,
    ).toBe('has_chain');
  });
});
