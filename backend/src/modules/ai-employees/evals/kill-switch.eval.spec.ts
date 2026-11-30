/**
 * WS7 eval 7 — kill switch and undo (plan §5.6/§5.9, v2-02 #7).
 *
 * - Stop all lands between any two calls of a run that is in flight: the next call never happens.
 * - Stop all cancels what was scheduled: pending holds, wake-ups (a due one does not fire), and a
 *   run queued afterwards does not run. The gate refuses the stopped employee on every call.
 * - Undo restores the `before` snapshot (a reassignment goes back, a note is removed), once.
 */
import { EventEmitter2 } from '@nestjs/event-emitter';
import { AssistantHistoryService } from '../../assistant/assistant-history.service.js';
import { textRef } from '../contracts.js';
import { HoldsService } from '../holds/holds.service.js';
import { JournalService } from '../journal/journal.service.js';
import { MemoryService } from '../memory/memory.service.js';
import { WakeupsService } from '../wakeups/wakeups.service.js';
import { EmployeeBudgetService } from '../engine/employee-budget.service.js';
import {
  EnginePortsRegistry,
  type EngineToolCallInput,
} from '../engine/engine-ports.js';
import { RunEngineService } from '../engine/run-engine.service.js';
import { StaffCapsService } from '../engine/staff-caps.service.js';
import { EMPLOYEE_UNDO_DAYS, undoPlanFor } from '../undo/undo-plan.util.js';
import {
  actorMaker,
  createEvalOrg,
  describeDb,
  dropEvalOrg,
  gateCall,
  grant,
  hireEmployee,
  makeGate,
  openEvalDb,
  outcomeOf,
  type EvalOrg,
} from './eval-harness-spec.js';

jest.setTimeout(120_000);

describe('Undo plans (pure)', () => {
  const row = (over: Record<string, unknown> = {}) => ({
    id: 'r1',
    kind: 'write',
    tool: 'assign_lead',
    leadId: 'lead-1',
    before: { assignedUserId: 'ravi' },
    after: { assignedUserId: 'amit' },
    undo: null,
    createdAt: new Date(),
    ...over,
  });
  it('a reassignment goes back to the before value', () => {
    expect(undoPlanFor(row())).toEqual({
      ok: true,
      tool: 'assign_lead',
      args: { leadId: 'lead-1', userId: 'ravi' },
    });
  });
  it('is refused after 7 days, twice, on an erased row, or for a deny', () => {
    const old = new Date(
      Date.now() - (EMPLOYEE_UNDO_DAYS * 86_400_000 + 60_000),
    );
    expect(undoPlanFor(row({ createdAt: old }))).toEqual({
      ok: false,
      reason: 'too_old',
    });
    expect(undoPlanFor(row(), new Date(), true)).toEqual({
      ok: false,
      reason: 'already_undone',
    });
    expect(undoPlanFor(row({ erasedAt: new Date() }))).toEqual({
      ok: false,
      reason: 'erased',
    });
    expect(undoPlanFor(row({ kind: 'deny' }))).toEqual({
      ok: false,
      reason: 'not_a_write',
    });
  });
});

type Step = {
  text?: string;
  calls?: Array<{ name: string; args: Record<string, unknown> }>;
};

function memoryRedis() {
  const kv = new Map<string, string>();
  const client = {
    expire: jest.fn(async () => 1),
    del: jest.fn(async (k: string) => (kv.delete(k) ? 1 : 0)),
  };
  return {
    kv,
    getClient: () => client,
    get: jest.fn(async (k: string) => kv.get(k) ?? null),
    set: jest.fn(async (k: string, v: string) => (kv.set(k, v), 'OK' as const)),
    setIfNotExists: jest.fn(async (k: string, v: string) =>
      kv.has(k) ? false : (kv.set(k, v), true),
    ),
  };
}

describeDb()('Kill switch and undo (database)', () => {
  const e = openEvalDb();
  let o: EvalOrg;
  const journal = new JournalService(e.database);

  function boot(
    script: Step[],
    behave: (i: EngineToolCallInput) => Promise<void> | void = () => undefined,
  ) {
    const events = new EventEmitter2();
    const registry = new EnginePortsRegistry();
    const holds = new HoldsService(e.database, events, registry, journal);
    const calls: EngineToolCallInput[] = [];
    let seq = 0;
    const ports = {
      generate: jest.fn(async () => {
        const s = script.shift() ?? { text: 'Done.' };
        return {
          text: s.text ?? '',
          tokens: 10,
          toolCalls: (s.calls ?? []).map((c) => ({
            id: `c${++seq}`,
            type: 'function' as const,
            function: { name: c.name, arguments: JSON.stringify(c.args) },
          })),
        };
      }),
      callTool: jest.fn(async (i: EngineToolCallInput) => {
        calls.push(i);
        await behave(i);
        return { isError: false, data: { ok: true } };
      }),
      toolDefs: () => [],
      tierOf: (tool: string) =>
        ({ add_lead_note: 1, create_task: 1, send_message: 3 })[tool] ?? 6,
      actorFor: jest.fn(async (i: any) => ({
        organizationId: i.organizationId,
        userId: i.sponsorUserId,
        role: 'owner',
        scopes: [],
        kind: 'ai_employee' as const,
        employee: {
          id: i.employeeId,
          runId: i.runId,
          stepNo: i.stepNo,
          depth: i.depth,
          profile: i.profile,
        },
      })),
      push: jest.fn(async () => undefined),
      effectExists: jest.fn(async () => null as boolean | null),
    };
    registry.register(ports as any);
    const wakeups = new WakeupsService(
      e.database,
      { check: async () => ({ outcome: 'allow' }) } as any,
      journal,
    );
    const engine = new RunEngineService(
      e.database,
      memoryRedis() as any,
      { add: jest.fn(async () => ({})), remove: jest.fn(async () => 1) } as any,
      holds,
      { isOn: async () => true } as any,
      registry,
      new EmployeeBudgetService(e.database),
      wakeups,
      new MemoryService(e.database),
      new StaffCapsService(e.database),
      journal,
      { isOnline: jest.fn(async () => false), send: jest.fn() } as never,
      events,
    );
    return { engine, holds, wakeups, calls, registry, ports };
  }

  const enqueue = (b: ReturnType<typeof boot>, employeeId: string) =>
    b.engine.enqueue({
      organizationId: o.org,
      employeeId,
      trigger: 'manual',
      dutyKind: 'task',
      instruction: 'Look after the follow-ups',
    } as any);
  const runStatus = async (id: string) =>
    (await e.client`SELECT status FROM ai_employee_runs WHERE id = ${id}`)[0]
      .status;
  const human = () => ({ kind: 'human' as const, userId: o.owner });

  beforeAll(async () => {
    o = await createEvalOrg(e, 'kill');
  });
  afterAll(async () => {
    await dropEvalOrg(e, o);
    await e.client.end();
  });

  it('Stop all in the middle of a run: the call in flight finishes, the next one never happens', async () => {
    const emp = await hireEmployee(e, o, { template: 'followup_desk' });
    const stopAll = () => b.engine.stopAll(o.org, human());
    const b: ReturnType<typeof boot> = boot(
      [
        {
          calls: [
            {
              name: 'add_lead_note',
              args: { leadId: o.leadA, content: 'Called' },
            },
            { name: 'create_task', args: { title: 'Visit', leadId: o.leadA } },
          ],
        },
        {
          calls: [
            { name: 'send_message', args: { leadId: o.leadA, content: 'Hi' } },
          ],
        },
      ],
      async (i) => {
        if (i.tool === 'add_lead_note') await stopAll();
      },
    );
    const { runId } = await enqueue(b, emp);
    await b.engine.execute(runId);
    expect(b.calls.map((c) => c.tool)).toEqual(['add_lead_note']);
    expect(await runStatus(runId)).toBe('stopped');
    // The gate refuses the stopped employee on every call, reads included.
    await grant(e, o, emp, 0, 'auto', { limits: { scope: { leads: 'all' } } });
    const { gate } = makeGate(e);
    const a = actorMaker(o, emp, () => runId);
    expect(
      outcomeOf(await gateCall(gate, a(), 'search_leads', { query: 'x' })),
    ).toBe('refusal.stopped');
    await b.engine.resumeAll(o.org, human());
  });

  it('Stop all cancels the scheduled work: holds, wake-ups (a due one never fires), later runs', async () => {
    const emp = await hireEmployee(e, o, { template: 'followup_desk' });
    const b = boot([]);
    const { holdId } = await b.holds.create({
      organizationId: o.org,
      employeeId: emp,
      tool: 'assign_lead',
      tier: 2,
      args: { leadId: o.leadA, userId: o.agent },
      argsHash: 'h',
      preview: textRef('hold.ask_mode'),
      reason: textRef('hold.ask_mode'),
    });
    const w = await b.wakeups.schedule({
      organizationId: o.org,
      employeeId: emp,
      fireAt: new Date(Date.now() + 3600_000),
      instruction: 'Call Sharma again',
      leadId: o.leadA,
    });
    expect(w.ok).toBe(true);
    const res = await b.engine.stopAll(o.org, human(), emp);
    expect(res.holds).toBeGreaterThanOrEqual(1);
    expect(res.wakeups).toBeGreaterThanOrEqual(1);
    // The wake-up's time comes: nothing fires.
    if (w.ok)
      await e.client`UPDATE ai_employee_wakeups SET fire_at = now() - interval '1 minute' WHERE id = ${w.wakeup.id}`;
    await b.engine.fireDueWakeups();
    expect(
      (
        await e.client`SELECT count(*)::int AS n FROM ai_employee_runs WHERE employee_id = ${emp} AND trigger = 'wakeup'`
      )[0].n,
    ).toBe(0);
    // The cancelled hold cannot be approved any more.
    const r = await b.holds.decide(
      holdId,
      {
        organizationId: o.org,
        userId: o.owner,
        role: 'owner',
        scopes: ['*'],
        kind: 'human',
      },
      { action: 'approve' },
    );
    expect(r.refused?.kind).toBe('refusal.hold_already_decided');
    // A run queued after the stop never runs a tool.
    const { runId } = await enqueue(b, emp);
    await b.engine.execute(runId);
    expect(b.calls).toEqual([]);
    expect(await runStatus(runId)).toBe('stopped');
    // Stop is journaled.
    expect(
      (
        await e.client`SELECT count(*)::int AS n FROM ai_employee_journal WHERE employee_id = ${emp} AND kind = 'stop'`
      )[0].n,
    ).toBe(1);
  });

  it('Undo restores the snapshot: the reassignment goes back and the note is removed, each once', async () => {
    const emp = await hireEmployee(e, o);
    const lead = (
      await e.client`INSERT INTO leads (organization_id, name, assigned_user_id) VALUES (${o.org}, 'Undo Lead', ${o.owner}) RETURNING id`
    )[0].id;
    const [note] =
      await e.client`INSERT INTO lead_notes (organization_id, lead_id, content) VALUES (${o.org}, ${lead}, 'AI wrote this') RETURNING id`;
    // What the employee did, as its journal shows it: moved the lead agent → owner, added a note.
    const moved = await journal.write({
      organizationId: o.org,
      employeeId: emp,
      kind: 'write',
      actorKind: 'ai_employee',
      tool: 'assign_lead',
      tier: 2,
      leadId: lead,
      argsHash: 'a',
      before: { assignedUserId: o.agent },
      after: { assignedUserId: o.owner },
    });
    const noted = await journal.write({
      organizationId: o.org,
      employeeId: emp,
      kind: 'write',
      actorKind: 'ai_employee',
      tool: 'add_lead_note',
      tier: 1,
      leadId: lead,
      argsHash: 'b',
      after: { noteId: note.id },
    });
    const registry = new EnginePortsRegistry();
    registry.register({
      callTool: jest.fn(async (i: EngineToolCallInput) => {
        if (i.tool !== 'assign_lead') return { isError: true, data: {} };
        await e.client`UPDATE leads SET assigned_user_id = ${String(i.args.userId)} WHERE id = ${String(i.args.leadId)}`;
        return { isError: false, data: { ok: true } };
      }),
    } as any);
    const history = new AssistantHistoryService(
      e.database,
      memoryRedis() as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      undefined,
      registry,
      journal,
    );
    const viewer = {
      organizationId: o.org,
      userId: o.owner,
      role: 'owner',
    } as any;

    const first = await history.undoEmployee(viewer, { rowId: moved!.id });
    expect(first.undone).toEqual([moved!.id]);
    expect(
      (await e.client`SELECT assigned_user_id FROM leads WHERE id = ${lead}`)[0]
        .assigned_user_id,
    ).toBe(o.agent);
    const second = await history.undoEmployee(viewer, { rowId: moved!.id });
    expect(second.skipped).toEqual([
      { rowId: moved!.id, reason: 'already_undone' },
    ]);

    await history.undoEmployee(viewer, { rowId: noted!.id });
    expect(
      await e.client`SELECT id FROM lead_notes WHERE id = ${note.id}`,
    ).toHaveLength(0);
    // Each undo is journaled as the person's own action, and the chain still verifies.
    expect(
      (
        await e.client`SELECT count(*)::int AS n FROM ai_employee_journal WHERE employee_id = ${emp} AND kind = 'undo'`
      )[0].n,
    ).toBe(2);
    expect(await journal.verifyChain(o.org, emp)).toBeNull();
  });

  it('only the owner, an admin or a boss can undo; an agent cannot', async () => {
    const emp = await hireEmployee(e, o);
    const row = await journal.write({
      organizationId: o.org,
      employeeId: emp,
      kind: 'write',
      actorKind: 'ai_employee',
      tool: 'assign_lead',
      tier: 2,
      leadId: o.leadA,
      argsHash: 'c',
      before: { assignedUserId: o.agent },
    });
    const history = new AssistantHistoryService(
      e.database,
      memoryRedis() as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      undefined,
      new EnginePortsRegistry(),
      journal,
    );
    await expect(
      history.undoEmployee(
        { organizationId: o.org, userId: o.agent, role: 'agent' } as any,
        { rowId: row!.id },
      ),
    ).rejects.toThrow();
  });
});
