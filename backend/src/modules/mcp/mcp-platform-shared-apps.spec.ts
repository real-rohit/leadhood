import { McpPlatformExecutor } from './mcp-platform.executor.js';
import { MCP_PLATFORM_TOOLS } from './mcp-platform.tools.js';
import type { McpActor } from './mcp-tool.util.js';

const SOURCE = '11111111-1111-4111-8111-111111111111';

describe('MCP platform-shared connected apps', () => {
  const superAdmin = {
    organizationId: 'org',
    userId: 'u1',
    role: 'owner',
    scopes: ['settings.read', 'settings.write'],
    superAdmin: true,
    superAdminElevationId: 'gate-1',
  } as unknown as McpActor;

  const make = (isSuperAdmin = true) => {
    const apps = {
      sharedOverview: jest.fn(async () => ({ providers: [] })),
      setShared: jest.fn(async () => ({ providers: [] })),
    };
    const db = {
      db: {
        select: () => ({ from: () => ({ where: () => ({ limit: async () => [{ isSuperAdmin }] }) }) }),
      },
    };
    const exec = new McpPlatformExecutor(db as any, {} as any, {} as any, {} as any, apps as any);
    return { exec, apps };
  };

  it('are platform tools (Super Admin connections only)', () => {
    const names = MCP_PLATFORM_TOOLS.map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining(['get_shared_connected_apps', 'set_shared_connected_app']));
  });

  it('reads and sets the shared source; setting needs confirm', async () => {
    const { exec, apps } = make();
    expect(exec.handles('set_shared_connected_app')).toBe(true);
    await exec.dispatch(superAdmin, 'get_shared_connected_apps', {});
    expect(apps.sharedOverview).toHaveBeenCalled();
    await expect(
      exec.dispatch(superAdmin, 'set_shared_connected_app', { provider: 'heygen', organizationId: SOURCE }),
    ).rejects.toThrow();
    await exec.dispatch(superAdmin, 'set_shared_connected_app', { provider: 'heygen', organizationId: SOURCE, confirm: true });
    expect(apps.setShared).toHaveBeenCalledWith('heygen', SOURCE, 'u1');
    await exec.dispatch(superAdmin, 'set_shared_connected_app', { provider: 'heygen', organizationId: null, confirm: true });
    expect(apps.setShared).toHaveBeenLastCalledWith('heygen', null, 'u1');
  });

  it('refuses a caller who is not a super admin', async () => {
    const { exec, apps } = make(false);
    const owner = { organizationId: 'org', userId: 'u2', role: 'owner', scopes: ['settings.write'] } as McpActor;
    await expect(exec.dispatch(owner, 'get_shared_connected_apps', {})).rejects.toThrow(
      'Only Leadhood super admins can do this.',
    );
    expect(apps.sharedOverview).not.toHaveBeenCalled();
  });
});
