import {
  McpOnboardingAgentExecutor,
  ONBOARDING_AGENT,
} from './mcp-onboarding-agent.executor';
import { McpMemoryExecutor } from './mcp-memory.executor';
import { MCP_ONBOARDING_AGENT_TOOLS } from './mcp-onboarding-agent.tools';
import { MCP_MEMORY_TOOLS } from './mcp-memory.tools';
import { MCP_TOOLS } from './mcp-tools.catalog';
import { MemoryService } from '../memory/memory.service';
import { ORG_MODULES, moduleForMcpTool } from '../admin/org-modules.registry';
import { toolTier } from '../ai-employees/policy/tiers';
import type { McpActor } from './mcp-tool.util';

const actor: McpActor = {
  organizationId: '00000000-0000-4000-8000-000000000001',
  userId: '00000000-0000-4000-8000-000000000002',
  role: 'owner',
  grantedPermissions: [],
  scopes: ['*'],
  apiKeyId: 'k1',
  clientType: 'claude',
};

function refWith(token: unknown, value: unknown) {
  return {
    get: jest.fn((t: unknown) => (t === token ? value : undefined)),
  } as any;
}

describe('McpOnboardingAgentExecutor', () => {
  const agent = {
    getSession: jest.fn().mockResolvedValue({ sessionId: 's1' }),
    turn: jest.fn().mockResolvedValue({ sessionId: 's1' }),
    answer: jest.fn().mockResolvedValue({ sessionId: 's1' }),
  };
  const ex = new McpOnboardingAgentExecutor(refWith(ONBOARDING_AGENT, agent));
  beforeEach(() => jest.clearAllMocks());

  it('handles exactly its CONTRACT tools', () => {
    expect(MCP_ONBOARDING_AGENT_TOOLS.map((t) => t.name).sort()).toEqual(
      [
        'confirm_onboarding_change',
        'get_onboarding_session',
        'goto_onboarding_step',
        'send_onboarding_message',
        'undo_onboarding_change',
        'update_onboarding_answer',
      ].sort(),
    );
    for (const t of MCP_ONBOARDING_AGENT_TOOLS)
      expect(ex.handles(t.name)).toBe(true);
    expect(ex.handles('get_onboarding_costs')).toBe(false);
  });

  it('maps each tool to the agent service as the caller', async () => {
    await ex.dispatch(actor, 'get_onboarding_session', {});
    expect(agent.getSession).toHaveBeenCalledWith(actor, 'mcp');
    await ex.dispatch(actor, 'send_onboarding_message', {
      text: '  go back  ',
    });
    expect(agent.turn).toHaveBeenLastCalledWith(actor, {
      text: 'go back',
      channel: 'mcp',
    });
    await ex.dispatch(actor, 'goto_onboarding_step', {
      step: 'company_profile',
    });
    expect(agent.turn).toHaveBeenLastCalledWith(actor, {
      action: { type: 'goto_step', step: 'company_profile' },
      channel: 'mcp',
    });
    await ex.dispatch(actor, 'confirm_onboarding_change', { confirm: false });
    expect(agent.turn).toHaveBeenLastCalledWith(actor, {
      action: { type: 'cancel' },
      channel: 'mcp',
    });
    await ex.dispatch(actor, 'confirm_onboarding_change', { confirm: true });
    expect(agent.turn).toHaveBeenLastCalledWith(actor, {
      action: { type: 'confirm' },
      channel: 'mcp',
    });
    await ex.dispatch(actor, 'undo_onboarding_change', {});
    expect(agent.turn).toHaveBeenLastCalledWith(actor, {
      action: { type: 'undo' },
      channel: 'mcp',
    });
    await ex.dispatch(actor, 'update_onboarding_answer', {
      step: 'business_identity',
      field: 'industry',
      value: 'Marble',
    });
    expect(agent.answer).toHaveBeenCalledWith(actor, {
      step: 'business_identity',
      field: 'industry',
      value: 'Marble',
      channel: 'mcp',
    });
  });

  it('refuses missing arguments', async () => {
    await expect(
      ex.dispatch(actor, 'send_onboarding_message', {}),
    ).rejects.toThrow('text is required');
    await expect(
      ex.dispatch(actor, 'confirm_onboarding_change', {}),
    ).rejects.toThrow('confirm');
    await expect(
      ex.dispatch(actor, 'update_onboarding_answer', { step: 'x' }),
    ).rejects.toThrow('required');
  });
});

describe('McpMemoryExecutor', () => {
  const memory = {
    search: jest.fn().mockResolvedValue({}),
    timeline: jest.fn().mockResolvedValue({}),
    add: jest.fn().mockResolvedValue({}),
    edit: jest.fn().mockResolvedValue({}),
    remove: jest.fn().mockResolvedValue({}),
    restore: jest.fn().mockResolvedValue({}),
    forgetAbout: jest.fn().mockResolvedValue({}),
    settings: jest.fn().mockResolvedValue({}),
    updateSettings: jest.fn().mockResolvedValue({}),
    blocks: jest.fn().mockResolvedValue([]),
    updateBlock: jest.fn().mockResolvedValue({}),
  };
  const ex = new McpMemoryExecutor(refWith(MemoryService, memory));
  const v = {
    organizationId: actor.organizationId,
    userId: actor.userId,
    role: 'owner',
  };
  beforeEach(() => jest.clearAllMocks());

  it('handles exactly its CONTRACT tools', () => {
    expect(MCP_MEMORY_TOOLS.map((t) => t.name).sort()).toEqual(
      [
        'search_memory_facts',
        'get_memory_fact_timeline',
        'add_memory_fact',
        'update_memory_fact',
        'delete_memory_fact',
        'restore_memory_fact',
        'forget_memory_about',
        'get_memory_settings',
        'update_memory_settings',
        'list_memory_blocks',
        'update_memory_block',
      ].sort(),
    );
    for (const t of MCP_MEMORY_TOOLS) expect(ex.handles(t.name)).toBe(true);
  });

  it('goes through MemoryService with the caller as viewer', async () => {
    await ex.dispatch(actor, 'search_memory_facts', {
      scopeKind: 'org',
      q: 'payment',
    });
    expect(memory.search).toHaveBeenCalledWith(v, {
      scopeKind: 'org',
      scopeId: undefined,
      q: 'payment',
      asOf: undefined,
      limit: undefined,
    });
    await ex.dispatch(actor, 'add_memory_fact', {
      scopeKind: 'org',
      text: 'We ship from Kishangarh',
    });
    expect(memory.add).toHaveBeenCalledWith(
      v,
      expect.objectContaining({
        scopeKind: 'org',
        text: 'We ship from Kishangarh',
      }),
    );
    await ex.dispatch(actor, 'delete_memory_fact', { factId: 'f1' });
    expect(memory.remove).toHaveBeenCalledWith(v, 'f1');
    await ex.dispatch(actor, 'update_memory_block', {
      scopeKind: 'org',
      label: 'business',
      text: 'B2B marble',
    });
    expect(memory.updateBlock).toHaveBeenCalledWith(v, {
      scopeKind: 'org',
      scopeId: undefined,
      label: 'business',
      text: 'B2B marble',
    });
  });

  it('partial updates send only the given keys (definedOnly)', async () => {
    await ex.dispatch(actor, 'update_memory_fact', {
      factId: 'f1',
      pinned: true,
    });
    expect(memory.edit).toHaveBeenCalledWith(v, 'f1', { pinned: true });
    await ex.dispatch(actor, 'update_memory_settings', {
      surfaces: { reply: false, junk: 'x' },
    });
    expect(memory.updateSettings).toHaveBeenCalledWith(v, {
      surfaces: { reply: false },
    });
    await expect(
      ex.dispatch(actor, 'update_memory_settings', {}),
    ).rejects.toThrow('at least one');
    await expect(
      ex.dispatch(actor, 'update_memory_fact', { factId: 'f1' }),
    ).rejects.toThrow('text or pinned');
  });
});

describe('catalog wiring of the new tools', () => {
  const names = [...MCP_ONBOARDING_AGENT_TOOLS, ...MCP_MEMORY_TOOLS].map(
    (t) => t.name,
  );

  it('every tool is in the catalog with an English description', () => {
    const catalog = new Set(MCP_TOOLS.map((t) => t.name));
    for (const n of names) expect(catalog.has(n)).toBe(true);
  });

  it('the org-module regexes own the new tools (flag off → hidden)', () => {
    for (const t of MCP_ONBOARDING_AGENT_TOOLS)
      expect(moduleForMcpTool(t.name)?.key).toBe('agentLedOnboarding');
    for (const t of MCP_MEMORY_TOOLS)
      expect(moduleForMcpTool(t.name)?.key).toBe('agentMemoryV2');
    // and no older tool was swept in by them
    const owned = MCP_TOOLS.filter((t) =>
      ['agentLedOnboarding', 'agentMemoryV2'].includes(
        moduleForMcpTool(t.name)?.key ?? '',
      ),
    ).map((t) => t.name);
    expect(owned.sort()).toEqual([...names].sort());
    // Owner 2026-11-11: onboarding chat and memory v2 on for every org.
    expect(
      ORG_MODULES.find((m) => m.key === 'agentLedOnboarding')?.default,
    ).toBe(true);
    expect(ORG_MODULES.find((m) => m.key === 'agentMemoryV2')?.default).toBe(true);
  });

  it('tiers: reads T0, writes T8', () => {
    for (const t of [...MCP_ONBOARDING_AGENT_TOOLS, ...MCP_MEMORY_TOOLS]) {
      const expected = t.annotations?.readOnlyHint ? 0 : 8;
      expect([t.name, toolTier(t.name)]).toEqual([t.name, expected]);
    }
  });
});
