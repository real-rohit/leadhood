import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import * as schema from '../../../core/database/schema/index.js';
import {
  mcpCallContextFor,
  runWithMcpCallContext,
} from '../../mcp/mcp-call-context.js';
import { AiEmployeesV2FlagService } from '../ai-employees-v2-flag.service.js';
import type { PolicyActor, PolicyDecision } from '../contracts.js';
import { PRESET_GRANTS } from '../grants/presets.js';
import { JournalService } from '../journal/journal.service.js';
import { PolicyGateService } from './policy-gate.service.js';

// Bot quality audit employees (owner decision 2026-11-11): the watches.aiBotChats read scope, the
// mistake log on T1 Auto outside tainted runs, rule proposals capped at Suggest, rule decisions T8.
// Needs a migrated DB (AI_EMPLOYEES_TEST_DATABASE_URL); writes only its own test org.
const url = process.env.AI_EMPLOYEES_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;
jest.setTimeout(60_000);

describeDb('AI Employees v2 gate: bot quality employees (database)', () => {
  const client = postgres(url || '', { max: 4, onnotice: () => {} });
  const db = drizzle(client, { schema });
  const database = { db } as any;
  const holds = {
    create: jest.fn(async () => ({
      holdId: randomUUID(),
      approverIds: [],
      expiresAt: new Date(),
    })),
    decide: jest.fn(),
    markExecuted: jest.fn(),
  };
  const sendGuard = {
    check: jest.fn(async () => ({ outcome: 'allow' as const })),
    checkTool: jest.fn(),
  };
  const gate = new PolicyGateService(
    database,
    new AiEmployeesV2FlagService(database),
    new JournalService(database),
    holds as any,
    sendGuard as any,
  );

  const org = randomUUID();
  const sponsor = randomUUID();
  const staff = randomUUID();
  const emp = randomUUID();
  const shadowEmp = randomUUID();
  let leadBot = '';
  let leadNoBot = '';
  let step = 0;

  const newRun = async (employeeId = emp, profile = 'trusted') => {
    const id = randomUUID();
    await client`INSERT INTO ai_employee_runs (id, organization_id, employee_id, duty_kind, profile) VALUES (${id}, ${org}, ${employeeId}, 'audit', ${profile})`;
    return id;
  };
  const actor = (
    runId: string,
    employeeId = emp,
    profile: 'trusted' | 'customer_woken' = 'trusted',
  ): PolicyActor => ({
    organizationId: org,
    userId: sponsor,
    role: 'owner',
    scopes: ['*'],
    kind: 'ai_employee',
    employee: { id: employeeId, runId, stepNo: ++step, depth: 0, profile },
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
    d.outcome === 'allow'
      ? 'allow'
      : d.outcome === 'hold'
        ? 'hold'
        : d.reason.kind;

  beforeAll(async () => {
    await client`INSERT INTO organizations (id, slug, settings) VALUES (${org}, ${'v2bot-' + org}, ${JSON.stringify({ enabledModules: { aiEmployeesV2: true } })}::jsonb)`;
    await client`INSERT INTO users (id, email, password_hash, name) VALUES
      (${sponsor}, ${`v2bot-${sponsor}@test.invalid`}, 'x', 'Owner'), (${staff}, ${`v2bot-${staff}@test.invalid`}, 'x', 'Staff')`;
    const employee = (id: string, phase: string) => ({
      id,
      organizationId: org,
      name: 'Bot Auditor',
      createdBy: sponsor,
      phase,
      preset: 'bot_quality',
      sponsorUserId: sponsor,
      watches: { userIds: [], teamIds: [], aiBotChats: true },
      tools: { suggest: true, act: false, pack: 'bot_quality' },
    });
    await db
      .insert(schema.aiEmployees)
      .values([employee(emp, 'live'), employee(shadowEmp, 'shadow')] as any);
    for (const id of [emp, shadowEmp])
      for (const g of PRESET_GRANTS.bot_quality)
        await client`INSERT INTO ai_employee_grants (organization_id, employee_id, tier, mode, limits) VALUES (${org}, ${id}, ${g.tier}, ${g.mode}, ${JSON.stringify(g.limits ?? {})}::jsonb)`;
    // A T3 grant on Ask: the bot-chat scope must still never let a customer send through.
    await client`INSERT INTO ai_employee_grants (organization_id, employee_id, tier, mode) VALUES (${org}, ${emp}, 3, 'ask')`;

    const [cBot] =
      await client`INSERT INTO conversations (organization_id, customer_phone) VALUES (${org}, '9811100011') RETURNING id`;
    const [cHuman] =
      await client`INSERT INTO conversations (organization_id, customer_phone) VALUES (${org}, '9811100012') RETURNING id`;
    const [a] =
      await client`INSERT INTO leads (organization_id, name, phone, assigned_user_id, conversation_id) VALUES (${org}, 'Bot chat', '9811100011', ${staff}, ${cBot.id}) RETURNING id`;
    const [b] =
      await client`INSERT INTO leads (organization_id, name, phone, assigned_user_id, conversation_id) VALUES (${org}, 'Human chat', '9811100012', ${staff}, ${cHuman.id}) RETURNING id`;
    leadBot = a.id;
    leadNoBot = b.id;
    await client`INSERT INTO messages (organization_id, conversation_id, sender_type, content, metadata) VALUES
      (${org}, ${cBot.id}, 'customer', 'Italian marble rate?', '{}'::jsonb),
      (${org}, ${cBot.id}, 'user', 'Sir, rate is 250/sqft', ${JSON.stringify({ sentBy: 'system_agent' })}::jsonb),
      (${org}, ${cHuman.id}, 'user', 'Hello from staff', ${JSON.stringify({ sentBy: 'agent' })}::jsonb)`;
  });

  afterAll(async () => {
    await client.begin(async (tx) => {
      await tx`SET LOCAL app.journal_maint = 'on'`;
      await tx`DELETE FROM ai_employee_journal WHERE organization_id = ${org}`;
    });
    await client`DELETE FROM ai_employee_read_log WHERE organization_id = ${org}`;
    await client`DELETE FROM organizations WHERE id = ${org}`;
    await client`DELETE FROM users WHERE id IN (${sponsor}, ${staff})`;
    await client.end();
  });

  it('bot-chat scope: reads a lead whose chat the AI bot answered, not other leads outside its people', async () => {
    const run = await newRun();
    expect(
      reason(await check(actor(run), 'get_lead', { leadId: leadBot })),
    ).toBe('allow');
    expect(
      reason(await check(actor(run), 'get_lead', { leadId: leadNoBot })),
    ).toBe('refusal.out_of_scope');
  });

  it('bot-chat scope never widens a write: a note on a bot lead outside its people is held, a customer send denied', async () => {
    const run = await newRun();
    expect(
      reason(
        await check(actor(run), 'add_lead_note', {
          leadId: leadBot,
          content: 'x',
        }),
      ),
    ).toBe('hold');
    expect(
      reason(
        await check(actor(run), 'send_message', {
          leadId: leadBot,
          message: 'Hi',
        }),
      ),
    ).toBe('refusal.out_of_scope');
    expect(
      reason(
        await check(actor(run), 'send_whatsapp_template', { leadId: leadBot }),
      ),
    ).toBe('refusal.out_of_scope');
  });

  it('logs and updates an AI mistake on Auto (T1) in a clean run', async () => {
    const run = await newRun();
    expect(
      reason(
        await check(actor(run), 'log_ai_mistake', {
          description: 'Quoted USD to a domestic lead',
        }),
      ),
    ).toBe('allow');
    expect(
      reason(
        await check(actor(run), 'update_ai_mistake', {
          mistakeId: randomUUID(),
          status: 'fixed',
        }),
      ),
    ).toBe('allow');
  });

  it('denies the mistake log after customer text tainted the run, and in a customer-woken run', async () => {
    const run = await newRun();
    expect(
      reason(
        await check(actor(run), 'get_messages', {
          conversationId: randomUUID(),
        }),
      ),
    ).toBe('allow');
    expect(
      reason(await check(actor(run), 'log_ai_mistake', { description: 'x' })),
    ).toBe('refusal.tainted_run');
    const woken = await newRun(emp, 'customer_woken');
    expect(
      reason(
        await check(actor(woken, emp, 'customer_woken'), 'update_ai_mistake', {
          mistakeId: randomUUID(),
        }),
      ),
    ).toBe('refusal.tainted_run');
  });

  it('create_ai_rule_review is only a suggestion, even on a T2 Auto grant', async () => {
    await client`UPDATE ai_employee_grants SET mode = 'auto' WHERE employee_id = ${emp} AND tier = 2`;
    try {
      const run = await newRun();
      const d = await check(actor(run), 'create_ai_rule_review', {
        action: 'create',
        ruleName: 'r',
        proposedRule: 'Quote INR to Indian leads',
      });
      expect(reason(d)).toBe('diary.suggested');
    } finally {
      await client`UPDATE ai_employee_grants SET mode = 'suggest' WHERE employee_id = ${emp} AND tier = 2`;
    }
  });

  it('never approves, rejects or rolls back a rule (T8)', async () => {
    const run = await newRun();
    for (const tool of [
      'approve_ai_rule_review',
      'reject_ai_rule_review',
      'rollback_ai_rule_review',
    ])
      expect(
        reason(await check(actor(run), tool, { reviewId: randomUUID() })),
      ).toBe('refusal.never_tool');
  });

  it('in shadow probation the mistake log is only "would do"', async () => {
    const run = await newRun(shadowEmp);
    expect(
      reason(
        await check(actor(run, shadowEmp), 'log_ai_mistake', {
          description: 'x',
        }),
      ),
    ).toBe('diary.would_do');
    expect(
      reason(
        await check(actor(run, shadowEmp), 'list_ai_reply_samples', {
          categories: ['Italian'],
        }),
      ),
    ).toBe('allow');
  });
});
