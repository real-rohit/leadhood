import 'reflect-metadata';
import { McpCoverageExecutor } from './mcp-coverage.executor.js';
import { MCP_COVERAGE_TOOLS } from './mcp-coverage.tools.js';
import { MCP_TOOLS } from './mcp-tools.catalog.js';
import { AI_ORCHESTRATION_SETTINGS, AI_TUNEUP_GUIDE, AI_TUNEUP_LOG_TOOLS, buildAiTuneupPrompt } from './ai-orchestration-guide.js';

const owner = { organizationId: 'org', userId: 'owner-1', role: 'owner', scopes: ['*'], apiKeyId: 'key-1' };
const admin = { ...owner, userId: 'admin-1', role: 'admin' };
const manager = { ...owner, userId: 'mgr-1', role: 'manager' };
const agent = { ...owner, userId: 'agent-1', role: 'agent' };

const TUNEUP_TOOLS = [
  'get_ai_tuneup',
  'run_ai_tuneup_task',
  'decide_ai_tuneup_task',
  'complete_ai_tuneup_task',
  'skip_ai_tuneup_task',
  'list_ai_tuneup_history',
  'get_ai_tuneup_settings',
  'update_ai_tuneup_settings',
];
const LOG_TOOLS = ['inspect_ai_calls', 'get_ai_decision_trace', 'get_ai_harness_stats', 'list_ai_reply_samples'];

function executor(deps: Record<string, unknown>) {
  const ex = Object.create(McpCoverageExecutor.prototype) as McpCoverageExecutor;
  Object.assign(ex as any, deps);
  return ex;
}

function tuneupMock() {
  return {
    getCurrent: jest.fn().mockResolvedValue({
      weekNo: 2,
      weekLabel: 'Mistakes & judge',
      tasks: [{ key: 'label_mistakes', status: 'pending' }, { key: 'judge_precision', status: 'pending' }],
      canAct: true,
      prompt: 'Run this week...',
    }),
    refreshTask: jest.fn().mockResolvedValue({ findings: { nothingToDo: false }, steps: [], mcpTools: [], ownerPart: null, spendCapHeadroom: { dailyCapUsd: 5, spentTodayUsd: 1, remainingUsd: 4 } }),
    decide: jest.fn().mockResolvedValue({ key: 'label_mistakes', status: 'in_progress' }),
    complete: jest.fn().mockResolvedValue({ key: 'label_mistakes', status: 'done' }),
    skip: jest.fn().mockResolvedValue({ key: 'label_mistakes', status: 'skipped' }),
    history: jest.fn().mockResolvedValue([]),
    getSettings: jest.fn().mockResolvedValue({ enabled: true }),
    updateSettings: jest.fn().mockResolvedValue({ enabled: false }),
  };
}

describe('AI Tune-up + AI log MCP tools: catalogue', () => {
  const byName = new Map(MCP_TOOLS.map((t) => [t.name, t]));

  it('declares all 12 tools with the right scopes and hints', () => {
    for (const name of [...TUNEUP_TOOLS, ...LOG_TOOLS]) expect(byName.has(name)).toBe(true);
    for (const name of LOG_TOOLS) {
      const t = byName.get(name)!;
      expect(t.scope).toBe('ai.read');
      expect(t.annotations?.readOnlyHint).toBe(true);
      expect(t.description).toMatch(/Owner\/admin only/);
    }
    expect(byName.get('get_ai_tuneup')!.scope).toBe('ai.read');
    expect(byName.get('get_ai_tuneup')!.description).toMatch(/Call this FIRST/);
    for (const name of ['run_ai_tuneup_task', 'decide_ai_tuneup_task', 'complete_ai_tuneup_task', 'skip_ai_tuneup_task']) {
      expect(byName.get(name)!.scope).toBe('ai.write');
      expect(byName.get(name)!.annotations?.readOnlyHint).toBe(false);
    }
    expect(byName.get('get_ai_tuneup_settings')!.scope).toBe('settings.read');
    expect(byName.get('update_ai_tuneup_settings')!.scope).toBe('settings.write');
    expect(MCP_COVERAGE_TOOLS.some((t) => t.name === 'inspect_ai_calls')).toBe(true);
  });

  it('the guide area lists every Tune-up tool and the log map only names catalogue tools', () => {
    const area = AI_ORCHESTRATION_SETTINGS.find((s) => s.area === 'AI Tune-up')!;
    expect(area).toBeDefined();
    for (const name of [...TUNEUP_TOOLS, ...LOG_TOOLS]) expect([...area.mcpTools.read, ...area.mcpTools.write]).toContain(name);
    for (const tools of Object.values(AI_TUNEUP_LOG_TOOLS)) for (const name of tools) expect(LOG_TOOLS).toContain(name);
    expect(AI_TUNEUP_GUIDE).toMatch(/Call get_ai_tuneup first/);
    expect(AI_TUNEUP_GUIDE).toMatch(/decide_ai_tuneup_task/);
    expect(AI_TUNEUP_GUIDE).toMatch(/complete_ai_tuneup_task/);
    expect(AI_TUNEUP_GUIDE).toMatch(/costly/);
    expect(buildAiTuneupPrompt('Stone eXpert', 1, 'Money & cache')).toMatch(/^Run this week's Leadhood AI Tune-up for Stone eXpert \(week 1 of 4: Money & cache\)\./);
  });
});

describe('AI Tune-up MCP dispatch', () => {
  it('get_ai_tuneup returns the service payload plus guide, prompt and log tools per task', async () => {
    const tuneup = tuneupMock();
    const ex = executor({ tuneup });
    const out: any = await ex.dispatch(manager, 'get_ai_tuneup', { refresh: true, week: 3 });
    expect(tuneup.getCurrent).toHaveBeenCalledWith('org', expect.objectContaining({ userId: 'mgr-1', role: 'manager', via: 'mcp', apiKeyId: 'key-1' }), { refresh: true, week: 3 });
    expect(out.guide).toBe(AI_TUNEUP_GUIDE);
    expect(out.prompt).toBe('Run this week...');
    expect(out.logToolsByTask).toBe(AI_TUNEUP_LOG_TOOLS);
    expect(out.tasks[0].logTools).toEqual(AI_TUNEUP_LOG_TOOLS.label_mistakes);
  });

  it('builds the copy prompt from the org name when the service gives none', async () => {
    const tuneup = tuneupMock();
    tuneup.getCurrent.mockResolvedValue({ weekNo: 1, weekLabel: 'Money & cache', tasks: [] });
    const expected = buildAiTuneupPrompt('Stone eXpert', 1, 'Money & cache');
    const prompt = jest.fn().mockResolvedValue({ prompt: expected, mcpConnected: false, weekNo: 1 });
    const ex = executor({ tuneup: { ...tuneup, prompt } });
    const out: any = await ex.dispatch(owner, 'get_ai_tuneup', {});
    expect(prompt).toHaveBeenCalledWith('org');
    expect(out.prompt).toBe(expected);
  });

  it('run / decide / complete / skip call the same service methods as the controller', async () => {
    const tuneup = tuneupMock();
    const ex = executor({ tuneup });
    const actor = expect.objectContaining({ userId: 'admin-1', role: 'admin', via: 'mcp' });
    const run: any = await ex.dispatch(admin, 'run_ai_tuneup_task', { taskKey: 'label_mistakes' });
    expect(tuneup.refreshTask).toHaveBeenCalledWith('org', 'label_mistakes', actor);
    expect(run.logTools).toEqual(AI_TUNEUP_LOG_TOOLS.label_mistakes);
    await ex.dispatch(admin, 'decide_ai_tuneup_task', {
      taskKey: 'label_mistakes',
      choiceKey: 'confirmed',
      items: [{ id: 'm1', choiceKey: 'confirmed' }, { id: '', choiceKey: 'unsure' }, 'junk'],
    });
    expect(tuneup.decide).toHaveBeenCalledWith('org', 'label_mistakes', { choiceKey: 'confirmed', note: undefined, items: [{ id: 'm1', choiceKey: 'confirmed' }] }, actor);
    await ex.dispatch(admin, 'complete_ai_tuneup_task', { taskKey: 'label_mistakes', summary: '12 labelled' });
    expect(tuneup.complete).toHaveBeenCalledWith('org', 'label_mistakes', { summary: '12 labelled' }, actor);
    await ex.dispatch(admin, 'skip_ai_tuneup_task', { taskKey: 'label_mistakes', reason: 'no time' });
    expect(tuneup.skip).toHaveBeenCalledWith('org', 'label_mistakes', 'no time', actor);
    await ex.dispatch(admin, 'list_ai_tuneup_history', { weeks: 99 });
    expect(tuneup.history).toHaveBeenCalledWith('org', 26);
    await ex.dispatch(admin, 'get_ai_tuneup_settings', {});
    expect(tuneup.getSettings).toHaveBeenCalledWith('org');
    await ex.dispatch(admin, 'update_ai_tuneup_settings', { enabled: false, recipients: ['u1'], bogus: 1 });
    expect(tuneup.updateSettings).toHaveBeenCalledWith('org', actor, { enabled: false, recipients: ['u1'] });
  });

  it('refuses missing arguments readably', async () => {
    const ex = executor({ tuneup: tuneupMock() });
    await expect(ex.dispatch(owner, 'run_ai_tuneup_task', {})).rejects.toThrow(/taskKey/);
    await expect(ex.dispatch(owner, 'decide_ai_tuneup_task', { taskKey: 'x' })).rejects.toThrow(/choiceKey/);
    await expect(ex.dispatch(owner, 'complete_ai_tuneup_task', { taskKey: 'x' })).rejects.toThrow(/summary/);
    await expect(ex.dispatch(owner, 'skip_ai_tuneup_task', { taskKey: 'x' })).rejects.toThrow(/reason/);
    await expect(ex.dispatch(owner, 'update_ai_tuneup_settings', { bogus: 1 })).rejects.toThrow(/Nothing to change/);
  });

  it('managers may read the week but not act; agents may not even read', async () => {
    const tuneup = tuneupMock();
    const ex = executor({ tuneup, aiLogs: { inspectCalls: jest.fn() } });
    await expect(ex.dispatch(manager, 'get_ai_tuneup', {})).resolves.toBeDefined();
    for (const name of ['run_ai_tuneup_task', 'decide_ai_tuneup_task', 'complete_ai_tuneup_task', 'skip_ai_tuneup_task', 'get_ai_tuneup_settings', 'update_ai_tuneup_settings']) {
      await expect(ex.dispatch(manager, name, { taskKey: 'x', choiceKey: 'keep', summary: 's', reason: 'r', enabled: true })).rejects.toThrow(/Only an owner or admin/);
    }
    for (const name of LOG_TOOLS) {
      await expect(ex.dispatch(manager, name, { messageId: '00000000-0000-4000-8000-000000000000' })).rejects.toThrow(/Only an owner or admin/);
    }
    await expect(ex.dispatch(agent, 'get_ai_tuneup', {})).rejects.toThrow();
    expect(tuneup.refreshTask).not.toHaveBeenCalled();
  });
});

describe('AI log MCP dispatch', () => {
  it('passes trimmed arguments to the inspect service', async () => {
    const aiLogs = {
      inspectCalls: jest.fn().mockResolvedValue({ calls: [] }),
      decisionTrace: jest.fn().mockResolvedValue({}),
      harnessStats: jest.fn().mockResolvedValue({}),
      replySamples: jest.fn().mockResolvedValue({}),
    };
    const ex = executor({ aiLogs });
    await ex.dispatch(owner, 'inspect_ai_calls', { sinceHours: 48, operationType: ' general_chat ', limit: 500 });
    expect(aiLogs.inspectCalls).toHaveBeenCalledWith('org', expect.objectContaining({ sinceHours: 48, operationType: 'general_chat', limit: 500 }));
    await ex.dispatch(admin, 'get_ai_decision_trace', { conversationId: 'c1' });
    expect(aiLogs.decisionTrace).toHaveBeenCalledWith('org', { messageId: undefined, conversationId: 'c1' });
    await ex.dispatch(owner, 'get_ai_harness_stats', { weeksBack: 1 });
    expect(aiLogs.harnessStats).toHaveBeenCalledWith('org', { weeksBack: 1 });
    await ex.dispatch(owner, 'list_ai_reply_samples', { onlyUnlabelled: true, validateOutcome: 'blocked' });
    expect(aiLogs.replySamples).toHaveBeenCalledWith('org', expect.objectContaining({ onlyUnlabelled: true, validateOutcome: 'blocked' }));
  });
});
