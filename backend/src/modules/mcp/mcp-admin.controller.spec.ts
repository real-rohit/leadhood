import { Reflector } from '@nestjs/core';
import { PermissionsGuard } from '../../core/auth/rbac/permissions.guard.js';
import { McpAdminController } from './mcp-admin.controller.js';

function ctx(handler: keyof McpAdminController, role: string) {
  return {
    // eslint-disable-next-line @typescript-eslint/unbound-method
    getHandler: () => McpAdminController.prototype[handler],
    getClass: () => McpAdminController,
    switchToHttp: () => ({
      getRequest: () => ({
        user: { id: 'u1', isSuperAdmin: false },
        membership: { role, permissions: [] },
      }),
    }),
  } as any;
}

describe('McpAdminController permissions', () => {
  const guard = new PermissionsGuard(new Reflector());

  it.each(['owner', 'admin', 'manager', 'agent'])(
    'lets a %s connect and manage their own AI',
    (role) => {
      for (const h of [
        'consent',
        'connectInfo',
        'listKeys',
        'updateKey',
        'revokeKey',
        'audit',
      ] as const) {
        expect(guard.canActivate(ctx(h, role))).toBe(true);
      }
    },
  );

  it('keeps rotating the org secret for owner/admin only', () => {
    expect(guard.canActivate(ctx('rotateOauth', 'manager'))).toBe(false);
    expect(guard.canActivate(ctx('rotateOauth', 'agent'))).toBe(false);
    expect(guard.canActivate(ctx('rotateOauth', 'admin'))).toBe(true);
  });
});

describe('McpAdminController own-connections scope', () => {
  const keys = {
    listKeys: jest.fn().mockResolvedValue([]),
    revokeKey: jest.fn().mockResolvedValue({ ok: true }),
    setAllOrganizations: jest.fn().mockResolvedValue({ ok: true }),
    listAudit: jest.fn().mockResolvedValue([]),
  };
  const oauth = {
    publicUrls: () => ({ mcpUrl: 'https://api.ventaiq.si/api/mcp' }),
    ensureOrgClient: jest
      .fn()
      .mockResolvedValue({ clientId: 'c1', clientSecret: 's1' }),
  };
  const controller = new McpAdminController(keys as any, oauth as any);
  const req = (role: string, isSuperAdmin = false) => ({
    organizationId: 'org1',
    hostname: 'api.ventaiq.si',
    user: { id: 'u1', isSuperAdmin },
    membership: { role, permissions: [] },
  });

  beforeEach(() => jest.clearAllMocks());

  it('a manager sees only their own connections and no org secret', async () => {
    const info = await controller.connectInfo(req('manager'));
    expect(keys.listKeys).toHaveBeenCalledWith('org1', 'u1');
    expect(info.canManage).toBe(false);
    expect(info.oauth.clientSecret).toBeNull();
    await controller.revokeKey(req('agent'), 'k1');
    expect(keys.revokeKey).toHaveBeenCalledWith('org1', 'k1', 'u1');
  });

  it('owner, admin and super admin see every connection and the secret', async () => {
    for (const r of [req('owner'), req('admin'), req('agent', true)]) {
      const info = await controller.connectInfo(r);
      expect(keys.listKeys).toHaveBeenLastCalledWith('org1', undefined);
      expect(info.canManage).toBe(true);
      expect(info.oauth.clientSecret).toBe('s1');
    }
  });
});
