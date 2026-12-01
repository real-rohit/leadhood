import { randomUUID } from 'node:crypto';
import { EventEmitter2 } from '@nestjs/event-emitter';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import * as schema from '../../../core/database/schema/index.js';
import { policyBlockedResult, policyHold, textRef, type Tier } from '../contracts.js';
import { ErasureService } from '../erasure/erasure.service.js';
import { HOLD_DECIDED_EVENT, HoldsService, holdMeta } from '../holds/holds.service.js';
import { withHumanAction } from '../../mcp/mcp-call-context.js';
import { HOLD_CREATED_EVENT } from '../contracts.js';
import { RUN_STOPPED_EVENT, STOP_ALL_EVENT } from './run-engine.service.js';
import { MemoryService } from '../memory/memory.service.js';
import { WakeupsService } from '../wakeups/wakeups.service.js';
import { EmployeeBudgetService } from './employee-budget.service.js';
import { EnginePortsRegistry, type EngineToolCallInput } from './engine-ports.js';
import { RunEngineService } from './run-engine.service.js';
import { StaffCapsService } from './staff-caps.service.js';

// Needs a migrated local DB with 0306 (AI_EMPLOYEES_TEST_DATABASE_URL). Writes only its own test org.
const url = process.env.AI_EMPLOYEES_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;
// Real database round trips: slower than the default 5 s when the whole suite runs in parallel.
jest.setTimeout(30_000);

type Step = { text?: string; calls?: Array<{ name: string; args: Record<string, unknown> }> };
const TIERS: Record<string, Tier> = { get_lead: 0, add_lead_note: 1, create_task: 1, assign_lead: 2, send_message: 3 };

function memoryRedis() {
  const kv = new Map<string, string>();
  const client = { expire: jest.fn(async () => 1), del: jest.fn(async (k: string) => (kv.delete(k) ? 1 : 0)) };
  return {
    kv,
    getClient: () => client,
    get: jest.fn(async (k: string) => kv.get(k) ?? null),
    set: jest.fn(async (k: string, v: string) => (kv.set(k, v), 'OK' as const)),
    setIfNotExists: jest.fn(async (k: string, v: string) => (kv.has(k) ? false : (kv.set(k, v), true))),
  };
}

describeDb('AI employee run engine (database)', () => {
  const sql = postgres(url || '', { max: 4 });
  const db = drizzle(sql, { schema });
  const database = { db } as any;
  const org = randomUUID();
  const owner = randomUUID();
  const agent = randomUUID();
  const human = { organizationId: org, userId: owner, role: 'owner', scopes: [], kind: 'human' as const };
  let leadId: string;

  /** One backend process: its own Redis view, queue, ports and services over the same database. */
  function boot(script: Step[] = [], behave: (i: EngineToolCallInput) => Promise<{ isError: boolean; data: Record<string, unknown> } | null> | null = () => null) {
    const events = new EventEmitter2();
    const redis = memoryRedis();
    const queue = { add: jest.fn(async () => ({})), remove: jest.fn(async () => 1) };
    const journal = { write: jest.fn(async () => null), logRead: jest.fn(async () => undefined) };
    const registry = new EnginePortsRegistry();
    const holds = new HoldsService(database, events, registry, journal as any);
    let seq = 0;
    const calls: EngineToolCallInput[] = [];
    const ports = {
      generate: jest.fn(async () => {
        const s = script.shift() ?? { text: 'Done.' };
        return { text: s.text ?? '', tokens: 100, toolCalls: (s.calls ?? []).map((c) => ({ id: `c${++seq}`, type: 'function' as const, function: { name: c.name, arguments: JSON.stringify(c.args) } })) };
      }),
      callTool: jest.fn(async (i: EngineToolCallInput) => {
        calls.push(i);
        return (await behave(i)) ?? { isError: false, data: { ok: true, tool: i.tool } };
      }),
      toolDefs: () => [],
      tierOf: (tool: string) => TIERS[tool] ?? 6,
      actorFor: jest.fn(async (i: any) => ({ organizationId: i.organizationId, userId: i.sponsorUserId, role: 'owner', scopes: [], kind: 'ai_employee' as const, employee: { id: i.employeeId, runId: i.runId, stepNo: i.stepNo, depth: i.depth, profile: i.profile } })),
      push: jest.fn(async () => undefined),
      effectExists: jest.fn(async () => null as boolean | null),
    };
    registry.register(ports);
    const device = { isOnline: jest.fn(async () => false), send: jest.fn() };
    const wakeups = new WakeupsService(database, { check: async () => ({ outcome: 'allow' }) } as any, journal as any);
    const engine = new RunEngineService(
      database,
      redis as any,
      queue as any,
      holds,
      { isOn: async () => true } as any,
      registry,
      new EmployeeBudgetService(database),
      wakeups,
      new MemoryService(database),
      new StaffCapsService(database),
      journal as any,
      device as any,
      events,
    );
    events.on(HOLD_DECIDED_EVENT, (e) => void engine.onHoldDecided(e));
    return { engine, holds, ports, calls, queue, redis, journal, device, wakeups, script, events };
  }

  const hire = async (extra: Record<string, unknown> = {}) => {
    const [e] = await db
      .insert(schema.aiEmployees)
      .values({ organizationId: org, name: 'Riya', createdBy: owner, sponsorUserId: owner, reportsTo: [owner], phase: 'live', preset: 'assistant', template: 'followup_desk', ...extra } as any)
      .returning();
    return e;
  };
  /** The resume after a decision runs on the event, a moment later. */
  const until = async (ok: () => Promise<boolean>) => {
    for (let i = 0; i < 50 && !(await ok()); i++) await new Promise((r) => setTimeout(r, 20));
  };
  const runRow = async (id: string) => (await sql`SELECT * FROM ai_employee_runs WHERE id = ${id}`)[0];
  const steps = async (runId: string) => sql`SELECT step_no, call_idx, tool, status, hold_id FROM ai_employee_run_steps WHERE run_id = ${runId} ORDER BY step_no, call_idx`;
  /** What a dead process leaves: the run "running", no heartbeat for minutes. */
  const crash = async (runId: string) => sql`UPDATE ai_employee_runs SET status = 'running', finished_at = NULL, error = NULL, heartbeat_at = now() - interval '10 minutes' WHERE id = ${runId}`;
  const enqueue = (b: ReturnType<typeof boot>, employeeId: string, extra: Record<string, unknown> = {}) =>
    b.engine.enqueue({ organizationId: org, employeeId, trigger: 'manual', dutyKind: 'task', instruction: 'Look after the follow-ups', ...extra } as any);

  beforeAll(async () => {
    await sql`INSERT INTO organizations (id, slug) VALUES (${org}, ${'engine-test-' + org})`;
    await sql`INSERT INTO users (id, email, password_hash, name) VALUES (${owner}, ${`o-${owner}@test.invalid`}, 'x', 'Owner'), (${agent}, ${`a-${agent}@test.invalid`}, 'x', 'Agent')`;
    await sql`INSERT INTO organization_memberships (user_id, organization_id, role) VALUES (${owner}, ${org}, 'owner'), (${agent}, ${org}, 'agent')`;
    [{ id: leadId }] = await sql`INSERT INTO leads (organization_id, name, assigned_user_id) VALUES (${org}, 'Sharma Marbles', ${agent}) RETURNING id`;
  });

  afterAll(async () => {
    await sql.begin(async (tx) => {
      await tx`SET LOCAL app.journal_maint = 'on'`;
      await tx`DELETE FROM ai_employee_journal WHERE organization_id = ${org}`;
    });
    await sql`DELETE FROM ai_employee_read_log WHERE organization_id = ${org}`;
    await sql`DELETE FROM organizations WHERE id = ${org}`;
    await sql`DELETE FROM users WHERE id IN (${owner}, ${agent})`;
    await sql.end();
  });

  it('runs to the end: every call claimed once, checkpoint saved, done', async () => {
    const b = boot([{ calls: [{ name: 'get_lead', args: { leadId } }, { name: 'add_lead_note', args: { leadId, content: 'Called, wants a quote' } }] }, { text: 'Noted the call.' }]);
    const e = await hire();
    const { runId, created } = await enqueue(b, e.id);
    expect(created).toBe(true);
    expect(b.queue.add).toHaveBeenCalledWith('run', { runId }, expect.objectContaining({ jobId: `run-${runId}`, attempts: 1 }));
    expect(await b.engine.execute(runId)).toBe('done');
    const run = await runRow(runId);
    expect(run).toMatchObject({ status: 'done', steps_used: 2 });
    expect(run.outcome.text).toBe('Noted the call.');
    expect((await steps(runId)).map((s) => [s.step_no, s.call_idx, s.tool, s.status])).toEqual([
      [0, 0, 'get_lead', 'done'],
      [0, 1, 'add_lead_note', 'done'],
    ]);
    // The actor is the employee under its sponsor, not a person.
    expect(b.calls[0].actor).toMatchObject({ userId: owner, kind: 'ai_employee', employee: { id: e.id, runId } });
    // A second delivery of the same job does nothing.
    expect(await b.engine.execute(runId)).toBe('skipped');
    expect(b.calls).toHaveLength(2);
  });

  it('P4: a run woken by a customer starts tainted, with its lead in the checkpoint', async () => {
    const b = boot();
    const e = await hire();
    const { runId } = await enqueue(b, e.id, { trigger: 'event', profile: 'customer_woken', leadId, triggerId: randomUUID() });
    const run = await runRow(runId);
    expect(run.profile).toBe('customer_woken');
    expect(run.tainted_at).not.toBeNull();
    expect(run.checkpoint.leadId).toBe(leadId);
  });

  it('one run per trigger', async () => {
    const b = boot();
    const e = await hire();
    // A trigger row is needed for the unique key; any uuid will do for the run table (no FK).
    const triggerId = randomUUID();
    const a = await enqueue(b, e.id, { triggerId });
    const again = await enqueue(b, e.id, { triggerId });
    expect(again).toEqual({ runId: a.runId, created: false });
  });

  describe('crash and resume', () => {
    const crashOn = (tool: string) => {
      let first = true;
      return async (i: EngineToolCallInput) => {
        if (i.tool === tool && first) {
          first = false;
          throw new Error('SIGKILL');
        }
        return null;
      };
    };

    it('a T1 call that may have happened is never sent twice: unknown, owner told', async () => {
      const script = [{ calls: [{ name: 'create_task', args: { title: 'Call Sharma', assignedToId: agent } }] }, { text: 'Made the task.' }];
      const a = boot(script, crashOn('create_task'));
      const e = await hire();
      const { runId } = await enqueue(a, e.id);
      await a.engine.execute(runId);
      await crash(runId);
      // "Deploy": a new process with a new Redis; the reaper resumes the stale run.
      const b = boot(a.script);
      expect((await b.engine.reapRuns()).resumed).toBe(1);
      expect((await runRow(runId)).resume_count).toBe(1);
      expect(await b.engine.execute(runId)).toBe('done');
      expect([...a.calls, ...b.calls].filter((c) => c.tool === 'create_task')).toHaveLength(1);
      expect((await steps(runId))[0]).toMatchObject({ tool: 'create_task', status: 'unknown' });
      expect(b.ports.push).toHaveBeenCalledWith(expect.objectContaining({ userId: owner, text: expect.objectContaining({ kind: 'push.unknown_step' }) }));
      expect(b.journal.write).toHaveBeenCalledWith(expect.objectContaining({ kind: 'unknown_step', tool: 'create_task' }));
    });

    it('a T1 call whose effect is found is reused, a read is simply called again', async () => {
      const script = [{ calls: [{ name: 'get_lead', args: { leadId } }, { name: 'add_lead_note', args: { leadId, content: 'x' } }] }, { text: 'ok' }];
      let n = 0;
      const a = boot(script, async (i) => {
        if (i.tool === 'add_lead_note' && n++ === 0) throw new Error('SIGKILL');
        return null;
      });
      const e = await hire();
      const { runId } = await enqueue(a, e.id);
      await a.engine.execute(runId);
      await crash(runId);
      const b = boot(a.script);
      b.ports.effectExists.mockResolvedValue(true);
      await b.engine.reapRuns();
      await b.engine.execute(runId);
      // get_lead was answered before the crash and is not asked again; the note is not written twice.
      expect(b.calls.map((c) => c.tool)).toEqual([]);
      expect((await steps(runId)).map((s) => s.status)).toEqual(['done', 'done']);
      expect((await runRow(runId)).status).toBe('done');
    });

    it('a customer message (T3) that may have gone out is unknown, never retried', async () => {
      const script = [{ calls: [{ name: 'send_message', args: { leadId, text: 'Rate is 120/sqft' } }] }, { text: 'ok' }];
      const a = boot(script, crashOn('send_message'));
      const e = await hire();
      const { runId } = await enqueue(a, e.id);
      await a.engine.execute(runId);
      await crash(runId);
      const b = boot(a.script);
      b.ports.effectExists.mockResolvedValue(true);
      await b.engine.reapRuns();
      await b.engine.execute(runId);
      expect(b.calls).toHaveLength(0);
      expect(b.ports.effectExists).not.toHaveBeenCalled();
      expect((await steps(runId))[0].status).toBe('unknown');
    });

    it('after two resumes a stuck run fails instead of looping', async () => {
      const b = boot();
      const e = await hire();
      const { runId } = await enqueue(b, e.id);
      await sql`UPDATE ai_employee_runs SET status = 'running', resume_count = 2, heartbeat_at = now() - interval '10 minutes' WHERE id = ${runId}`;
      expect((await b.engine.reapRuns()).failed).toBe(1);
      expect((await runRow(runId)).status).toBe('failed');
    });

    it('the per-employee lock: a second run waits (requeued in 30 s), never runs alongside', async () => {
      const b = boot();
      const e = await hire();
      const { runId } = await enqueue(b, e.id);
      b.redis.kv.set(`aiemp:v2:lock:${e.id}`, 'another-run');
      expect(await b.engine.execute(runId)).toBe('busy');
      expect(b.queue.add).toHaveBeenLastCalledWith('run', { runId }, expect.objectContaining({ delay: 30_000 }));
      expect(b.ports.generate).not.toHaveBeenCalled();
    });
  });

  describe('holds park the run and survive a restart', () => {
    /** The gate (WS1) makes a hold for assign_lead and returns the blocked result. */
    const gateHolds = (holds: () => HoldsService) => async (i: EngineToolCallInput) => {
      if (i.tool !== 'assign_lead' || i.approvedHoldId) return null;
      const { holdId } = await holds().create({
        organizationId: org,
        employeeId: i.actor.employee!.id,
        runId: i.step!.runId,
        leadId,
        tool: i.tool,
        tier: 2,
        args: i.args,
        argsHash: 'h',
        preview: textRef('hold.ask_mode', { tool: i.tool }),
        reason: textRef('hold.ask_mode', { tool: i.tool }),
      });
      return { isError: true, data: policyBlockedResult(policyHold(textRef('hold.ask_mode'), holdId) as any, i.tool) as any };
    };

    it('approve after a deploy: the run continues on the same checkpoint and runs the call once', async () => {
      const script = [{ calls: [{ name: 'get_lead', args: { leadId } }, { name: 'assign_lead', args: { leadId, userId: agent } }] }, { text: 'Moved Sharma to the agent.' }];
      const aHoldsRef: { current?: HoldsService } = {};
      const a = boot(script, gateHolds(() => aHoldsRef.current!));
      aHoldsRef.current = a.holds;
      const e = await hire();
      const { runId } = await enqueue(a, e.id);
      expect(await a.engine.execute(runId)).toBe('parked');
      const run = await runRow(runId);
      expect(run.status).toBe('waiting_approval');
      const [hold] = await sql`SELECT * FROM ai_employee_holds WHERE run_id = ${runId}`;
      expect(hold).toMatchObject({ status: 'pending', tool: 'assign_lead', approver_ids: [owner] });
      expect(a.ports.push).toHaveBeenCalledWith(expect.objectContaining({ userId: owner, holdId: hold.id, text: expect.objectContaining({ kind: 'push.hold_new' }) }));

      // New process, nothing in memory or Redis.
      const b = boot(a.script);
      // No AI kind can decide it.
      for (const kind of ['assistant', 'ai_employee', 'webmcp', 'dashboard', 'mcp_key', 'extension'] as const) {
        const r = await b.holds.decide(hold.id, { ...human, kind }, { action: 'approve' });
        expect(r.refused?.kind).toBe('refusal.ai_cannot_decide');
      }
      // Not an approver.
      expect((await b.holds.decide(hold.id, { ...human, userId: agent, role: 'agent' }, { action: 'approve' })).refused?.kind).toBe('refusal.not_an_approver');
      const decided = await b.holds.decide(hold.id, human, { action: 'approve' });
      expect(decided).toMatchObject({ status: 'approved', resumedRunId: runId });
      await until(async () => (await runRow(runId)).status === 'queued');
      expect(b.queue.add).toHaveBeenCalled();
      expect(await b.engine.execute(runId)).toBe('done');
      const assigned = b.calls.filter((c) => c.tool === 'assign_lead');
      expect(assigned).toHaveLength(1);
      expect(assigned[0].approvedHoldId).toBe(hold.id);
      // get_lead was answered before the park: not asked again.
      expect(b.calls.filter((c) => c.tool === 'get_lead')).toHaveLength(0);
      expect((await sql`SELECT status FROM ai_employee_holds WHERE id = ${hold.id}`)[0].status).toBe('executed');
      expect((await runRow(runId)).outcome.text).toBe('Moved Sharma to the agent.');
      // A double approve does nothing.
      expect((await b.holds.decide(hold.id, human, { action: 'approve' })).refused?.kind).toBe('refusal.hold_already_decided');
    });

    it('a rejected hold tells the model no, and the run goes on', async () => {
      const script = [{ calls: [{ name: 'assign_lead', args: { leadId, userId: agent } }] }, { text: 'OK, left it.' }];
      const aHoldsRef: { current?: HoldsService } = {};
      const a = boot(script, gateHolds(() => aHoldsRef.current!));
      aHoldsRef.current = a.holds;
      const e = await hire();
      const { runId } = await enqueue(a, e.id);
      await a.engine.execute(runId);
      const [hold] = await sql`SELECT id FROM ai_employee_holds WHERE run_id = ${runId}`;
      await a.holds.decide(hold.id, human, { action: 'reject', note: 'Not now' });
      await until(async () => (await runRow(runId)).status === 'queued');
      await a.engine.execute(runId);
      expect(a.calls.filter((c) => c.tool === 'assign_lead')).toHaveLength(1);
      const cp = (await runRow(runId)).checkpoint;
      expect(cp.messages.find((m: any) => m.role === 'tool').content).toContain('"rejected":true');
      expect((await runRow(runId)).status).toBe('done');
    });

    it('an expired hold resumes the run with "expired" (the reaper)', async () => {
      const script = [{ calls: [{ name: 'assign_lead', args: { leadId, userId: agent } }] }, { text: 'It expired.' }];
      const aHoldsRef: { current?: HoldsService } = {};
      const a = boot(script, gateHolds(() => aHoldsRef.current!));
      aHoldsRef.current = a.holds;
      const e = await hire();
      const { runId } = await enqueue(a, e.id);
      await a.engine.execute(runId);
      await sql`UPDATE ai_employee_holds SET expires_at = now() - interval '1 minute' WHERE run_id = ${runId}`;
      const expired = await a.holds.expireDueWithRuns();
      expect(expired.map((h) => h.runId)).toContain(runId);
      for (const h of expired) if (h.runId) await a.engine.resume(h.runId, { reason: 'hold_decided' });
      await a.engine.execute(runId);
      expect((await runRow(runId)).status).toBe('done');
      expect(a.calls.filter((c) => c.tool === 'assign_lead' && c.approvedHoldId)).toHaveLength(0);
    });
  });

  it('a browser step waits for the device and resumes when it is online', async () => {
    const script = [{ calls: [{ name: 'browser_read_page', args: { url: 'https://example.com' } }] }, { text: 'Read it.' }];
    const b = boot(script);
    const e = await hire();
    const { runId } = await enqueue(b, e.id);
    expect(await b.engine.execute(runId)).toBe('parked');
    expect((await runRow(runId)).status).toBe('waiting_device');
    b.device.isOnline.mockResolvedValue(true);
    expect((await b.engine.reapRuns()).requeued).toBe(1);
    await b.engine.execute(runId);
    expect(b.calls.map((c) => c.tool)).toEqual(['browser_read_page']);
    // Page text taints the run.
    expect((await runRow(runId)).profile).toBe('customer_woken');
  });

  it('run caps stop a run at 12 steps, and one no-tools call still writes the report', async () => {
    const script: Step[] = [...Array.from({ length: 12 }, () => ({ calls: [{ name: 'get_lead', args: { leadId } }] })), { text: 'Read 12 leads; 3 have no follow-up.' }];
    const b = boot(script);
    const e = await hire();
    const { runId } = await enqueue(b, e.id);
    await b.engine.execute(runId);
    const run = await runRow(runId);
    expect(run.steps_used).toBe(12);
    expect(run.outcome.stopped).toBe('cap:steps');
    // Prod 11–17 Nov 2026: capped runs ended with an empty text, so the boss got nothing.
    expect(run.outcome.text).toBe('Read 12 leads; 3 have no follow-up.');
    const last = (b.ports.generate.mock.calls as any[]).at(-1)[0];
    expect(last.tools).toEqual([]);
    expect(b.ports.generate).toHaveBeenCalledTimes(13);
  });

  it('wake-ups: limits, then a due one becomes a run (once)', async () => {
    const b = boot();
    const e = await hire();
    const soon = await b.wakeups.schedule({ organizationId: org, employeeId: e.id, fireAt: new Date(Date.now() + 5 * 60_000), instruction: 'x' });
    expect(soon).toEqual({ ok: false, error: 'too_soon' });
    const ok = await b.wakeups.schedule({ organizationId: org, employeeId: e.id, fireAt: new Date(Date.now() + 20 * 60_000), instruction: 'Check if Sharma replied', leadId });
    expect(ok.ok).toBe(true);
    const later = new Date(Date.now() + 21 * 60_000);
    expect(await b.engine.fireDueWakeups(later)).toBe(1);
    expect(await b.engine.fireDueWakeups(later)).toBe(0);
    const [w] = await sql`SELECT status, fired_run_id FROM ai_employee_wakeups WHERE id = ${(ok as any).wakeup.id}`;
    expect(w.status).toBe('fired');
    expect((await runRow(w.fired_run_id)).trigger).toBe('wakeup');
  });

  it('Stop all: stops runs, cancels holds, wake-ups and the work employees queued', async () => {
    const script = [{ calls: [{ name: 'assign_lead', args: { leadId, userId: agent } }] }];
    const aHoldsRef: { current?: HoldsService } = {};
    const a = boot(script, async (i) => {
      if (i.tool !== 'assign_lead') return null;
      const { holdId } = await aHoldsRef.current!.create({ organizationId: org, employeeId: i.actor.employee!.id, runId: i.step!.runId, tool: i.tool, tier: 2, args: i.args, argsHash: 'h', preview: textRef('hold.ask_mode'), reason: textRef('hold.ask_mode') });
      return { isError: true, data: policyBlockedResult(policyHold(textRef('hold.ask_mode'), holdId) as any, i.tool) as any };
    });
    aHoldsRef.current = a.holds;
    const e = await hire();
    const { runId } = await enqueue(a, e.id);
    await a.engine.execute(runId);
    await a.wakeups.schedule({ organizationId: org, employeeId: e.id, fireAt: new Date(Date.now() + 3600_000), instruction: 'later' });
    const [f] = await sql`INSERT INTO lead_followups (organization_id, lead_id, subject, due_at, created_by_employee_id) VALUES (${org}, ${leadId}, 'Call', now() + interval '1 day', ${e.id}) RETURNING id`;
    const [human] = await sql`INSERT INTO lead_followups (organization_id, lead_id, subject, due_at) VALUES (${org}, ${leadId}, 'Mine', now() + interval '1 day') RETURNING id`;
    const [bc] = await sql`INSERT INTO broadcasts (organization_id, name, created_by_employee_id) VALUES (${org}, 'AI draft', ${e.id}) RETURNING id`;

    const res = await a.engine.stopAll(org, { kind: 'human', userId: owner }, e.id);
    expect(res).toMatchObject({ runs: 1, holds: 1, wakeups: 1, queuedWork: 2 });
    expect((await runRow(runId)).status).toBe('stopped');
    expect((await sql`SELECT status FROM lead_followups WHERE id = ${f.id}`)[0].status).toBe('cancelled');
    expect((await sql`SELECT status FROM lead_followups WHERE id = ${human.id}`)[0].status).toBe('scheduled');
    expect((await sql`SELECT status FROM broadcasts WHERE id = ${bc.id}`)[0].status).toBe('cancelled');
    const [emp] = await sql`SELECT stopped_at, status FROM ai_employees WHERE id = ${e.id}`;
    expect(emp.stopped_at).not.toBeNull();
    expect(emp.status).toBe('paused');
    // A run queued after Stop never runs.
    const { runId: late } = await enqueue(a, e.id);
    await a.engine.execute(late);
    expect((await runRow(late)).status).toBe('stopped');
    expect(await a.engine.resumeAll(org, { kind: 'human', userId: owner }, e.id)).toBe(1);
  });

  it('DPDP erasure and deletion: the lead goes, its text goes from every employee row; the journal rows stay', async () => {
    const e = await hire();
    const [lead] = await sql`INSERT INTO leads (organization_id, name) VALUES (${org}, 'Gupta Granites') RETURNING id`;
    const secret = 'Gupta wants 20 percent off, phone 9811122233';
    await sql`INSERT INTO ai_employee_journal (organization_id, employee_id, actor_kind, kind, tool, lead_id, before, after, row_digest, hash)
              VALUES (${org}, ${e.id}, 'ai_employee', 'write', 'add_lead_note', ${lead.id}, ${JSON.stringify({ note: secret })}::text::jsonb, ${JSON.stringify({ leadId: lead.id, note: secret })}::text::jsonb, 'd', 'h')`;
    const memory = new MemoryService(database);
    const m = await memory.add({ organizationId: org, employeeId: e.id, layer: 'lead', subjectId: lead.id, text: secret, provenance: 'customer', by: { kind: 'ai_employee' } });
    await memory.update(org, m.id, `${secret} (again)`, { kind: 'human', userId: owner });
    const holds = boot().holds;
    await holds.create({ organizationId: org, employeeId: e.id, leadId: lead.id, tool: 'add_lead_note', tier: 1, args: { leadId: lead.id, content: secret }, argsHash: '', preview: textRef('hold.ask_mode', { tool: 'add_lead_note', summary: secret }), reason: textRef('hold.ask_mode', { tool: 'add_lead_note' }), approverIds: [owner] });
    const [run] = await sql`INSERT INTO ai_employee_runs (organization_id, employee_id, duty_kind, status, checkpoint, outcome) VALUES (${org}, ${e.id}, 'task', 'done', ${JSON.stringify({ messages: [{ role: 'tool', content: `lead ${lead.id}: ${secret}` }] })}::text::jsonb, ${JSON.stringify({ text: `${lead.id} ${secret}` })}::text::jsonb) RETURNING id`;
    await sql`INSERT INTO ai_employee_run_steps (organization_id, employee_id, run_id, step_no, idem_key, tool, tier, args, args_hash, status, result)
              VALUES (${org}, ${e.id}, ${run.id}, 0, ${`${run.id}:0:0`}, 'get_lead', 0, ${JSON.stringify({ leadId: lead.id })}::text::jsonb, 'x', 'done', ${JSON.stringify({ name: 'Gupta Granites', note: secret })}::text::jsonb)`;
    await sql`INSERT INTO ai_employee_read_log (organization_id, employee_id, tool, lead_id) VALUES (${org}, ${e.id}, 'get_lead', ${lead.id})`;
    await sql`INSERT INTO domain_events (organization_id, type, entity, lead_id, payload) VALUES (${org}, 'lead.created', 'lead', ${lead.id}, ${JSON.stringify({ name: secret })}::text::jsonb)`;

    // The lead is deleted (hard delete; a soft delete is swept the same way).
    await sql`DELETE FROM leads WHERE id = ${lead.id}`;
    const erasure = new ErasureService(database);
    expect(await erasure.sweep()).toBeGreaterThanOrEqual(1);

    const everywhere = await sql`
      SELECT (SELECT json_agg(j) FROM ai_employee_journal j WHERE j.organization_id = ${org})::text AS journal,
             (SELECT json_agg(m) FROM ai_employee_memory m WHERE m.organization_id = ${org})::text AS memory,
             (SELECT json_agg(v) FROM ai_employee_memory_versions v WHERE v.organization_id = ${org})::text AS versions,
             (SELECT json_agg(h) FROM ai_employee_holds h WHERE h.organization_id = ${org})::text AS holds,
             (SELECT json_agg(s) FROM ai_employee_run_steps s WHERE s.organization_id = ${org})::text AS steps,
             (SELECT json_agg(r) FROM ai_employee_runs r WHERE r.organization_id = ${org})::text AS runs,
             (SELECT json_agg(d) FROM domain_events d WHERE d.organization_id = ${org})::text AS events`;
    for (const [table, text] of Object.entries(everywhere[0])) expect([table, String(text ?? '').includes('9811122233')]).toEqual([table, false]);
    expect(await sql`SELECT 1 FROM ai_employee_read_log WHERE lead_id = ${lead.id}`).toHaveLength(0);
    const [row] = await sql`SELECT erased_at, hash, row_digest FROM ai_employee_journal WHERE lead_id = ${lead.id}`;
    expect(row.erased_at).not.toBeNull();
    expect(row).toMatchObject({ hash: 'h', row_digest: 'd' });
    // Without the maintenance flag the journal stays append-only.
    await expect(sql`UPDATE ai_employee_journal SET after = NULL WHERE lead_id = ${lead.id}`).rejects.toThrow(/append-only/);
  });

  it('deleting an employee row (or its org) never deletes its journal rows', async () => {
    const e = await hire();
    await sql`INSERT INTO ai_employee_journal (organization_id, employee_id, actor_kind, kind, tool, row_digest, hash) VALUES (${org}, ${e.id}, 'ai_employee', 'write', 'create_task', 'd', 'h')`;
    await sql`DELETE FROM ai_employees WHERE id = ${e.id}`;
    expect(await sql`SELECT 1 FROM ai_employee_journal WHERE employee_id = ${e.id}`).toHaveLength(1);
  });

  describe('WS8 browser hands (R3 holds, R4 engine)', () => {
    const browserHold = (b: ReturnType<typeof boot>, employeeId: string, extra: Record<string, unknown> = {}) =>
      b.holds.create({
        organizationId: org,
        employeeId,
        tool: 'browser_click',
        tier: 2,
        args: { origin: 'https://seller.example.com', ref: 'e12', fp: 'fp1' },
        argsHash: 'h',
        preview: textRef('hold.page_submit', { origin: 'https://seller.example.com', action: 'Save' }),
        reason: textRef('hold.page_submit'),
        approverIds: [agent],
        selfApprove: true,
        excludedApproverIds: [agent],
        ...extra,
      } as any);
    const agentActor = { organizationId: org, userId: agent, role: 'agent', scopes: [], kind: 'human' as const };

    it('a self hold: the person is the approver, no phone push, normal expiry, decided only by their own tap', async () => {
      const b = boot();
      const e = await hire();
      const created: unknown[] = [];
      b.events.on(HOLD_CREATED_EVENT, (x) => created.push(x));
      const { holdId, approverIds, expiresAt } = await browserHold(b, e.id);
      expect(approverIds).toEqual([agent]);
      expect(b.ports.push).not.toHaveBeenCalled();
      expect(expiresAt.getTime() - Date.now()).toBeGreaterThan(23 * 3600_000);
      expect(created).toEqual([expect.objectContaining({ holdId, selfApprove: true, approverIds: [agent] })]);
      // Not their own tap → refused.
      expect((await b.holds.decide(holdId, agentActor, { action: 'approve' })).refused?.kind).toBe('refusal.not_an_approver');
      // Someone else's tap marker → refused.
      expect((await withHumanAction(owner, () => b.holds.decide(holdId, agentActor, { action: 'approve' }))).refused?.kind).toBe('refusal.not_an_approver');
      const ok = await withHumanAction(agent, () => b.holds.decide(holdId, agentActor, { action: 'approve' }));
      expect(ok.status).toBe('approved');
    });

    it('"Allow for this session" on a T2 browser step makes a panel_session grant for that origin only', async () => {
      const b = boot();
      const e = await hire();
      const { holdId } = await browserHold(b, e.id);
      const endsAt = new Date(Date.now() + 30 * 60_000);
      const res = await withHumanAction(agent, () => b.holds.decide(holdId, agentActor, { action: 'approve', forSession: { endsAt } }));
      const [g] = await sql`SELECT tier, tool, mode, source, limits, expires_at FROM ai_employee_grants WHERE id = ${res.grantId ?? null}`;
      expect(g).toMatchObject({ tier: 2, tool: null, mode: 'auto', source: 'panel_session', limits: { origins: ['https://seller.example.com'] } });
      expect(new Date(g.expires_at).getTime()).toBe(endsAt.getTime());
      // A commit step never gets a session grant.
      const commit = await browserHold(b, e.id, { args: { origin: 'https://seller.example.com', commit: true } });
      const r2 = await withHumanAction(agent, () => b.holds.decide(commit.holdId, agentActor, { action: 'approve', forSession: { endsAt } }));
      expect(r2.grantId ?? null).toBeNull();
    });

    it('a changed page: the old hold becomes stale and the new one links to it', async () => {
      const b = boot();
      const e = await hire();
      const old = await browserHold(b, e.id);
      await withHumanAction(agent, () => b.holds.decide(old.holdId, agentActor, { action: 'approve' }));
      const fresh = await browserHold(b, e.id, { supersedesHoldId: old.holdId });
      expect((await b.holds.get(old.holdId))?.status).toBe('stale');
      expect(holdMeta((await b.holds.get(fresh.holdId))!)).toEqual({ selfApprove: true, supersedesHoldId: old.holdId });
      expect(b.journal.write).toHaveBeenCalledWith(expect.objectContaining({ kind: 'hold_decision', holdId: old.holdId, after: { status: 'stale', supersededBy: fresh.holdId } }));
    });

    it('an approved browser step waits for the device, runs once when it is back, never twice', async () => {
      const script = [{ calls: [{ name: 'browser_click', args: { origin: 'https://seller.example.com', ref: 'e1' } }] }, { text: 'Clicked.' }];
      const bHoldsRef: { current?: HoldsService } = {};
      const b = boot(script, async (i) => {
        if (i.tool !== 'browser_click' || i.approvedHoldId) return null;
        const { holdId } = await bHoldsRef.current!.create({ organizationId: org, employeeId: i.actor.employee!.id, runId: i.step!.runId, tool: i.tool, tier: 2, args: i.args, argsHash: 'h', preview: textRef('hold.page_submit'), reason: textRef('hold.page_submit') });
        return { isError: true, data: policyBlockedResult(policyHold(textRef('hold.page_submit'), holdId) as any, i.tool) as any };
      });
      bHoldsRef.current = b.holds;
      const e = await hire();
      b.device.isOnline.mockResolvedValue(true);
      const { runId } = await enqueue(b, e.id);
      expect(await b.engine.execute(runId)).toBe('parked');
      const [hold] = await sql`SELECT id FROM ai_employee_holds WHERE run_id = ${runId}`;
      // Approved from the phone while Chrome is offline: nothing runs, the run waits for the device.
      b.device.isOnline.mockResolvedValue(false);
      await b.holds.decide(hold.id, human, { action: 'approve' });
      await until(async () => (await runRow(runId)).status === 'queued');
      expect(await b.engine.execute(runId)).toBe('parked');
      expect((await runRow(runId)).status).toBe('waiting_device');
      expect((await sql`SELECT status FROM ai_employee_holds WHERE id = ${hold.id}`)[0].status).toBe('approved');
      // Back online: the reaper resumes it and the click runs once under the hold.
      b.device.isOnline.mockResolvedValue(true);
      expect((await b.engine.reapRuns()).requeued).toBe(1);
      expect(await b.engine.execute(runId)).toBe('done');
      expect(b.calls.filter((c) => c.tool === 'browser_click' && c.approvedHoldId === hold.id)).toHaveLength(1);
      expect((await sql`SELECT status FROM ai_employee_holds WHERE id = ${hold.id}`)[0].status).toBe('executed');
    });

    it('an approved browser step whose hold expired while offline is closed, never run late', async () => {
      const script = [{ calls: [{ name: 'browser_click', args: { origin: 'https://seller.example.com', ref: 'e1' } }] }, { text: 'Gave up.' }];
      const bHoldsRef: { current?: HoldsService } = {};
      const b = boot(script, async (i) => {
        if (i.tool !== 'browser_click' || i.approvedHoldId) return null;
        const { holdId } = await bHoldsRef.current!.create({ organizationId: org, employeeId: i.actor.employee!.id, runId: i.step!.runId, tool: i.tool, tier: 2, args: i.args, argsHash: 'h', preview: textRef('hold.page_submit'), reason: textRef('hold.page_submit') });
        return { isError: true, data: policyBlockedResult(policyHold(textRef('hold.page_submit'), holdId) as any, i.tool) as any };
      });
      bHoldsRef.current = b.holds;
      const e = await hire();
      b.device.isOnline.mockResolvedValue(true);
      const { runId } = await enqueue(b, e.id);
      await b.engine.execute(runId);
      const [hold] = await sql`SELECT id FROM ai_employee_holds WHERE run_id = ${runId}`;
      b.device.isOnline.mockResolvedValue(false);
      await b.holds.decide(hold.id, human, { action: 'approve' });
      await until(async () => (await runRow(runId)).status === 'queued');
      await sql`UPDATE ai_employee_holds SET expires_at = now() - interval '1 minute' WHERE id = ${hold.id}`;
      expect(await b.engine.execute(runId)).toBe('done');
      expect(b.calls.filter((c) => c.approvedHoldId)).toHaveLength(0);
      expect((await sql`SELECT status FROM ai_employee_holds WHERE id = ${hold.id}`)[0].status).toBe('expired');
      expect(b.journal.write).toHaveBeenCalledWith(expect.objectContaining({ kind: 'hold_expired', holdId: hold.id }));
    });

    it('the panel employee: one per person, acts as kind extension, browser caps, no digest, Stop emits events', async () => {
      const b = boot(Array.from({ length: 50 }, () => ({ calls: [{ name: 'get_lead', args: { leadId } }] })));
      const id1 = await b.engine.ensurePanelEmployee(org, agent);
      expect(await b.engine.ensurePanelEmployee(org, agent)).toBe(id1);
      const { runId } = await b.engine.enqueue({ organizationId: org, employeeId: id1, trigger: 'chat', dutyKind: 'browser_panel', instruction: 'Save the list', triggeredBy: agent, startOrigin: 'https://seller.example.com' } as any);
      // WS8 R2: the start origin is on the checkpoint from the first row and survives the run's saves.
      expect((await runRow(runId)).checkpoint.startOrigin).toBe('https://seller.example.com');
      await b.engine.execute(runId);
      expect((await runRow(runId)).checkpoint.startOrigin).toBe('https://seller.example.com');
      expect(b.ports.actorFor).toHaveBeenCalledWith(expect.objectContaining({ sponsorUserId: agent, template: 'browser_panel' }));
      // Panel runs bill the Agent pool and use the browser caps (40 steps, not 12).
      expect(b.ports.generate).toHaveBeenCalledWith(expect.objectContaining({ pool: 'agent' }));
      expect((await runRow(runId)).steps_used).toBe(40);
      const events: string[] = [];
      b.events.on(STOP_ALL_EVENT, () => events.push('stop_all'));
      b.events.on(RUN_STOPPED_EVENT, () => events.push('run_stopped'));
      const { runId: r2 } = await b.engine.enqueue({ organizationId: org, employeeId: id1, trigger: 'chat', dutyKind: 'browser_panel' } as any);
      await b.engine.stopAll(org, { kind: 'human', userId: owner }, id1);
      expect(events).toEqual(['run_stopped', 'stop_all']);
      expect((await runRow(r2)).status).toBe('stopped');
    });

    it('erasure also empties the lead\'s captured data-set rows', async () => {
      const [lead] = await sql`INSERT INTO leads (organization_id, name) VALUES (${org}, 'Mehta Stones') RETURNING id`;
      const [ds] = await sql`INSERT INTO capture_datasets (organization_id, key, label) VALUES (${org}, ${'cpwd-' + org.slice(0, 8)}, 'CPWD') RETURNING id`.catch(() => [null]);
      if (!ds) return; // capture tables not migrated locally
      await sql`INSERT INTO capture_dataset_rows (dataset_id, organization_id, row_key, data, lead_id) VALUES (${ds.id}, ${org}, 'k1', ${JSON.stringify({ phone: '9811100011' })}::text::jsonb, ${lead.id})`;
      await new ErasureService(database).eraseLead(org, lead.id);
      const [row] = await sql`SELECT data FROM capture_dataset_rows WHERE dataset_id = ${ds.id}`;
      expect(row.data).toEqual({});
    });
  });
});
