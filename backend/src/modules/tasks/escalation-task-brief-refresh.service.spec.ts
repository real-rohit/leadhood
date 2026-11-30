import { EscalationTaskService } from './escalation-task.service.js';
import { TaskAgentBriefService } from './task-agent-brief.service.js';

/** Every string chunk and bound parameter of a drizzle SQL tree, flattened. */
function sqlParts(node: unknown, out: unknown[] = [], seen = new WeakSet<object>()): unknown[] {
  if (!node || typeof node !== 'object' || seen.has(node)) return out;
  seen.add(node);
  const n = node as Record<string, unknown>;
  // A raw template value (sql`${'x'}`) sits in queryChunks as a primitive, not a Param.
  if (Array.isArray(n.queryChunks)) for (const c of n.queryChunks) (c && typeof c === 'object' ? sqlParts(c, out, seen) : c !== undefined && out.push(c));
  if ('value' in n) {
    const v = n.value;
    if (Array.isArray(v)) out.push(...v);
    else if (v !== undefined && !(typeof v === 'object' && v !== null)) out.push(v);
    else if (v instanceof Date) out.push(v);
    else if (v && typeof v === 'object') sqlParts(v, out, seen);
  }
  if (!('queryChunks' in n) && !('value' in n)) for (const v of Object.values(n)) if (v && typeof v === 'object') sqlParts(v, out, seen);
  return out;
}

const OLD_BRIEF = { generatedAt: new Date(Date.now() - 60 * 60_000).toISOString(), customerSaid: 'x', doThis: 'y' };
const FRESH_BRIEF = { generatedAt: new Date(Date.now() - 2 * 60_000).toISOString(), customerSaid: 'x', doThis: 'y' };

describe('EscalationTaskService.refreshOpenBriefsForLead (background brief rewrite)', () => {
  function make(rows: unknown[]) {
    const wheres: unknown[] = [];
    const chain: any = {};
    for (const m of ['from', 'innerJoin', 'orderBy']) chain[m] = jest.fn(() => chain);
    chain.where = jest.fn((w: unknown) => {
      wheres.push(w);
      return chain;
    });
    chain.limit = jest.fn(async () => rows);
    const db = { select: jest.fn(() => chain) };
    const taskAgentBrief = {
      generateBrief: jest.fn().mockResolvedValue({ generatedAt: 'now', customerSaid: 'new', doThis: 'call' }),
      attachBriefToTask: jest.fn().mockResolvedValue(undefined),
    };
    const svc = new EscalationTaskService({ db } as any, { server: { to: () => ({ emit: () => undefined }) } } as any, {} as any, {} as any, taskAgentBrief as any);
    (svc as any).emitTaskUpdated = jest.fn();
    return { svc, taskAgentBrief, wheres };
  }

  it('rewrites briefs older than 10 min as a jsonb merge onto the live row, only while the task is still open; a fresh brief is skipped', async () => {
    const { svc, taskAgentBrief, wheres } = make([
      {
        id: 't-old',
        description: 'Customer asked for a call',
        escalationCategory: null,
        // Snapshot read before the (slow) model call — a remark written meanwhile must survive.
        metadata: { agentBrief: OLD_BRIEF, remarks: 'stale snapshot of the remark' },
        leadName: 'Ravi',
      },
      { id: 't-fresh', description: 'd', escalationCategory: null, metadata: { agentBrief: FRESH_BRIEF }, leadName: 'Ravi' },
    ]);
    const n = await svc.refreshOpenBriefsForLead({
      organizationId: 'org',
      leadId: 'lead-1',
      conversationId: 'conv-1',
      reason: 'context',
      internalSince: '2026-11-02T10:00:00Z',
    });
    expect(n).toBe(1);
    expect(taskAgentBrief.generateBrief).toHaveBeenCalledTimes(1);
    expect(taskAgentBrief.generateBrief).toHaveBeenCalledWith(
      expect.objectContaining({ taskId: 't-old', leadId: 'lead-1', conversationId: 'conv-1', internalSince: '2026-11-02T10:00:00Z', taskKind: 'backfill' }),
    );
    // Never the snapshot's metadata: only the extra key + the brief, merged server side, open tasks only.
    expect(taskAgentBrief.attachBriefToTask).toHaveBeenCalledWith(
      't-old',
      { agentBriefRefreshedReason: 'context' },
      expect.objectContaining({ doThis: 'call' }),
      { onlyWhileOpen: true },
    );
    const extra = taskAgentBrief.attachBriefToTask.mock.calls[0][1];
    expect(extra).not.toHaveProperty('remarks');
    expect(extra).not.toHaveProperty('agentBrief');
    // The lead's open work whichever way it was opened: conversation_id null OR this chat.
    const where = sqlParts(wheres[0]);
    expect(where).toContain('lead-1');
    expect(where).toContain('conv-1');
    expect(where.map(String).join(' ')).toContain('is null');
  });

  it('returns 0 and touches nothing when the lead has no open task', async () => {
    const { svc, taskAgentBrief } = make([]);
    expect(await svc.refreshOpenBriefsForLead({ organizationId: 'org', leadId: 'l', conversationId: 'c', reason: 'context' })).toBe(0);
    expect(taskAgentBrief.generateBrief).not.toHaveBeenCalled();
  });
});

describe('TaskAgentBriefService.attachBriefToTask (concurrent remark safe)', () => {
  function make(opts: { updated?: boolean } = {}) {
    const calls: { set?: Record<string, unknown>; where?: unknown } = {};
    const chain: any = {
      set: jest.fn((v: Record<string, unknown>) => {
        calls.set = v;
        return chain;
      }),
      where: jest.fn((w: unknown) => {
        calls.where = w;
        return chain;
      }),
      returning: jest.fn(async () => (opts.updated === false ? [] : [{ organizationId: 'org', leadId: 'lead-1', conversationId: 'conv-1' }])),
    };
    const db = { update: jest.fn(() => chain) };
    const events = { emit: jest.fn() };
    const svc = new TaskAgentBriefService({ db } as any, {} as any, undefined, events as any);
    return { svc, calls, events };
  }

  it('writes COALESCE(metadata,{}) || {extra, agentBrief} — a remark saved during generation is kept', async () => {
    const { svc, calls } = make();
    const brief = { generatedAt: 'now', customerSaid: 'wants 18 mm', doThis: 'confirm ₹85' } as any;
    await svc.attachBriefToTask('t-1', { agentBriefRefreshedReason: 'context' }, brief, { onlyWhileOpen: true });
    const metadata = calls.set!.metadata as unknown;
    expect(metadata).toHaveProperty('queryChunks'); // SQL expression, not a spread object
    const text = sqlParts(metadata).map(String).join(' ');
    expect(text).toContain('COALESCE(');
    expect(text).toContain("'{}'::jsonb");
    expect(text).toContain('||');
    const patch = sqlParts(metadata).find((p) => typeof p === 'string' && p.startsWith('{')) as string;
    expect(JSON.parse(patch)).toEqual({ agentBriefRefreshedReason: 'context', agentBrief: brief });
    // Background path: never onto a task completed / cancelled meanwhile.
    const where = sqlParts(calls.where);
    expect(where).toContain('t-1');
    expect(where).toEqual(expect.arrayContaining(['todo', 'in_progress', 'blocked']));
  });

  it('a user-triggered write (no onlyWhileOpen) has no status guard', async () => {
    const { svc, calls } = make();
    await svc.attachBriefToTask('t-2', null, { generatedAt: 'now' } as any);
    const where = sqlParts(calls.where);
    expect(where).toContain('t-2');
    expect(where).not.toContain('todo');
  });

  it('emits task.brief.ready once a real brief is written (AI Agent upgrades rule → brief)', async () => {
    const { svc, events } = make();
    await svc.attachBriefToTask('t-3', null, { customerSaid: 'wants rate', agentShould: 'call now', source: 'ai', generatedAt: 'now' } as any);
    expect(events.emit).toHaveBeenCalledWith('task.brief.ready', { organizationId: 'org', taskId: 't-3', leadId: 'lead-1', conversationId: 'conv-1' });
  });

  it('no event for a partial brief or when the task was closed meanwhile', async () => {
    const partial = make();
    await partial.svc.attachBriefToTask('t-4', null, { generatedAt: 'now' } as any);
    expect(partial.events.emit).not.toHaveBeenCalled();
    const closed = make({ updated: false });
    await closed.svc.attachBriefToTask('t-5', null, { customerSaid: 'x', agentShould: 'y', source: 'ai' } as any, { onlyWhileOpen: true });
    expect(closed.events.emit).not.toHaveBeenCalled();
  });
});
