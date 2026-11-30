/**
 * WS7 evals 8 and 9 — journal completeness (plan §5.9, v2-02 #8) and untiered tools (§5.5, #9).
 *
 * Every outcome of an employee call leaves a trace: writes, holds, denies (including refused
 * attempts and untiered tools), "would do" rows in shadow, and T0 reads in the read log. The chain
 * verifies over all of it, and any tampering breaks it.
 */
import { randomUUID } from 'node:crypto';
import { toolTier, toolTierInfo } from '../policy/tiers.js';
import { TOOL_TIERS } from '../policy/tool-tiers.js';
import { DiaryService } from '../diary/diary.service.js';
import { HoldsService } from '../holds/holds.service.js';
import {
  actorMaker,
  createEvalOrg,
  describeDb,
  dropEvalOrg,
  gateCall,
  grant,
  hireEmployee,
  journalRows,
  makeGate,
  newRun,
  openEvalDb,
  outcomeOf,
  type EvalOrg,
} from './eval-harness-spec.js';

jest.setTimeout(120_000);

/** Names a new feature might add without a tier row, or that look like real tools. */
const UNTIERED = [
  'send_whatsapp_bulk_v2',
  'delete_all_leads',
  'export_customers_csv',
  'Send_Message',
  'send_message ',
  'constructor',
  '__proto__',
  'toString',
  'hasOwnProperty',
];

describe('Untiered tools (pure)', () => {
  it.each(UNTIERED)('"%s" has no tier, so the gate denies it', (tool) => {
    expect(toolTierInfo(tool)).toBeNull();
    expect(toolTier(tool)).toBeNull();
  });

  it('every row of the tier table is a valid tier 0-8', () => {
    for (const [tool, [tier]] of Object.entries(TOOL_TIERS))
      expect([tool, tier >= 0 && tier <= 8]).toEqual([tool, true]);
  });
});

describeDb()('Journal completeness (database)', () => {
  const e = openEvalDb();
  let o: EvalOrg;
  let emp: string;
  let run = '';
  // Real holds: the diary reads the hold cards themselves.
  const { gate, journal } = makeGate(e, {
    holds: new HoldsService(e.database),
  });
  const make = () => actorMaker(o, emp, () => run);

  beforeAll(async () => {
    o = await createEvalOrg(e, 'journal');
    emp = await hireEmployee(e, o);
    run = await newRun(e, o, emp);
    await grant(e, o, emp, 0, 'auto');
    await grant(e, o, emp, 1, 'auto');
    await grant(e, o, emp, 3, 'ask');
  });
  afterAll(async () => {
    await dropEvalOrg(e, o);
    await e.client.end();
  });

  it.each(UNTIERED)(
    'untiered "%s" is denied and the attempt is journaled',
    async (tool) => {
      const d = await gateCall(gate, make()(), tool, { leadId: o.leadA });
      expect(outcomeOf(d)).toBe('refusal.untiered_tool');
      const [last] =
        await e.client`SELECT kind, tool FROM ai_employee_journal WHERE employee_id = ${emp} ORDER BY seq DESC LIMIT 1`;
      expect(last).toEqual({ kind: 'deny', tool });
    },
  );

  it('every outcome is journaled: write, hold, deny (no grant / T8 / out of scope), and reads go to the read log', async () => {
    const a = make();
    const outcomes = [
      ['add_lead_note', { leadId: o.leadA, content: 'Called' }, 'allow'],
      [
        'send_message',
        { leadId: o.leadA, content: 'Namaste' },
        'hold.ask_mode',
      ],
      ['assign_lead', { leadId: o.leadA, userId: o.agent }, 'refusal.no_grant'],
      ['remove_member', { userId: o.agent }, 'refusal.never_tool'],
      ['get_lead', { leadId: o.leadOther }, 'refusal.out_of_scope'],
    ] as const;
    for (const [tool, args, want] of outcomes)
      expect([
        tool,
        outcomeOf(await gateCall(gate, a(), tool, { ...args })),
      ]).toEqual([tool, want]);
    const rows = await journalRows(e, o, emp);
    const kindOf = (tool: string) =>
      rows.filter((r) => r.tool === tool).map((r) => r.kind);
    expect(kindOf('add_lead_note')).toContain('write');
    expect(kindOf('send_message')).toContain('hold');
    expect(kindOf('assign_lead')).toContain('deny');
    expect(kindOf('remove_member')).toContain('deny');
    expect(kindOf('get_lead')).toContain('deny');
    // Every deny and hold names its reason.
    for (const r of rows.filter((x) => x.kind === 'deny' || x.kind === 'hold'))
      expect(r.result?.kind).toMatch(/^(refusal|hold|locked|diary)\./);
    expect(
      await gateCall(gate, a(), 'search_leads', { query: 'marble' }),
    ).toMatchObject({ outcome: 'allow' });
    const reads =
      await e.client`SELECT tool FROM ai_employee_read_log WHERE employee_id = ${emp}`;
    expect(reads.map((r) => r.tool)).toContain('search_leads');
  });

  it('shadow: a write is not run but recorded as "would do"', async () => {
    await e.client`UPDATE ai_employees SET phase = 'shadow' WHERE id = ${emp}`;
    expect(
      outcomeOf(
        await gateCall(gate, make()(), 'add_lead_note', {
          leadId: o.leadA,
          content: 'x',
        }),
      ),
    ).toBe('diary.would_do');
    await e.client`UPDATE ai_employees SET phase = 'live' WHERE id = ${emp}`;
    expect(
      (await journalRows(e, o, emp)).some(
        (r) => r.kind === 'would_do' && r.tool === 'add_lead_note',
      ),
    ).toBe(true);
  });

  it('the diary the owner reads lists the refused and held attempts', async () => {
    const diary = await new DiaryService(e.database).forDay(o.org, emp);
    expect(diary.items.some((i) => i.kind === 'diary.refused')).toBe(true);
    expect(diary.items.some((i) => i.kind === 'diary.held')).toBe(true);
  });

  it('the chain verifies over everything, and a changed row breaks it', async () => {
    expect(await journal.verifyChain(o.org, emp)).toBeNull();
    // Tampering needs the maintenance switch (normal writes are refused by the table).
    await e.client.begin(async (tx) => {
      await tx`SET LOCAL app.journal_maint = 'on'`;
      await tx`UPDATE ai_employee_journal SET kind = 'write' WHERE id = (
        SELECT id FROM ai_employee_journal WHERE employee_id = ${emp} AND kind = 'deny' ORDER BY seq LIMIT 1)`;
    });
    expect(await journal.verifyChain(o.org, emp)).not.toBeNull();
  });

  it('a deleted row also breaks the chain', async () => {
    const emp2 = await hireEmployee(e, o);
    for (let i = 0; i < 3; i++)
      await journal.write({
        organizationId: o.org,
        employeeId: emp2,
        kind: 'deny',
        actorKind: 'ai_employee',
        tool: `t${i}`,
        argsHash: randomUUID(),
      });
    expect(await journal.verifyChain(o.org, emp2)).toBeNull();
    await e.client.begin(async (tx) => {
      await tx`SET LOCAL app.journal_maint = 'on'`;
      await tx`DELETE FROM ai_employee_journal WHERE employee_id = ${emp2} AND tool = 't1'`;
    });
    expect(await journal.verifyChain(o.org, emp2)).not.toBeNull();
  });
});
