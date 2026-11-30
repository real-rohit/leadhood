import { MCP_TOOLS } from './mcp-tools.catalog.js';
import {
  resolveWebMcpSettings,
  toWebMcpTool,
  webMcpScopesForRole,
  webMcpToolDefs,
} from './webmcp.util.js';

const names = (defs: { name: string }[]) => new Set(defs.map((d) => d.name));

describe('WebMCP tools', () => {
  it('is off unless turned on', () => {
    expect(resolveWebMcpSettings(undefined)).toEqual({ enabled: false, allowChanges: false });
    expect(webMcpToolDefs(['*'], resolveWebMcpSettings({}))).toEqual([]);
  });

  it('read-only mode hands over only read tools', () => {
    const defs = webMcpToolDefs(['*'], { enabled: true, allowChanges: false });
    expect(defs.length).toBeGreaterThan(50);
    expect(defs.every((d) => d.annotations?.readOnlyHint === true)).toBe(true);
    expect(names(defs).has('search_leads')).toBe(true);
    expect(names(defs).has('create_task')).toBe(false);
  });

  it('never hands over delete tools, raw audio or its own switch', () => {
    const defs = webMcpToolDefs(['*'], { enabled: true, allowChanges: true });
    const got = names(defs);
    expect(got.has('create_task')).toBe(true);
    for (const def of MCP_TOOLS) {
      if (def.annotations?.destructiveHint === true || def.scope?.endsWith('.delete')) {
        expect(got.has(def.name)).toBe(false);
      }
    }
    expect(got.has('delete_lead')).toBe(false);
    expect(got.has('get_call_recording')).toBe(false);
    expect(got.has('update_webmcp_settings')).toBe(false);
  });

  it('drops tools the org switched off', () => {
    const defs = webMcpToolDefs(['*'], { enabled: true, allowChanges: false }, new Set(['search_leads']));
    expect(names(defs).has('search_leads')).toBe(false);
  });

  it('an agent gets only their app areas, writes only for day-to-day work', () => {
    const scopes = webMcpScopesForRole('agent', true);
    expect(scopes).toContain('leads.write');
    expect(scopes).toContain('tasks.write');
    expect(scopes).not.toContain('dashboards.write');
    expect(scopes).not.toContain('settings.read');
    const got = names(webMcpToolDefs(scopes, { enabled: true, allowChanges: true }));
    expect(got.has('get_org_settings')).toBe(false);
    expect(got.has('create_broadcast')).toBe(false);
    expect(webMcpScopesForRole('agent', false).some((s) => s.endsWith('.write'))).toBe(false);
    expect(webMcpScopesForRole('owner', false)).toEqual(['*']);
  });

  it('marks results untrusted and changes consequential', () => {
    const read = toWebMcpTool(MCP_TOOLS.find((t) => t.name === 'search_leads')!);
    expect(read.annotations).toEqual({ readOnlyHint: true, untrustedContentHint: true });
    const write = toWebMcpTool(MCP_TOOLS.find((t) => t.name === 'create_task')!);
    expect(write.annotations).toEqual({
      readOnlyHint: false,
      untrustedContentHint: true,
      consequentialHint: true,
    });
  });
});
