import { randomUUID } from 'node:crypto';
import { EnginePortsRegistry } from '../ai-employees/engine/engine-ports.js';
import { engineToolsFor } from '../ai-employees/engine/run-engine.service.js';
import type { RunRequest } from '../ai-employees/contracts.js';
import { AssistantEmployeeRunnerService, engineDutyInstruction } from './assistant-employee-runner.service.js';
import { AssistantEmployeesService } from './assistant-employees.service.js';
import { BOSS, FakeEmployeesStore, FakeHoldsService, PALAK, fakeContext, fakeDatabase, fakeRedis, nextOrg } from './assistant-employees.fixture.js';

/**
 * AI Employees: duties run on the durable run engine (tool pack, gate, grants, journal, caps); there
 * is no other runner. The model is never called for real.
 */
function setup(opts: { flagOn?: boolean } = {}) {
  const org = nextOrg();
  const store = new FakeEmployeesStore();
  const context = fakeContext();
  const redis = fakeRedis();
  const database = fakeDatabase();
  const employees = new AssistantEmployeesService(database as any, store as any, context as any, redis as any);
  const aiCore = { generateForService: jest.fn(async () => ({ text: 'never called', toolCalls: [], usage: { totalTokens: 2 } })) };
  const executor = { call: jest.fn(async (_actor: any, _tool: string, _args: Record<string, unknown>) => ({ isError: false, structuredContent: { ok: true } })) };
  const moduleRef = { get: (cls: { name: string }) => (cls.name === 'AiCoreService' ? aiCore : executor) };
  const fcm = { sendToUser: jest.fn(async () => ({ sent: 1, failed: 0 })) };
  const realtime = { emitToUser: jest.fn() };
  const v2Flag = { isOn: jest.fn(async () => opts.flagOn ?? true) };
  const registry = new EnginePortsRegistry();
  // The engine's enqueue: one queued run row with the duty (the job then runs it with the pack and the gate).
  const engine = {
    enqueue: jest.fn(async (r: RunRequest) => {
      const run = await store.startRun({ organizationId: r.organizationId, employeeId: r.employeeId, dutyId: r.dutyId ?? null, dutyKind: r.dutyKind, trigger: r.trigger, triggeredBy: r.triggeredBy ?? null });
      run.status = 'queued';
      return { runId: run.id, created: true };
    }),
  };
  const runner = new AssistantEmployeeRunnerService(
    database as any,
    store as any,
    employees,
    context as any,
    redis as any,
    moduleRef as any,
    new FakeHoldsService() as any,
    fcm as any,
    realtime as any,
    undefined,
    v2Flag as any,
    undefined,
    registry,
    engine as any,
  );
  const owner = { organizationId: org, userId: BOSS, role: 'owner' };
  /** The Stone eXpert Bot Auditor: phase live, preset and pack bot_quality, watches the AI bot's chats. */
  const hire = async (phase: 'shadow' | 'live', extra: Record<string, unknown> = {}) => {
    const e = await employees.create(owner, { template: 'blank', name: 'Bot Auditor', title: 'Bot quality', watches: { userIds: [PALAK] }, duties: [{ id: 'task-1', kind: 'task', at: '10:30', days: ['mon'], text: 'Read 20 AI bot replies from today and log every mistake.' }], ...extra });
    return (await store.update(org, e.id, { phase, preset: 'bot_quality', tools: { pack: 'bot_quality' }, watches: { userIds: [PALAK], aiBotChats: true } }))!;
  };
  const threadOf = (employeeId: string, userId: string) => store.messages.filter((m) => m.employeeId === employeeId && m.userId === userId);
  return { org, store, redis, runner, engine, aiCore, executor, fcm, registry, owner, hire, threadOf, v2Flag };
}

// 2026-11-09 is a Monday; 05:10 UTC = 10:40 IST.
const monday1040 = new Date('2026-11-09T05:10:00.000Z');

describe('AI Employees v2 duties run on the engine', () => {
  it('a manual "Run now" of a live employee is one engine run (trusted, the duty text as instruction)', async () => {
    const t = setup();
    const e = await t.hire('live');
    const { run } = await t.runner.runDuty(t.owner, e.id, { dutyId: 'task-1' });

    expect(t.engine.enqueue).toHaveBeenCalledTimes(1);
    const req = t.engine.enqueue.mock.calls[0][0];
    expect(req).toMatchObject({ organizationId: t.org, employeeId: e.id, trigger: 'manual', dutyKind: 'task', dutyId: 'task-1', profile: 'trusted', triggeredBy: BOSS });
    expect(req.instruction).toContain('Read 20 AI bot replies from today and log every mistake.');
    expect(run).toMatchObject({ employeeId: e.id, dutyId: 'task-1', trigger: 'manual', status: 'queued' });
    // No model or MCP call outside the engine.
    expect(t.aiCore.generateForService).not.toHaveBeenCalled();
    expect(t.executor.call).not.toHaveBeenCalled();
  });

  it('a scheduled duty goes to the engine too, once per day', async () => {
    const t = setup();
    const e = await t.hire('live');
    expect(await t.runner.tick(monday1040)).toBe(1);
    expect(t.engine.enqueue).toHaveBeenCalledTimes(1);
    expect(t.engine.enqueue.mock.calls[0][0]).toMatchObject({ employeeId: e.id, trigger: 'schedule', dutyId: 'task-1', profile: 'trusted' });
    expect(t.aiCore.generateForService).not.toHaveBeenCalled();
    // The run row is the "already done" truth: no second run that day.
    t.redis.kv.delete('assistant:employees:lock');
    expect(await t.runner.tick(new Date(monday1040.getTime() + 10 * 60_000))).toBe(0);
  });

  it('a shadow employee runs on the engine (the gate there records "would do")', async () => {
    const t = setup();
    const e = await t.hire('shadow');
    await t.runner.runDuty(t.owner, e.id, { dutyId: 'task-1' });
    expect(t.engine.enqueue).toHaveBeenCalledTimes(1);
    expect(t.engine.enqueue.mock.calls[0][0]).toMatchObject({ employeeId: e.id, profile: 'trusted' });
    expect(t.aiCore.generateForService).not.toHaveBeenCalled();
  });

  it('with the switch off no duty runs, and nothing falls back to another runner', async () => {
    const off = setup({ flagOn: false });
    const live = await off.hire('live');
    const { run } = await off.runner.runDuty(off.owner, live.id, { dutyId: 'task-1' });
    expect(run).toMatchObject({ status: 'skipped', outcome: { stopped: 'switched_off' } });
    expect(off.engine.enqueue).not.toHaveBeenCalled();
    expect(off.aiCore.generateForService).not.toHaveBeenCalled();
    expect(off.executor.call).not.toHaveBeenCalled();
  });

  it('a late scheduled duty keeps its lateness on the run for the diary', async () => {
    const t = setup();
    const e = await t.hire('live');
    // Hired long ago: catch-up only covers times after the employee was set up.
    Object.assign(e, { createdAt: new Date('2026-01-01T00:00:00Z'), updatedAt: new Date('2026-01-01T00:00:00Z') });
    expect(await t.runner.tick(new Date(monday1040.getTime() + 3 * 3600_000))).toBe(1);
    const row = t.store.runRows.find((r) => r.employeeId === e.id)!;
    expect(row.outcome).toMatchObject({ lateMinutes: expect.any(Number) });
  });

  it('when the engine run ends, its answer reaches each boss thread', async () => {
    const t = setup();
    const e = await t.hire('live');
    const { run } = await t.runner.runDuty(t.owner, e.id, { dutyId: 'task-1' });
    await t.runner.onEngineRunFinished({ organizationId: t.org, employeeId: e.id, runId: run.id, trigger: 'manual', dutyKind: 'task', dutyId: 'task-1', status: 'done', outcome: { text: 'Logged 3 mistakes: wrong price twice, one missed photo.' }, error: null });
    const boss = t.threadOf(e.id, BOSS);
    expect(boss).toHaveLength(1);
    expect(boss[0]).toMatchObject({ role: 'assistant', kind: 'task', text: 'Logged 3 mistakes: wrong price twice, one missed photo.', runId: run.id });
    expect(t.threadOf(e.id, PALAK)).toHaveLength(0);

    // A report also pushes (quiet channel); wake-ups and chats are not duty results.
    await t.runner.onEngineRunFinished({ organizationId: t.org, employeeId: e.id, runId: randomUUID(), trigger: 'schedule', dutyKind: 'report', dutyId: 'r', status: 'done', outcome: { text: 'Report.' }, error: null });
    expect(t.fcm.sendToUser).toHaveBeenCalledWith(BOSS, expect.objectContaining({ androidChannelId: 'agent_quiet' }));
    await t.runner.onEngineRunFinished({ organizationId: t.org, employeeId: e.id, runId: randomUUID(), trigger: 'wakeup', dutyKind: 'wakeup', dutyId: null, status: 'done', outcome: { text: 'x' }, error: null });
    expect(t.threadOf(e.id, BOSS)).toHaveLength(2);
  });

  it('the bot_quality pack is what the model is offered, and every tool call goes through the MCP executor (the gate)', async () => {
    const t = setup();
    const e = await t.hire('live');
    t.runner.registerEnginePorts();
    const ports = t.registry.get()!;
    const names = engineToolsFor(e, ports).map((d: any) => d.function?.name ?? d.name);
    expect(names).toEqual(expect.arrayContaining(['list_ai_reply_samples', 'log_ai_mistake', 'list_ai_mistakes', 'create_ai_rule_review']));
    // The old fixed tool list is gone.
    expect(names).not.toContain('team_overview');

    const runId = randomUUID();
    const actor = await ports.actorFor({ organizationId: t.org, sponsorUserId: BOSS, employeeId: e.id, runId, stepNo: 0, callIdx: 0, depth: 0, profile: 'trusted', template: e.template });
    expect(actor).toMatchObject({ kind: 'ai_employee', employee: { id: e.id, runId, profile: 'trusted' } });
    await ports.callTool({ actor: actor!, tool: 'log_ai_mistake', args: { note: 'x' }, step: { runId, stepNo: 0, callIdx: 0, idemKey: `${runId}:0:0` } });
    expect(t.executor.call).toHaveBeenCalledWith(expect.objectContaining({ kind: 'ai_employee' }), 'log_ai_mistake', { note: 'x' });
  });

  it('the instruction carries the duty, the boss and the language; read data stays inside <data>', () => {
    const text = engineDutyInstruction({ kind: 'task', text: 'Log mistakes.' }, { data: 'Palak: 3 calls', language: 'hinglish', bossNames: ['Ankit'] });
    expect(text).toContain('Do this job:\nLog mistakes.');
    expect(text).toContain('Ankit');
    expect(text).toContain('Hinglish');
    expect(text).toContain('<data>\nPalak: 3 calls\n</data>');
    expect(engineDutyInstruction({ kind: 'report', text: null })).toContain('Write your report');
  });
});
