import { ForbiddenException } from '@nestjs/common';
import {
  McpPlatformControlExecutor,
  runnableInOrganization,
} from './mcp-platform-control.executor.js';
import { McpPlatformExecutor } from './mcp-platform.executor.js';
import { MCP_PLATFORM_TOOLS, MCP_GATE_ACCESS_TOOLS } from './mcp-platform.tools.js';
import { MCP_TOOLS } from './mcp-tools.catalog.js';
import type { McpActor } from './mcp-tool.util.js';

const ORG = '11111111-1111-4111-8111-111111111111';

const actor = (over: Partial<McpActor> = {}): McpActor => ({
  organizationId: ORG,
  userId: '22222222-2222-4222-8222-222222222222',
  role: 'owner',
  scopes: ['*'],
  apiKeyId: 'k',
  ...over,
});

function dbReturning(rows: unknown[]) {
  const chain: any = {
    select: () => chain,
    from: () => chain,
    where: () => chain,
    limit: async () => rows,
  };
  return { db: chain };
}

function makeControl(orgRows: unknown[] = [{ id: ORG }]) {
  const runner = { run: jest.fn(async () => ({ ok: true })) };
  const accessLog = { record: jest.fn(async () => undefined), list: jest.fn(async () => ({ items: [] })) };
  const control = new McpPlatformControlExecutor(
    dbReturning(orgRows) as never,
    {} as never,
    accessLog as never,
    {} as never,
    runner as never,
  );
  return { control, runner, accessLog };
}

describe('Platform Control MCP tools', () => {
  it('all Super Admin control tools are platform tools (hidden for everyone else)', () => {
    const platform = new Set(MCP_PLATFORM_TOOLS.map((t) => t.name));
    for (const n of ['push_platform_template', 'run_tool_in_organization', 'save_platform_template', 'rollback_platform_template'])
      expect(platform.has(n)).toBe(true);
    // The org's own log is visible to org owners (gate-access list), not a platform tool.
    expect(platform.has('get_platform_access_log')).toBe(false);
    expect(MCP_GATE_ACCESS_TOOLS.some((t) => t.name === 'get_platform_access_log')).toBe(true);
    expect(MCP_TOOLS.some((t) => t.name === 'run_tool_in_organization')).toBe(true);
  });

  it('push / sync / rollback need confirm', () => {
    for (const n of ['push_platform_template', 'sync_platform_template', 'rollback_platform_template']) {
      const def = MCP_TOOLS.find((t) => t.name === n)!;
      // confirm stays a parameter; it is only optional for dryRun (checked in the executor)
      expect(Object.keys((def.inputSchema as any).properties)).toEqual(expect.arrayContaining(['confirm', 'dryRun']));
    }
  });

  it('a real push without confirm is refused; a dry run needs none and writes nothing', async () => {
    const templates = {
      preview: jest.fn(async () => ({ results: [] })),
      push: jest.fn(async () => ({ applied: 1 })),
    };
    const control = new McpPlatformControlExecutor(
      dbReturning([]) as never,
      templates as never,
      { record: jest.fn() } as never,
      {} as never,
      { run: jest.fn() } as never,
    );
    const sa = actor({ superAdmin: true });
    await expect(control.dispatch(sa, 'push_platform_template', { templateId: 't', all: true })).rejects.toThrow();
    expect(templates.push).not.toHaveBeenCalled();
    const dry = await control.dispatch(sa, 'push_platform_template', { templateId: 't', all: true, dryRun: true });
    expect(dry).toMatchObject({ dryRun: true });
    expect(templates.preview).toHaveBeenCalled();
    expect(templates.push).not.toHaveBeenCalled();
    await control.dispatch(sa, 'push_platform_template', { templateId: 't', all: true, confirm: true });
    expect(templates.push).toHaveBeenCalledTimes(1);
  });
});

describe('cross-org MCP guard (run_tool_in_organization)', () => {
  it('org tools can run inside an org; platform and gate tools can not', () => {
    expect(runnableInOrganization('update_ai_employee')).toBe(true);
    expect(runnableInOrganization('create_followup_rule')).toBe(true);
    expect(runnableInOrganization('run_tool_in_organization')).toBe(false);
    expect(runnableInOrganization('push_platform_template')).toBe(false);
    expect(runnableInOrganization('create_organization')).toBe(false);
    expect(runnableInOrganization('get_super_admin_access')).toBe(false);
    expect(runnableInOrganization('list_organizations')).toBe(false);
    expect(runnableInOrganization('no_such_tool')).toBe(false);
  });

  it('refuses an actor without Super Admin reach', async () => {
    const { control, runner } = makeControl();
    await expect(
      control.runInOrganization(actor(), { organizationId: ORG, tool: 'update_document_settings' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(runner.run).not.toHaveBeenCalled();
  });

  it('refuses a platform tool and an unknown organization', async () => {
    const { control, runner } = makeControl([]);
    const sa = actor({ superAdmin: true });
    await expect(
      control.runInOrganization(sa, { organizationId: ORG, tool: 'create_organization' }),
    ).rejects.toThrow('can not be run');
    await expect(
      control.runInOrganization(sa, { organizationId: ORG, tool: 'update_document_settings' }),
    ).rejects.toThrow('Organization not found');
    expect(runner.run).not.toHaveBeenCalled();
  });

  it('runs the tool in the target org as Super Admin and logs the change for the tenant', async () => {
    const { control, runner, accessLog } = makeControl();
    const sa = actor({ superAdmin: true, organizationId: '33333333-3333-4333-8333-333333333333' });
    const res = await control.runInOrganization(sa, {
      organizationId: ORG,
      tool: 'update_document_settings',
      arguments: { companyName: 'X' },
    });
    expect(runner.run).toHaveBeenCalledWith(ORG, sa.userId, 'update_document_settings', { companyName: 'X' });
    expect(res).toMatchObject({ organizationId: ORG, tool: 'update_document_settings' });
    expect(accessLog.record).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: ORG, channel: 'mcp', action: 'update_document_settings' }),
    );
  });

  it('a read inside an org is not logged', async () => {
    const { control, accessLog } = makeControl();
    await control.runInOrganization(actor({ superAdmin: true }), { organizationId: ORG, tool: 'get_document_settings' });
    expect(accessLog.record).not.toHaveBeenCalled();
  });

  it('the org access log is only for owner / admin', async () => {
    const { control, accessLog } = makeControl();
    await expect(control.dispatch(actor({ role: 'agent' }), 'get_platform_access_log', {})).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await control.dispatch(actor({ role: 'admin' }), 'get_platform_access_log', {});
    expect(accessLog.list).toHaveBeenCalledWith(expect.objectContaining({ organizationId: ORG }));
  });

  it('McpPlatformExecutor refuses Platform Control tools for a non Super Admin user', async () => {
    const { control, runner } = makeControl();
    const platform = new McpPlatformExecutor(
      dbReturning([{ isSuperAdmin: false }]) as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      undefined, // live upgrade service
      control,
    );
    await expect(
      platform.dispatch(actor(), 'run_tool_in_organization', { organizationId: ORG, tool: 'update_document_settings' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(platform.dispatch(actor(), 'push_platform_template', { templateId: 'x', confirm: true })).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(runner.run).not.toHaveBeenCalled();
  });
});
