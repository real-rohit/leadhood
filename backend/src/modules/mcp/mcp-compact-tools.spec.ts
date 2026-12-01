import { McpProtocolService } from './mcp-protocol.service.js';
import { listMcpToolsForActor } from './mcp-tools.list.js';
import {
  COMPACT_CORE_TOOLS,
  compactToolList,
  searchTools,
} from './mcp-compact-tools.js';
import type { McpActor } from './mcp-tool.util.js';

const all = listMcpToolsForActor({ scopes: ['*'] } as McpActor);

describe('compact MCP tool surface (ChatGPT)', () => {
  it('lists only real tool names as core tools', () => {
    const names = new Set(all.map((t) => t.name));
    expect(COMPACT_CORE_TOOLS.filter((n) => !names.has(n))).toEqual([]);
  });

  it('keeps tools/list small', () => {
    const list = compactToolList(all);
    expect(list.length).toBe(COMPACT_CORE_TOOLS.length + 2);
    expect(JSON.stringify({ tools: list }).length).toBeLessThan(250_000);
  });

  it('finds tools outside the core list', () => {
    const found = searchTools(all, 'proforma', 5).map((t) => t.name);
    expect(found.some((n) => n.includes('proforma'))).toBe(true);
  });

  const actor = {
    organizationId: 'org-1',
    scopes: ['*'],
    clientType: 'chatgpt',
  } as McpActor;
  const executor = {
    visibleTools: jest.fn(async () => all),
    call: jest.fn(async (_a: McpActor, name: string, args: unknown) => ({
      content: [{ type: 'text', text: JSON.stringify({ name, args }) }],
    })),
  };
  const auth = {
    accessibleOrganizations: jest.fn(async () => [
      { id: 'org-1', name: 'One', isDefault: true },
    ]),
    actorForOrganization: jest.fn(async (a: McpActor) => a),
  };
  const protocol = new McpProtocolService(executor as any, auth as any);
  const rpc = async (method: string, params: Record<string, unknown>, a = actor) =>
    (await protocol.handle({ jsonrpc: '2.0', id: 1, method, params }, a))
      .payload as any;

  it('gives ChatGPT the compact list and others the full list', async () => {
    const chatgpt = await rpc('tools/list', {});
    expect(chatgpt.result.tools.map((t: any) => t.name)).toContain('find_tools');
    expect(chatgpt.result.tools.length).toBeLessThan(150);
    const claude = await rpc('tools/list', {}, { ...actor, clientType: 'claude' });
    expect(claude.result.tools.length).toBe(all.length);
  });

  it('use_tool runs the named tool with its arguments', async () => {
    await rpc('tools/call', {
      name: 'use_tool',
      arguments: { name: 'list_proformas', arguments: { limit: 3 } },
    });
    expect(executor.call).toHaveBeenLastCalledWith(
      expect.anything(),
      'list_proformas',
      { limit: 3 },
    );
  });

  it('find_tools returns names with schemas', async () => {
    const res = await rpc('tools/call', {
      name: 'find_tools',
      arguments: { query: 'vendor prices' },
    });
    const body = JSON.parse(res.result.content[0].text);
    expect(body.tools.length).toBeGreaterThan(0);
    expect(body.tools[0].inputSchema).toBeDefined();
    expect(executor.call).not.toHaveBeenCalledWith(
      expect.anything(),
      'find_tools',
      expect.anything(),
    );
  });
});
