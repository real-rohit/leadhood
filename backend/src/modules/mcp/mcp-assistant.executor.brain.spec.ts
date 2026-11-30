import { ForbiddenException } from '@nestjs/common';
import { BRAIN_TOOLS, McpAssistantExecutor } from './mcp-assistant.executor.js';
import { MCP_ASSISTANT_TOOLS } from './mcp-assistant.tools.js';

const ORG = '00000000-0000-4000-8000-000000000000';
const OWNER = '11111111-1111-4111-8111-111111111111';
const MANAGER = '22222222-2222-4222-8222-222222222222';
const AGENT = '33333333-3333-4333-8333-333333333333';
const OTHER = '44444444-4444-4444-8444-444444444444';

const actor = (userId: string, role: string) => ({ organizationId: ORG, userId, role, scopes: ['*'], apiKeyId: 'k' });

function build(visible: Set<string> | 'all') {
  const memory = {
    list: jest.fn(async (_v, userId) => ({ userId })),
    add: jest.fn(async () => ({ id: 'm1' })),
    update: jest.fn(async () => ({ id: 'm1' })),
    remove: jest.fn(async () => ({ ok: true })),
    restore: jest.fn(async () => ({ id: 'm1' })),
    clearAll: jest.fn(async () => ({ ok: true, removed: 2 })),
    updateSummary: jest.fn(async () => ({ text: 'x' })),
  };
  const history = { list: jest.fn(async () => ({ items: [], nextCursor: null })), csv: jest.fn(async () => 'a,b'), undo: jest.fn(async () => ({ ok: true })) };
  const health = { member: jest.fn(async () => ({ budget: { pct: 1 } })) };
  const brain = {
    team: jest.fn(async () => ({ rows: [{ userId: AGENT }] })),
    visibleMembers: jest.fn(async () => [{ userId: AGENT, name: 'A', agentOn: true }]),
    map: jest.fn(async () => ({ memories: 1 })),
    schedules: jest.fn(async () => ({ rows: [] })),
    toggle: jest.fn(async () => ({ rows: [] })),
    setOf: jest.fn(async () => visible),
  };
  const briefs = {
    get: jest.fn(async () => ({ access: 'full' })),
    update: jest.fn(async () => ({ access: 'full' })),
    preview: jest.fn(async () => ({ text: '', blocks: [] })),
  };
  const none = {} as never;
  // Constructor order (briefs is last): directives…autopilot (7), budget, assist, companion, queue, suggestions, memory, history, health, brain, coach, callSummaries, orgHealth.
  const exec = new McpAssistantExecutor(none, none, none, none, none, none, none, none, none, none, none, none, memory as never, history as never, health as never, brain as never, none, none, none, briefs as never);
  return { exec, memory, history, health, brain, briefs };
}

describe('McpAssistantExecutor — AI Brain tools', () => {
  it('declares every brain tool and routes it through the executor', () => {
    const names = new Set(MCP_ASSISTANT_TOOLS.map((t) => t.name));
    for (const t of BRAIN_TOOLS) expect(names.has(t)).toBe(true);
    const { exec } = build('all');
    for (const t of BRAIN_TOOLS) expect(exec.handles(t)).toBe(true);
  });

  it('self reads are on reports.read so agent dashboards may call them', () => {
    const scope = (n: string) => MCP_ASSISTANT_TOOLS.find((t) => t.name === n)?.scope;
    for (const n of ['get_agent_memory', 'get_agent_schedules', 'get_agent_history', 'get_agent_member_health', 'get_agent_brain_map']) expect(scope(n)).toBe('reports.read');
    expect(scope('get_agent_brain_team')).toBe('team.read');
  });

  it('userId defaults to the caller', async () => {
    const { exec, memory, brain } = build(new Set([AGENT]));
    await exec.dispatch(actor(AGENT, 'agent'), 'get_agent_memory', {});
    expect(memory.list).toHaveBeenCalledWith(expect.objectContaining({ userId: AGENT }), AGENT);
    expect(brain.setOf).not.toHaveBeenCalled();
  });

  it('an agent cannot open another member', async () => {
    const { exec } = build(new Set([AGENT]));
    await expect(exec.dispatch(actor(AGENT, 'agent'), 'get_agent_memory', { userId: OTHER })).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('a manager reaches their own set only', async () => {
    const { exec, history } = build(new Set([MANAGER, AGENT]));
    await exec.dispatch(actor(MANAGER, 'manager'), 'get_agent_history', { userId: AGENT, limit: 999 });
    expect(history.list).toHaveBeenCalledWith(expect.anything(), AGENT, expect.objectContaining({ limit: 200 }));
    await expect(exec.dispatch(actor(MANAGER, 'manager'), 'get_agent_history', { userId: OTHER })).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('owner reaches anyone; history csv format returns text', async () => {
    const { exec, history } = build('all');
    const out = await exec.dispatch(actor(OWNER, 'owner'), 'get_agent_history', { userId: OTHER, format: 'csv' });
    expect(out).toEqual({ csv: 'a,b' });
    expect(history.csv).toHaveBeenCalled();
  });

  it('clear needs confirm=true', async () => {
    const { exec, memory } = build('all');
    await expect(exec.dispatch(actor(OWNER, 'owner'), 'clear_agent_memory', { userId: AGENT })).rejects.toBeInstanceOf(ForbiddenException);
    await exec.dispatch(actor(OWNER, 'owner'), 'clear_agent_memory', { userId: AGENT, confirm: true });
    expect(memory.clearAll).toHaveBeenCalled();
  });

  it('team strip: directors and managers get rows, agents only their member list', async () => {
    const { exec, brain } = build('all');
    expect(await exec.dispatch(actor(AGENT, 'agent'), 'get_agent_brain_team', {})).toEqual({ rows: [], members: expect.any(Array) });
    expect(brain.team).not.toHaveBeenCalled();
    const out = (await exec.dispatch(actor(OWNER, 'owner'), 'get_agent_brain_team', {})) as { rows: unknown[] };
    expect(out.rows).toHaveLength(1);
  });

  it('summary edits are always the caller (self only)', async () => {
    const { exec, memory } = build('all');
    await exec.dispatch(actor(OWNER, 'owner'), 'update_agent_memory_summary', { userId: AGENT, text: 'hi' });
    expect(memory.updateSummary).toHaveBeenCalledWith(expect.anything(), OWNER, 'hi');
  });

  it('update_agent_schedule passes key / on / until to the single toggle path', async () => {
    const { exec, brain } = build(new Set([AGENT]));
    await exec.dispatch(actor(AGENT, 'agent'), 'update_agent_schedule', { key: 'nudge.stale', on: false, until: '2026-11-05T00:00:00Z' });
    expect(brain.toggle).toHaveBeenCalledWith(expect.anything(), AGENT, 'nudge.stale', false, '2026-11-05T00:00:00Z');
  });
});

describe('McpAssistantExecutor — Morning Brief tools', () => {
  it('declares the three tools and routes them to AssistantBriefService with the caller as the default member', async () => {
    const names = new Set(MCP_ASSISTANT_TOOLS.map((t) => t.name));
    for (const n of ['get_member_brief', 'update_member_brief', 'preview_member_brief']) expect(names.has(n)).toBe(true);
    const { exec, briefs } = build('all');
    await exec.dispatch(actor(AGENT, 'agent'), 'get_member_brief', {});
    expect(briefs.get).toHaveBeenCalledWith({ organizationId: ORG, userId: AGENT, role: 'agent' }, AGENT);
    await exec.dispatch(actor(OWNER, 'owner'), 'preview_member_brief', { userId: AGENT, brief: { note: 'Draft' } });
    expect(briefs.preview).toHaveBeenCalledWith(expect.objectContaining({ userId: OWNER }), AGENT, { note: 'Draft' });
  });

  it('update passes only the brief fields that were sent (never the whole args object)', async () => {
    const { exec, briefs } = build('all');
    await exec.dispatch(actor(OWNER, 'owner'), 'update_member_brief', {
      userId: AGENT,
      note: 'Focus on builders',
      sections: [{ id: 'pulse', on: false }],
      listRemove: { custom: ['old'] },
      time: undefined,
      organization: 'Stone eXpert',
      bogus: 1,
    });
    expect(briefs.update).toHaveBeenCalledWith(expect.objectContaining({ userId: OWNER, role: 'owner' }), AGENT, {
      note: 'Focus on builders',
      sections: [{ id: 'pulse', on: false }],
      listRemove: { custom: ['old'] },
    });
  });
});
