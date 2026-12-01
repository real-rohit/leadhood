import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { eq } from 'drizzle-orm';
import * as schema from '../../../core/database/schema/index.js';
import {
  mcpCallContextFor,
  runWithMcpCallContext,
  withApprovedHold,
} from '../../mcp/mcp-call-context.js';
import { AiEmployeesV2FlagService } from '../ai-employees-v2-flag.service.js';
import type { PolicyActor, PolicyDecision } from '../contracts.js';
import { argsHashOf } from '../journal/journal-chain.util.js';
import { JournalService } from '../journal/journal.service.js';
import { PolicyGateService } from './policy-gate.service.js';

// Needs a DB with migration 0306 (AI_EMPLOYEES_TEST_DATABASE_URL, e.g. the local one on :5433).
// Writes only its own two test orgs (removed at the end; journal rows removed with the switch on).
const url = process.env.AI_EMPLOYEES_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;
// Real database round trips: the default 5 s is too short on a busy laptop or CI runner.
jest.setTimeout(60_000);

describeDb('AI Employees v2 policy gate (database)', () => {
  const client = postgres(url || '', { max: 4 });
  const db = drizzle(client, { schema });
  const database = { db } as any;
  const journal = new JournalService(database);
  const holds = {
    create: jest.fn(async (_req: any) => ({
      holdId: randomUUID(),
      approverIds: [],
      expiresAt: new Date(),
    })),
    decide: jest.fn(),
    markExecuted: jest.fn(),
  };
  const sendGuard = {
    check: jest.fn(async (_input: any, _opts?: any) => ({
      outcome: 'allow' as const,
    })),
  };
  const gate = new PolicyGateService(
    database,
    new AiEmployeesV2FlagService(database),
    journal,
    holds as any,
    sendGuard as any,
  );

  const org = randomUUID();
  const orgOff = randomUUID();
  const sponsor = randomUUID();
  const other = randomUUID();
  const emp = randomUUID();
  const empOff = randomUUID();
  let run = randomUUID();
  let leadMine = '';
  let leadOther = '';
  let step = 0;

  const actor = (
    over: Partial<PolicyActor['employee']> = {},
    employeeId = emp,
    organizationId = org,
  ): PolicyActor => ({
    organizationId,
    userId: sponsor,
    role: 'owner',
    scopes: ['*'],
    kind: 'ai_employee',
    employee: {
      id: employeeId,
      runId: run,
      stepNo: ++step,
      depth: 0,
      profile: 'trusted',
      ...over,
    },
  });
  const check = (
    a: PolicyActor,
    tool: string,
    args: Record<string, unknown> = {},
  ) =>
    runWithMcpCallContext(mcpCallContextFor(a as any, tool), () =>
      gate.check(a, tool, args),
    );
  const reason = (d: PolicyDecision) =>
    d.outcome === 'allow' ? 'allow' : d.reason.kind;
  const grant = (
    tier: number,
    mode: string,
    extra: Record<string, unknown> = {},
  ) =>
    db.insert(schema.aiEmployeeGrants).values({
      organizationId: org,
      employeeId: emp,
      tier,
      mode,
      ...extra,
    });
  const lastJournal = async () =>
    (
      await client`SELECT kind, tool, tier, result FROM ai_employee_journal WHERE employee_id = ${emp} ORDER BY seq DESC LIMIT 1`
    )[0];

  beforeAll(async () => {
    await client`INSERT INTO organizations (id, slug) VALUES (${org}, ${'v2gate-' + org}), (${orgOff}, ${'v2gate-off-' + orgOff})`;
    await db
      .update(schema.organizations)
      .set({ settings: { enabledModules: { aiEmployeesV2: true } } })
      .where(eq(schema.organizations.id, org));
    await db.insert(schema.users).values([
      {
        id: sponsor,
        email: `v2gate-${sponsor}@test.invalid`,
        passwordHash: 'x',
        name: 'Sponsor',
      },
      {
        id: other,
        email: `v2gate-${other}@test.invalid`,
        passwordHash: 'x',
        name: 'Other',
      },
    ] as any);
    const employee = (id: string, organizationId: string) => ({
      id,
      organizationId,
      name: 'Riya',
      createdBy: sponsor,
      phase: 'live',
      preset: 'assistant',
      sponsorUserId: sponsor,
      watches: { userIds: [sponsor], teamIds: [] },
    });
    await db
      .insert(schema.aiEmployees)
      .values([employee(emp, org), employee(empOff, orgOff)] as any);
    await db.insert(schema.aiEmployeeRuns).values({
      id: run,
      organizationId: org,
      employeeId: emp,
      dutyKind: 'test',
    });
    const [a] = await db
      .insert(schema.leads)
      .values({
        organizationId: org,
        name: 'Mine',
        phone: '9811100001',
        assignedUserId: sponsor,
      } as any)
      .returning({ id: schema.leads.id });
    const [b] = await db
      .insert(schema.leads)
      .values({
        organizationId: org,
        name: 'Other',
        phone: '9811100002',
        assignedUserId: other,
      } as any)
      .returning({ id: schema.leads.id });
    leadMine = a.id;
    leadOther = b.id;
    await grant(0, 'auto');
    await grant(1, 'auto');
    await grant(3, 'ask');
    await grant(7, 'auto', { source: 'always_allow' });
    await grant(4, 'auto');
  });

  afterAll(async () => {
    await client.begin(async (tx) => {
      await tx`SET LOCAL app.journal_maint = 'on'`;
      await tx`DELETE FROM ai_employee_journal WHERE organization_id IN (${org}, ${orgOff})`;
    });
    await client`DELETE FROM ai_employee_read_log WHERE organization_id IN (${org}, ${orgOff})`;
    await client`DELETE FROM organizations WHERE id IN (${org}, ${orgOff})`;
    await client`DELETE FROM users WHERE id IN (${sponsor}, ${other})`;
    await client.end();
  });

  it('lets every non-employee caller through without a lookup', async () => {
    const spy = jest.spyOn(db, 'select');
    for (const kind of [
      'human',
      'assistant',
      'webmcp',
      'mcp_key',
      'dashboard',
    ] as const) {
      const d = await gate.check(
        {
          organizationId: org,
          userId: sponsor,
          role: 'owner',
          scopes: ['*'],
          kind,
        },
        'delete_lead',
        {},
      );
      expect(d.outcome).toBe('allow');
    }
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it('fails closed when the org has aiEmployeesV2 off', async () => {
    expect(
      reason(
        await check(actor({}, empOff, orgOff), 'add_lead_note', {
          leadId: leadMine,
        }),
      ),
    ).toBe('locked.module_off');
  });

  it('denies untiered and T8 tools, and journals the deny', async () => {
    expect(reason(await check(actor(), 'not_a_real_tool'))).toBe(
      'refusal.untiered_tool',
    );
    expect(
      reason(
        await check(actor(), 'remove_member', {
          userId: other,
        }),
      ),
    ).toBe('refusal.never_tool');
    expect(await lastJournal()).toMatchObject({
      kind: 'deny',
      tool: 'remove_member',
      tier: 8,
    });
  });

  it('runs a T1 write on Auto, journals it and claims the step; a re-sent call is refused', async () => {
    const a = actor();
    const d = await check(a, 'add_lead_note', {
      leadId: leadMine,
      content: 'Called, will visit',
    });
    expect(d.outcome).toBe('allow');
    expect(await lastJournal()).toMatchObject({
      kind: 'write',
      tool: 'add_lead_note',
      tier: 1,
    });
    const steps =
      await client`SELECT status, tier FROM ai_employee_run_steps WHERE run_id = ${run} AND step_no = ${a.employee!.stepNo}`;
    expect(steps).toEqual([{ status: 'claimed', tier: 1 }]);
    expect(
      reason(
        await check(a, 'add_lead_note', { leadId: leadMine, content: 'again' }),
      ),
    ).toBe('refusal.duplicate_step');
  });

  it('logs a T0 read to the read log, not the chain', async () => {
    const before = (
      await client`SELECT count(*)::int AS n FROM ai_employee_journal WHERE employee_id = ${emp}`
    )[0].n;
    expect(
      (await check(actor(), 'search_leads', { query: 'marble' })).outcome,
    ).toBe('allow');
    const after = (
      await client`SELECT count(*)::int AS n FROM ai_employee_journal WHERE employee_id = ${emp}`
    )[0].n;
    expect(after).toBe(before);
    const reads =
      await client`SELECT tool FROM ai_employee_read_log WHERE employee_id = ${emp}`;
    expect(reads.map((r) => r.tool)).toContain('search_leads');
  });

  it('denies a tier with no grant', async () => {
    expect(
      reason(
        await check(actor(), 'assign_lead', {
          leadId: leadMine,
          userId: sponsor,
        }),
      ),
    ).toBe('refusal.no_grant');
  });

  it('holds a customer send on Ask (WS2 guard is asked first)', async () => {
    sendGuard.check.mockClear();
    const d = await check(actor(), 'send_message', {
      leadId: leadMine,
      content: 'Namaste',
    });
    expect(d.outcome).toBe('hold');
    expect(sendGuard.check).toHaveBeenCalledWith(
      expect.objectContaining({
        actorKind: 'ai_employee',
        tool: 'send_message',
        channel: 'whatsapp',
      }),
      { count: false },
    );
    expect(await lastJournal()).toMatchObject({
      kind: 'hold',
      tool: 'send_message',
    });
  });

  it('a guard deny wins over the grant', async () => {
    sendGuard.check.mockResolvedValueOnce({
      outcome: 'deny',
      reason: { kind: 'refusal.dont_disturb', params: {} },
    } as any);
    expect(
      reason(
        await check(actor(), 'send_message', {
          leadId: leadMine,
          content: 'x',
        }),
      ),
    ).toBe('refusal.dont_disturb');
  });

  it('never remembers T7: an always-allow grant does not count, and an owner Auto grant is still a hold', async () => {
    expect(
      reason(
        await check(actor(), 'update_lead_stage', {
          stageId: randomUUID(),
          name: 'Hot',
        }),
      ),
    ).toBe('refusal.no_grant');
    await grant(7, 'auto', { source: 'owner' });
    expect(
      reason(
        await check(actor(), 'update_lead_stage', {
          stageId: randomUUID(),
          name: 'Hot',
        }),
      ),
    ).toBe('hold.control_setting');
  });

  it('holds a T4 call even on an Auto grant', async () => {
    expect(
      (await check(actor(), 'create_catalog', { name: 'Diwali' })).outcome,
    ).toBe('hold');
  });

  it('holds a write on a lead outside the people it looks after; denies the read', async () => {
    const d = await check(actor(), 'add_lead_note', {
      leadId: leadOther,
      content: 'x',
    });
    expect(reason(d)).toBe('hold.out_of_scope_lead');
    expect(
      reason(await check(actor(), 'get_lead', { leadId: leadOther })),
    ).toBe('refusal.out_of_scope');
  });

  it('a customer-woken (tainted) run gets no T4-T7 and no bulk, and its T3 is Ask', async () => {
    const t = { profile: 'customer_woken' as const };
    expect(reason(await check(actor(t), 'create_catalog', { name: 'x' }))).toBe(
      'refusal.tainted_run',
    );
    expect(
      reason(
        await check(actor(t), 'tag_not_on_whatsapp', { leadIds: [leadMine] }),
      ),
    ).toBe('refusal.tainted_run');
  });

  it('a taint tool marks the run tainted', async () => {
    expect(
      (await check(actor(), 'get_messages', { conversationId: randomUUID() }))
        .outcome,
    ).toBe('allow');
    const [r] =
      await client`SELECT tainted_at FROM ai_employee_runs WHERE id = ${run}`;
    expect(r.tainted_at).not.toBeNull();
    // Later in the same run a mass send is refused.
    expect(reason(await check(actor(), 'create_catalog', { name: 'x' }))).toBe(
      'refusal.tainted_run',
    );
    run = randomUUID();
    await db.insert(schema.aiEmployeeRuns).values({
      id: run,
      organizationId: org,
      employeeId: emp,
      dutyKind: 'test',
    });
  });

  it('stops at the daily cap counted from the journal', async () => {
    await db.insert(schema.aiEmployeeGrants).values({
      organizationId: org,
      employeeId: emp,
      tier: 1,
      tool: 'create_task',
      mode: 'auto',
      limits: { perDay: 1 },
    });
    expect(
      (
        await check(actor(), 'create_task', {
          title: 'Visit',
          leadId: leadMine,
        })
      ).outcome,
    ).toBe('allow');
    expect(
      reason(
        await check(actor(), 'create_task', {
          title: 'Visit 2',
          leadId: leadMine,
        }),
      ),
    ).toBe('refusal.daily_cap');
  });

  it('a nested call inherits the outer step and may not climb tiers', async () => {
    const a = actor();
    const decisions = await runWithMcpCallContext(
      mcpCallContextFor(a as any, 'add_lead_note'),
      async () => [
        await check(a, 'update_task', { taskId: randomUUID() }),
        await check(a, 'send_message', { leadId: leadMine, content: 'x' }),
      ],
    );
    expect(decisions.map(reason)).toEqual([
      'allow',
      'refusal.nested_higher_tier',
    ]);
  });

  it('runs a send whose hold a person approved (flipped to executed) with the same args', async () => {
    const args = { leadId: leadMine, content: 'Approved text' };
    const [h] = await db
      .insert(schema.aiEmployeeHolds)
      .values({
        organizationId: org,
        employeeId: emp,
        tool: 'send_message',
        tier: 3,
        args,
        argsHash: argsHashOf(args),
        status: 'executed',
        executedAt: new Date(),
        expiresAt: new Date(Date.now() + 3600_000),
      } as any)
      .returning({ id: schema.aiEmployeeHolds.id });
    const a = actor();
    const ok = await withApprovedHold(h.id, () =>
      check(a, 'send_message', args),
    );
    expect(ok.outcome).toBe('allow');
    // Different text than the approved card: held again.
    const changed = await withApprovedHold(h.id, () =>
      check(actor(), 'send_message', { ...args, content: 'Other text' }),
    );
    expect(changed.outcome).toBe('hold');
  });

  it('shadow records "would do" for writes and still allows reads', async () => {
    await client`UPDATE ai_employees SET phase = 'shadow' WHERE id = ${emp}`;
    const d = await check(actor(), 'add_lead_note', {
      leadId: leadMine,
      content: 'x',
    });
    expect(reason(d)).toBe('diary.would_do');
    expect(d.outcome !== 'allow' && d.journal?.shadow).toBe(true);
    expect(await lastJournal()).toMatchObject({ kind: 'would_do' });
    expect((await check(actor(), 'search_leads', { query: 'x' })).outcome).toBe(
      'allow',
    );
    await client`UPDATE ai_employees SET phase = 'live' WHERE id = ${emp}`;
  });

  it('P4: a customer 1:1 send on an Auto grant is still held, with the text on the card', async () => {
    run = randomUUID();
    await db.insert(schema.aiEmployeeRuns).values({
      id: run,
      organizationId: org,
      employeeId: emp,
      dutyKind: 'test',
    });
    await grant(3, 'auto', { tool: 'send_message', source: 'owner' });
    const d = await check(actor(), 'send_message', {
      leadId: leadMine,
      content: 'Namaste, kal visit?',
    });
    expect(reason(d)).toBe('hold.free_text');
    const req = holds.create.mock.calls[holds.create.mock.calls.length - 1][0];
    expect(req.preview).toMatchObject({
      kind: 'hold.customer_send',
      params: {
        leadName: 'Mine',
        channel: 'whatsapp',
        text: 'Namaste, kal visit?',
      },
    });
    // create_followup stays Auto (D3) in an untainted run.
    await grant(3, 'auto', { tool: 'create_followup', source: 'preset' });
    expect(
      (
        await check(actor(), 'create_followup', {
          leadId: leadMine,
          dueAt: new Date(Date.now() + 86_400_000).toISOString(),
        })
      ).outcome,
    ).toBe('allow');
  });

  it('"Always allow like this" covers only the approved template and lead (WS7 bug 1)', async () => {
    await grant(3, 'auto', {
      tool: 'send_whatsapp_template',
      source: 'always_allow',
      limits: { templateIds: ['tpl-visit'], leadIds: [leadMine] },
      expiresAt: new Date(Date.now() + 86_400_000),
    });
    expect(
      (
        await check(actor(), 'send_whatsapp_template', {
          leadId: leadMine,
          templateId: 'tpl-visit',
        })
      ).outcome,
    ).toBe('allow');
    expect(
      (
        await check(actor(), 'send_whatsapp_template', {
          leadId: leadMine,
          templateId: 'tpl-price-list',
        })
      ).outcome,
    ).toBe('hold');
    const [b] = await db
      .insert(schema.leads)
      .values({
        organizationId: org,
        name: 'Mine 2',
        phone: '9811100003',
        assignedUserId: sponsor,
      } as any)
      .returning({ id: schema.leads.id });
    expect(
      (
        await check(actor(), 'send_whatsapp_template', {
          leadId: b.id,
          templateId: 'tpl-visit',
        })
      ).outcome,
    ).toBe('hold');
    // T2: an always-allow assign_lead {A -> sponsor} does not cover {A -> other}.
    await grant(2, 'auto', {
      tool: 'assign_lead',
      source: 'always_allow',
      limits: { argBounds: { leadId: leadMine, userId: sponsor } },
      expiresAt: new Date(Date.now() + 86_400_000),
    });
    expect(
      (
        await check(actor(), 'assign_lead', {
          leadId: leadMine,
          userId: sponsor,
        })
      ).outcome,
    ).toBe('allow');
    expect(
      (await check(actor(), 'assign_lead', { leadId: leadMine, userId: other }))
        .outcome,
    ).not.toBe('allow');
  });

  it('a customer-woken run reads and writes only the waking lead (WS7 bug 2)', async () => {
    const [b] = await db
      .insert(schema.leads)
      .values({
        organizationId: org,
        name: 'Watched B',
        phone: '9811100004',
        assignedUserId: sponsor,
      } as any)
      .returning({ id: schema.leads.id });
    run = randomUUID();
    await db.insert(schema.aiEmployeeRuns).values({
      id: run,
      organizationId: org,
      employeeId: emp,
      dutyKind: 'test',
      profile: 'customer_woken',
      checkpoint: { leadId: leadMine },
    });
    expect(
      (await check(actor(), 'get_lead', { leadId: leadMine })).outcome,
    ).toBe('allow');
    expect(reason(await check(actor(), 'get_lead', { leadId: b.id }))).toBe(
      'refusal.out_of_scope',
    );
    expect(
      reason(await check(actor(), 'get_lead_timeline', { leadId: b.id })),
    ).toBe('refusal.out_of_scope');
    expect(
      reason(
        await check(actor(), 'add_lead_note', { leadId: b.id, content: 'x' }),
      ),
    ).toBe('refusal.out_of_scope');
    expect(
      reason(await check(actor(), 'search_leads', { query: 'marble' })),
    ).toBe('refusal.out_of_scope');
    expect(
      (await check(actor(), 'search_products', { query: 'marble' })).outcome,
    ).toBe('allow');
    expect(
      (
        await check(actor(), 'add_lead_note', {
          leadId: leadMine,
          content: 'Asked for rate',
        })
      ).outcome,
    ).toBe('allow');
    run = randomUUID();
    await db.insert(schema.aiEmployeeRuns).values({
      id: run,
      organizationId: org,
      employeeId: emp,
      dutyKind: 'test',
    });
  });

  it('P5: a small proforma runs on Auto; over ₹5,000 or over the discount is held', async () => {
    await grant(5, 'auto', { source: 'owner' });
    await client`INSERT INTO negotiation_rules (organization_id, auto_approval_discount_percent, max_discount_percent) VALUES (${org}, 5, 10)`;
    const small = {
      leadId: leadMine,
      data: { items: [{ qty: 10, rate: 200, taxRatePct: 18 }] },
    };
    expect((await check(actor(), 'create_proforma', small)).outcome).toBe(
      'allow',
    );
    const big = {
      leadId: leadMine,
      data: { items: [{ qty: 100, rate: 200 }] },
    };
    expect(reason(await check(actor(), 'create_proforma', big))).toBe(
      'hold.over_ceiling',
    );
    const discounted = {
      leadId: leadMine,
      data: { items: [{ qty: 1, rate: 100, discountPct: 8, taxRatePct: 0 }] },
    };
    expect(reason(await check(actor(), 'create_proforma', discounted))).toBe(
      'hold.over_ceiling',
    );
    expect(
      reason(await check(actor(), 'create_proforma', { leadId: leadMine })),
    ).toBe('hold.over_ceiling');
    // Real spend is Ask whatever the grant says.
    expect(
      reason(
        await check(actor(), 'social_boost_post', {
          postId: randomUUID(),
          budgetInr: 100,
        }),
      ),
    ).toBe('hold.real_spend');
  });

  it('P5: "Act like me" works only while the sponsor is the owner', async () => {
    await client`UPDATE ai_employees SET preset = 'act_like_me' WHERE id = ${emp}`;
    expect(
      reason(
        await check(actor(), 'add_lead_note', {
          leadId: leadMine,
          content: 'x',
        }),
      ),
    ).toBe('locked.owner_only');
    await client`INSERT INTO organization_memberships (organization_id, user_id, role) VALUES (${org}, ${sponsor}, 'owner')`;
    expect(
      (
        await check(actor(), 'add_lead_note', {
          leadId: leadMine,
          content: 'y',
        })
      ).outcome,
    ).toBe('allow');
    // T8 stays denied and T7 stays a hold.
    expect(
      reason(
        await check(actor(), 'approve_request', {
          userId: other,
          role: 'owner',
        }),
      ),
    ).toBe('refusal.never_tool');
    await client`UPDATE ai_employees SET preset = 'assistant' WHERE id = ${emp}`;
  });

  it('P5: a T3 promotion grant sends on Auto; a tainted run still holds it', async () => {
    await grant(3, 'auto', {
      tool: 'send_product_message',
      source: 'promotion',
    });
    expect(
      (
        await check(actor(), 'send_product_message', {
          leadId: leadMine,
          productId: randomUUID(),
        })
      ).outcome,
    ).toBe('allow');
    expect(
      (
        await check(
          actor({ profile: 'customer_woken' }),
          'send_product_message',
          { leadId: leadMine, productId: randomUUID() },
        )
      ).outcome,
    ).not.toBe('allow');
  });

  it('the send guard counts a T3 send only when it runs, not when it becomes a hold (WS7 intro seam)', async () => {
    sendGuard.check.mockClear();
    const args = { leadId: leadMine, templateId: 'tpl-intro' };
    expect((await check(actor(), 'send_whatsapp_template', args)).outcome).toBe(
      'hold',
    );
    expect(sendGuard.check.mock.calls.at(-1)?.[1]).toEqual({ count: false });
    const [h] = await db
      .insert(schema.aiEmployeeHolds)
      .values({
        organizationId: org,
        employeeId: emp,
        tool: 'send_whatsapp_template',
        tier: 3,
        args,
        argsHash: argsHashOf(args),
        status: 'executed',
        executedAt: new Date(),
        expiresAt: new Date(Date.now() + 3600_000),
      } as any)
      .returning({ id: schema.aiEmployeeHolds.id });
    expect(
      (
        await withApprovedHold(h.id, () =>
          check(actor(), 'send_whatsapp_template', args),
        )
      ).outcome,
    ).toBe('allow');
    expect(sendGuard.check.mock.calls.at(-1)?.[1]).toEqual({ count: true });
  });

  it('refuses everything once stopped, and a caller that is not the sponsor', async () => {
    const notSponsor = { ...actor(), userId: other };
    expect(reason(await check(notSponsor, 'search_leads'))).toBe(
      'refusal.sponsor_missing',
    );
    await client`UPDATE ai_employees SET stopped_at = now() WHERE id = ${emp}`;
    expect(reason(await check(actor(), 'search_leads'))).toBe(
      'refusal.stopped',
    );
    expect(await journal.verifyChain(org, emp)).toBeNull();
  });
});
