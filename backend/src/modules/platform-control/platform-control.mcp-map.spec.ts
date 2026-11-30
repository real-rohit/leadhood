import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MCP_TOOLS } from '../mcp/mcp-tools.catalog.js';
import { MCP_PLATFORM_TOOLS } from '../mcp/mcp-platform.tools.js';
import { PlatformControlController } from './platform-control.controller.js';
import { PLATFORM_CONTROL_MCP_MAP } from './platform-control.mcp-map.js';

const tools = new Map(MCP_TOOLS.map((t) => [t.name, t]));
const platformTools = new Set(MCP_PLATFORM_TOOLS.map((t) => t.name));

describe('every Platform Control action maps to a real MCP tool', () => {
  it('each web API route has a tool', () => {
    const routes = Object.getOwnPropertyNames(PlatformControlController.prototype).filter((n) => n !== 'constructor');
    const missing = routes.filter((r) => !(r in PLATFORM_CONTROL_MCP_MAP.controller));
    expect(missing).toEqual([]);
  });

  it('each screen action (platformControlApi) has a tool', () => {
    const src = readFileSync(
      join(__dirname, '../../../../frontend/src/components/platform-control/api.ts'),
      'utf8',
    );
    const body = src.slice(src.indexOf('export const platformControlApi'));
    const keys = [...body.matchAll(/^ {2}([a-zA-Z]+): /gm)].map((m) => m[1]);
    expect(keys.length).toBeGreaterThan(10);
    const missing = keys.filter((k) => !(k in PLATFORM_CONTROL_MCP_MAP.client));
    expect(missing).toEqual([]);
  });

  it('every mapped tool exists, and the Super Admin ones are platform tools (hidden for everyone else)', () => {
    const all = [...Object.values(PLATFORM_CONTROL_MCP_MAP.controller), ...Object.values(PLATFORM_CONTROL_MCP_MAP.client)];
    expect(all.filter((t) => !tools.has(t))).toEqual([]);
    // The org's own log (owner / admin) and list_tenants (gated by Tenants access: Leadhood owners / admins, Super Admins).
    const tenantOwn = new Set(['get_platform_access_log', 'list_tenants']);
    expect(all.filter((t) => !tenantOwn.has(t) && !platformTools.has(t))).toEqual([]);
  });

  it('writes that change tenants offer a dry run and ask the AI to show first', () => {
    for (const name of ['push_platform_template', 'sync_platform_template', 'rollback_platform_template']) {
      const def = tools.get(name)!;
      expect(Object.keys((def.inputSchema as any).properties)).toContain('dryRun');
      expect(def.description).toMatch(/dryRun=true first/);
      expect(def.description).toMatch(/show the user/);
    }
    for (const name of ['save_platform_template', 'run_tool_in_organization', 'detach_platform_template']) {
      expect(tools.get(name)!.description).toMatch(/show|Show|Tell the user/);
    }
  });

  it('tool names follow one pattern', () => {
    const names = [...new Set([...Object.values(PLATFORM_CONTROL_MCP_MAP.controller), ...Object.values(PLATFORM_CONTROL_MCP_MAP.client)])];
    for (const n of names) expect(n).toMatch(/^(get|list|save|capture|preview|push|sync|rollback|archive|detach|check|run)_[a-z_]+$/);
  });
});
