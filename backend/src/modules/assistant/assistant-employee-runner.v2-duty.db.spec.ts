import { randomUUID } from 'node:crypto';
import { EventEmitter2 } from '@nestjs/event-emitter';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import * as schema from '../../core/database/schema/index.js';
import { AiEmployeesV2FlagService } from '../ai-employees/ai-employees-v2-flag.service.js';
import { EmployeeBudgetService } from '../ai-employees/engine/employee-budget.service.js';
import { EnginePortsRegistry } from '../ai-employees/engine/engine-ports.js';
import { RUN_FINISHED_EVENT, RunEngineService } from '../ai-employees/engine/run-engine.service.js';
import { StaffCapsService } from '../ai-employees/engine/staff-caps.service.js';
import { PRESET_GRANTS } from '../ai-employees/grants/presets.js';
import { HOLD_CREATED_EVENT } from '../ai-employees/contracts.js';
import { HOLD_DECIDED_EVENT, HoldsService } from '../ai-employees/holds/holds.service.js';
import { JournalService } from '../ai-employees/journal/journal.service.js';
import { MemoryService } from '../ai-employees/memory/memory.service.js';
import { PolicyGateService } from '../ai-employees/policy/policy-gate.service.js';
import { WakeupsService } from '../ai-employees/wakeups/wakeups.service.js';
import { mcpCallContextFor, runWithMcpCallContext } from '../mcp/mcp-call-context.js';
import { policyBlockedToolResult } from '../mcp/mcp-tool.util.js';
import { AssistantEmployeeRunnerService } from './assistant-employee-runner.service.js';
import { AssistantEmployeesService } from './assistant-employees.service.js';
import { AssistantEmployeesStore } from './assistant-employees.store.js';
import { fakeContext, fakeRedis } from './assistant-employees.fixture.js';

// End to end for a v2 duty: runner → RunEngine → the runner's ports → a gate-first executor (as
// McpExecutorService does) → the real PolicyGateService and journal → the result in the boss thread.
// Needs a migrated DB (AI_EMPLOYEES_TEST_DATABASE_URL); writes only its own test org.
const url = process.env.AI_EMPLOYEES_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;
jest.setTimeout(60_000);

type Step = { text?: string; calls?: Array<{ name: string; args: Record<string, unknown> }> };

describeDb('AI Employees v2 duty runs on the engine (database)', () => {
  const sql = postgres(url || '', { max: 4, onnotice: () => {} });
  const db = drizzle(sql, { schema });
  const database = { db } as any;
  const org = randomUUID();
  const sponsor = randomUUID();

  function boot(script: Step[]) {
    const events = new EventEmitter2();
    const registry = new EnginePortsRegistry();
    const journal = new JournalService(database);
    const holds = new HoldsService(database, events, registry, journal);
    const flag = new AiEmployeesV2FlagService(database);
    const gate = new PolicyGateService(database, flag, journal, holds, { check: async () => ({ outcome: 'allow' }), checkTool: async () => ({ outcome: 'allow' }) } as any);
    const dispatched: string[] = [];
    // What McpExecutorService.call does for an AI employee: the gate first, the tool only on allow.
    const executor = {
      call: jest.fn(async (actor: any, tool: string, args: Record<string, unknown>) => {
        const policy = await runWithMcpCallContext(mcpCallContextFor(actor, tool), () => gate.check(actor, tool, args));
        if (policy && policy.outcome !== 'allow') return policyBlockedToolResult(policy, tool);
        dispatched.push(tool);
        return { isError: false, structuredContent: { ok: true, tool } };
      }),
    };
    const offered: string[][] = [];
    const aiCore = {
      generateForService: jest.fn(async (_org: string, _op: string, _messages: unknown, _system: string, opts: { tools?: Array<{ function: { name: string } }> }) => {
        offered.push((opts.tools ?? []).map((t) => t.function.name));
        const s = script.shift() ?? { text: 'Done.' };
        return { text: s.text ?? '', toolCalls: (s.calls ?? []).map((c, i) => ({ id: `c${offered.length}-${i}`, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) } })), usage: { totalTokens: 50 } };
      }),
    };
    const moduleRef = { get: (cls: { name: string }) => (cls.name === 'AiCoreService' ? aiCore : executor) };
    const engineRedis = fakeRedis();
    const queue = { add: jest.fn(async () => ({})), remove: jest.fn(async () => 1) };
    const engine = new RunEngineService(
      database,
      engineRedis as any,
      queue as any,
      holds,
      flag,
      registry,
      new EmployeeBudgetService(database),
      new WakeupsService(database, gate, journal),
      new MemoryService(database),
      new StaffCapsService(database),
      journal,
      { isOnline: async () => false } as any,
      events,
    );
    const context = { ...fakeContext(), members: jest.fn(async () => [{ userId: sponsor, name: 'Owner', role: 'owner', aiAgent: true, reportsToUserId: null, blocked: false }]) };
    const store = new AssistantEmployeesStore(database);
    const redis = fakeRedis();
    const employees = new AssistantEmployeesService(database, store, context as any, redis as any);
    const fcm = { sendToUser: jest.fn(async () => ({ sent: 1, failed: 0 })) };
    const runner = new AssistantEmployeeRunnerService(
      database,
      store,
      employees,
      context as any,
      redis as any,
      moduleRef as any,
      holds,
      fcm as any,
      undefined,
      journal,
      flag,
      undefined,
      registry,
      engine,
    );
    runner.registerEnginePorts();
    runner.chatWaitMs = 50;
    const delivered: Promise<void>[] = [];
    events.on(RUN_FINISHED_EVENT, (e) => delivered.push(runner.onEngineRunFinished(e)));
    events.on(HOLD_CREATED_EVENT, (e) => delivered.push(runner.onHoldCreated(e)));
    events.on(HOLD_DECIDED_EVENT, (e) => delivered.push(engine.onHoldDecided(e)));
    return { runner, engine, store, executor, aiCore, offered, dispatched, delivered, queue };
  }

  const hire = async (phase: 'shadow' | 'live') => {
    const [e] = await db
      .insert(schema.aiEmployees)
      .values({
        organizationId: org,
        name: phase === 'live' ? 'Bot Auditor' : 'Fix Verifier',
        createdBy: sponsor,
        sponsorUserId: sponsor,
        reportsTo: [sponsor],
        phase,
        preset: 'bot_quality',
        template: 'blank',
        watches: { userIds: [], teamIds: [], aiBotChats: true },
        tools: { pack: 'bot_quality' },
        duties: [{ id: 'task-1', kind: 'task', at: '10:30', days: ['mon'], on: true, text: 'Read today\'s AI bot replies and log every mistake.' }],
      } as any)
      .returning();
    for (const g of PRESET_GRANTS.bot_quality)
      await sql`INSERT INTO ai_employee_grants (organization_id, employee_id, tier, mode, limits) VALUES (${org}, ${e.id}, ${g.tier}, ${g.mode}, ${JSON.stringify(g.limits ?? {})}::jsonb)`;
    return e;
  };
  const owner = () => ({ organizationId: org, userId: sponsor, role: 'owner' });
  const journalOf = (runId: string) => sql`SELECT kind, tool FROM ai_employee_journal WHERE run_id = ${runId} ORDER BY seq`;

  beforeAll(async () => {
    await sql`INSERT INTO organizations (id, slug, settings) VALUES (${org}, ${'v2duty-' + org}, ${JSON.stringify({ enabledModules: { aiEmployeesV2: true }, timezone: 'Asia/Kolkata' })}::jsonb)`;
    await sql`INSERT INTO users (id, email, password_hash, name) VALUES (${sponsor}, ${`v2duty-${sponsor}@test.invalid`}, 'x', 'Owner')`;
    await sql`INSERT INTO organization_memberships (user_id, organization_id, role) VALUES (${sponsor}, ${org}, 'owner')`;
  });

  afterAll(async () => {
    await sql.begin(async (tx) => {
      await tx`SET LOCAL app.journal_maint = 'on'`;
      await tx`DELETE FROM ai_employee_journal WHERE organization_id = ${org}`;
    });
    await sql`DELETE FROM ai_employee_read_log WHERE organization_id = ${org}`;
    await sql`DELETE FROM organizations WHERE id = ${org}`;
    await sql`DELETE FROM users WHERE id = ${sponsor}`;
    await sql.end();
  });

  it('a live bot_quality duty: the pack is offered, the call passes the gate and runs, the answer lands in the boss thread', async () => {
    const b = boot([{ calls: [{ name: 'log_ai_mistake', args: { description: 'Quoted USD to a domestic lead' } }] }, { text: 'Logged 1 mistake: USD quoted to a domestic lead.' }]);
    const e = await hire('live');
    const { run } = await b.runner.runDuty(owner(), e.id, { dutyId: 'task-1' });
    expect(run.status).toBe('queued');
    expect(b.queue.add).toHaveBeenCalledWith('run', { runId: run.id }, expect.anything());

    expect(await b.engine.execute(run.id)).toBe('done');
    expect(b.offered[0]).toEqual(expect.arrayContaining(['list_ai_reply_samples', 'log_ai_mistake', 'list_ai_mistakes', 'get_ai_mistake_clusters']));
    expect(b.executor.call).toHaveBeenCalledWith(expect.objectContaining({ kind: 'ai_employee', employee: expect.objectContaining({ runId: run.id, profile: 'trusted' }) }), 'log_ai_mistake', expect.anything());
    expect(b.dispatched).toEqual(['log_ai_mistake']);
    const [row] = await sql`SELECT status, profile, trigger, duty_id, outcome, checkpoint FROM ai_employee_runs WHERE id = ${run.id}`;
    expect(row).toMatchObject({ status: 'done', profile: 'trusted', trigger: 'manual', duty_id: 'task-1' });
    expect(row.checkpoint.instruction).toContain('log every mistake');
    expect(row.outcome.text).toBe('Logged 1 mistake: USD quoted to a domestic lead.');

    await Promise.all(b.delivered);
    const thread = await b.store.thread(org, e.id, sponsor, null, 10);
    expect(thread.map((m) => [m.kind, m.text, m.runId])).toEqual([['task', 'Logged 1 mistake: USD quoted to a domestic lead.', run.id]]);
  });

  it('a shadow duty records "would do" and runs nothing', async () => {
    const b = boot([{ calls: [{ name: 'log_ai_mistake', args: { description: 'Wrong rate' } }] }, { text: 'Would log 1 mistake.' }]);
    const e = await hire('shadow');
    const { run } = await b.runner.runDuty(owner(), e.id, { dutyId: 'task-1' });
    expect(await b.engine.execute(run.id)).toBe('done');
    expect(b.offered[0]).toEqual(expect.arrayContaining(['list_ai_reply_samples', 'log_ai_mistake']));
    expect(b.dispatched).toEqual([]);
    expect((await journalOf(run.id)).map((j) => [j.kind, j.tool])).toContainEqual(['would_do', 'log_ai_mistake']);
  });

  it('a scheduled duty runs on the engine with the same caps', async () => {
    const b = boot([{ text: 'Nothing wrong today.' }]);
    const e = await hire('live');
    await sql`UPDATE ai_employees SET created_at = now() - interval '30 days', updated_at = now() - interval '30 days' WHERE id = ${e.id}`;
    // 2026-11-09 (Monday) 10:40 IST.
    // The tick walks every active employee in the database (earlier tests' too): this one ran once.
    expect(await b.runner.tick(new Date('2026-11-09T05:10:00.000Z'))).toBeGreaterThanOrEqual(1);
    const [row] = await sql`SELECT id, trigger, status, profile FROM ai_employee_runs WHERE employee_id = ${e.id}`;
    expect(row).toMatchObject({ trigger: 'schedule', status: 'queued', profile: 'trusted' });
    expect(await b.engine.execute(row.id)).toBe('done');
    expect(b.aiCore.generateForService.mock.calls[0][1]).toBe('staff_assistant_employee_v2');
  });

  it('thread chat runs on the engine through the gate: a T2 call in a Suggest grant becomes a hold card, Approve resumes the run', async () => {
    const b = boot([{ calls: [{ name: 'check_rule_watch', args: { watchId: 'w-usd', note: 'USD quotes stopped after the rule' } }] }, { text: 'Marked the USD mistakes fixed.' }]);
    const e = await hire('live');
    // The request returns before the run (the queue job) has gone: "working on it".
    const first = await b.runner.chat(owner(), e.id, 'Check the USD rule watch and mark the mistakes fixed');
    expect(first.messages.map((m) => m.role)).toEqual(['user', 'assistant']);
    const runId = first.messages[1].runId!;
    const [queued] = await sql`SELECT trigger, duty_kind, profile, triggered_by, checkpoint FROM ai_employee_runs WHERE id = ${runId}`;
    expect(queued).toMatchObject({ trigger: 'chat', duty_kind: 'chat', profile: 'trusted', triggered_by: sponsor });
    expect(queued.checkpoint.instruction).toContain('Check the USD rule watch');

    // The job: the model asks for a T2 tool; bot_quality grants T2 as Suggest, and in a chat the gate
    // makes that a hold for the person (a duty would only write a diary card); the run parks.
    expect(await b.engine.execute(runId)).toBe('parked');
    expect(b.dispatched).toEqual([]);
    const [hold] = await sql`SELECT id, tool, tier, status FROM ai_employee_holds WHERE run_id = ${runId}`;
    expect(hold).toMatchObject({ tool: 'check_rule_watch', tier: 2, status: 'pending' });
    await Promise.all(b.delivered);
    const card = (await b.store.thread(org, e.id, sponsor, null, 20)).find((m) => (m.blocks as any[]).some((x) => x.type === 'confirm'))!;
    expect(card.blocks).toEqual([expect.objectContaining({ type: 'confirm', actionId: hold.id, tool: 'check_rule_watch' })]);

    // Approve on the card: the hold is decided by the person, the run resumes, the call runs once, the answer lands.
    const approved = await b.runner.confirm(owner(), e.id, hold.id);
    expect(approved.messages[0].blocks).toEqual([expect.objectContaining({ type: 'done', ok: true })]);
    await Promise.all(b.delivered);
    expect(b.queue.add).toHaveBeenCalledWith('run', { runId }, expect.objectContaining({ jobId: expect.stringContaining('hold_decided') }));
    expect(await b.engine.execute(runId)).toBe('done');
    expect(b.dispatched).toEqual(['check_rule_watch']);
    await Promise.all(b.delivered);
    const thread = await b.store.thread(org, e.id, sponsor, null, 20);
    expect(thread.map((m) => m.text)).toContain('Marked the USD mistakes fixed.');
  });

  it('in a duty the same Suggest call is only a diary card (no hold), and a rule proposal stays a draft in chat too', async () => {
    const b = boot([{ calls: [{ name: 'check_rule_watch', args: { watchId: 'w-usd' } }] }, { text: 'Suggested.' }, { calls: [{ name: 'create_ai_rule_review', args: { title: 'No USD' } }] }, { text: 'Drafted.' }]);
    const e = await hire('live');
    const { run } = await b.runner.runDuty(owner(), e.id, { dutyId: 'task-1' });
    expect(await b.engine.execute(run.id)).toBe('done');
    expect((await journalOf(run.id)).map((j) => [j.kind, j.tool])).toContainEqual(['suggest', 'check_rule_watch']);
    expect(await sql`SELECT 1 FROM ai_employee_holds WHERE run_id = ${run.id}`).toHaveLength(0);

    const chat = await b.runner.chat(owner(), e.id, 'Draft a rule: no USD for domestic leads');
    const runId = chat.messages[1].runId!;
    expect(await b.engine.execute(runId)).toBe('done');
    expect((await journalOf(runId)).map((j) => [j.kind, j.tool])).toContainEqual(['suggest', 'create_ai_rule_review']);
    expect(await sql`SELECT 1 FROM ai_employee_holds WHERE run_id = ${runId}`).toHaveLength(0);
    expect(b.dispatched).toEqual([]);
  });
});
