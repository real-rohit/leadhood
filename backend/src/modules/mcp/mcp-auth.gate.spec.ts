import { McpAuthService } from './mcp-auth.service.js';

/** Super Admin gate (plan 9.3): "Also for my AI" opens Super Admin tools on the person's own MCP connection. */
function service(key: Record<string, unknown>, elevation: { id: string } | null) {
  const row = { userId: 'u1', role: 'owner', permissions: [], isSuperAdmin: false, deletedAt: null };
  const db = { db: { select: () => ({ from: () => ({ where: () => ({ limit: async () => [row] }) }) }) } };
  const elevations = { activeMcpElevation: jest.fn(async () => elevation) };
  return { auth: new McpAuthService({ resolveKey: async () => key } as any, db as any, elevations as any), elevations };
}

const base = { id: 'k1', organizationId: 'stone-expert', createdByUserId: 'u1', scopes: ['*'], allOrganizations: true, clientType: 'claude', name: 'Claude' };

describe('MCP auth: Super Admin gate session', () => {
  it('an unlocked owner gets Super Admin on their own all-orgs connection (made in another org)', async () => {
    const { auth, elevations } = service(base, { id: 'el-1' });
    const actor = await auth.authenticate({ authorization: 'Bearer t' });
    expect(elevations.activeMcpElevation).toHaveBeenCalledWith('u1');
    expect(actor).toMatchObject({ superAdmin: true, superAdminElevationId: 'el-1', organizationId: 'stone-expert' });
  });

  it('nothing without an open MCP gate session', async () => {
    const { auth } = service(base, null);
    const actor = await auth.authenticate({ authorization: 'Bearer t' });
    expect(actor?.superAdmin).toBeUndefined();
    expect(actor?.superAdminElevationId).toBeUndefined();
  });

  it('never for a capture key or a one-org connection', async () => {
    for (const key of [{ ...base, clientType: 'capture' }, { ...base, allOrganizations: false }]) {
      const { auth, elevations } = service(key, { id: 'el-1' });
      const actor = await auth.authenticate({ authorization: 'Bearer t' });
      expect(actor?.superAdmin).toBeUndefined();
      expect(elevations.activeMcpElevation).not.toHaveBeenCalled();
    }
  });
});
