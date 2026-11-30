import { ForbiddenException } from '@nestjs/common';
import { McpAssistantExecutor } from './mcp-assistant.executor.js';
import { MCP_ASSISTANT_TOOLS } from './mcp-assistant.tools.js';
import { WATCH_SETTING_FIELDS } from '../assistant/assistant-settings.util.js';

function make() {
  const watch = {
    getSettings: jest.fn(async () => ({ enabled: true })),
    getSettingsMeta: jest.fn(async () => ({ enabled: { byUserId: 'u1', byName: 'Local Admin', at: 't' } })),
    updateSettings: jest.fn(async (_org: string, _actor: unknown, patch: unknown) => patch),
  };
  const health = { report: jest.fn(async () => ({ status: 'ok' })) };
  const none = {} as never;
  // 18 services before orgHealth (see the executor constructor).
  const exec = new McpAssistantExecutor(none, watch as never, none, none, none, none, none, none, none, none, none, none, none, none, none, none, none, none, health as never, none);

  return { exec, watch, health };
}

const owner = { organizationId: 'org', userId: 'u1', role: 'owner' } as never;
const agent = { organizationId: 'org', userId: 'u2', role: 'agent' } as never;

describe('McpAssistantExecutor — AI Agent settings + health (WS-F)', () => {
  it('update_agent_watch_settings tool schema carries every org setting field', () => {
    const def = MCP_ASSISTANT_TOOLS.find((t) => t.name === 'update_agent_watch_settings')!;
    const props = Object.keys((def.inputSchema as { properties: object }).properties);
    // USD caps are offered in credits (the MCP edge turns them back into USD).
    const asCredits: Record<string, string> = {
      assistantDailyUsd: 'assistantDailyCredits',
      memberDailyBudgetUsd: 'memberDailyBudgetCredits',
    };
    expect(props.sort()).toEqual([...WATCH_SETTING_FIELDS].map((f) => asCredits[f] ?? f).sort());
  });

  it('passes only setting fields and the actor (provenance) to updateSettings', async () => {
    const { exec, watch } = make();
    await exec.dispatch(owner, 'update_agent_watch_settings', {
      quoteMode: 'off',
      copilotRules: ['Reply in Hinglish'],
      nudges: { going_cold: false },
      organization: 'Stone eXpert',
      bogus: 1,
    });
    expect(watch.updateSettings).toHaveBeenCalledWith(
      'org',
      { userId: 'u1', role: 'owner' },
      { quoteMode: 'off', copilotRules: ['Reply in Hinglish'], nudges: { going_cold: false } },
    );
  });

  it('get_agent_watch_settings returns settings with setBy', async () => {
    const { exec } = make();
    await expect(exec.dispatch(owner, 'get_agent_watch_settings', {})).resolves.toEqual({
      settings: { enabled: true },
      setBy: { enabled: { byUserId: 'u1', byName: 'Local Admin', at: 't' } },
    });
  });

  it('get_agent_health_report is owner/admin only and honours fresh', async () => {
    const { exec, health } = make();
    await expect(exec.dispatch(agent, 'get_agent_health_report', {})).rejects.toBeInstanceOf(ForbiddenException);
    await exec.dispatch(owner, 'get_agent_health_report', { fresh: true });
    expect(health.report).toHaveBeenCalledWith('org', { fresh: true });
  });
});
