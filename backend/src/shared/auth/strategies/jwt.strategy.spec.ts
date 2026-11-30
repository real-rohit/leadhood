import { ConfigService } from '@nestjs/config';
import { DatabaseService } from '../../../core/database/database.service.js';
import { JwtPayload, JwtStrategy } from './jwt.strategy.js';
import type { SuperAdminElevationService } from '../super-admin-gate/super-admin-elevation.service.js';

describe('JwtStrategy tenant context', () => {
  const payload: JwtPayload = {
    sub: 'user-1',
    email: 'admin@example.com',
    isSuperAdmin: true,
  };

  const elevationResolve = jest.fn().mockResolvedValue(null);

  function strategy(membership: { role: string; organizationId: string } | null = null) {
    const limit = jest.fn()
      .mockResolvedValueOnce([{ status: 'active', deletedAt: null }])
      .mockResolvedValueOnce(membership ? [membership] : []);
    const query = { from: jest.fn(), where: jest.fn(), limit };
    query.from.mockReturnValue(query);
    query.where.mockReturnValue(query);
    return new JwtStrategy(
      { get: () => 'test-jwt-secret' } as unknown as ConfigService,
      { db: { select: () => query } } as unknown as DatabaseService,
      { resolve: elevationResolve } as unknown as SuperAdminElevationService,
    );
  }

  it('keeps the selected tenant for a superadmin without membership', async () => {
    const user = await strategy().validate(
      { headers: { 'x-organization-id': 'tenant-1' } }, payload,
    );
    expect(user.organizationId).toBe('tenant-1');
    expect(user.isSuperAdmin).toBe(true);
    // Null role left lead/task scoping with an empty team (no leads loaded).
    expect(user.role).toBe('owner');
  });

  it('acts as owner even when the superadmin holds an agent role elsewhere', async () => {
    const user = await strategy().validate(
      { headers: { 'x-organization-id': 'tenant-1' } },
      { ...payload, organizationId: 'own-tenant', role: 'agent' },
    );
    expect(user.organizationId).toBe('tenant-1');
    expect(user.role).toBe('owner');
  });

  it('keeps an unscoped platform admin outside tenant mode', async () => {
    const user = await strategy().validate({ headers: {} }, payload);
    expect(user.organizationId).toBeNull();
  });

  it('rejects an ordinary user selecting a tenant without membership', async () => {
    await expect(
      strategy().validate(
        {
          headers: { 'x-organization-id': 'other-tenant' },
          originalUrl: '/api/leads',
        },
        {
          ...payload,
          isSuperAdmin: false,
          organizationId: 'own-tenant',
          role: 'agent',
        },
      ),
    ).rejects.toThrow('not a member');
  });

  it('falls back to the default tenant on /auth routes so a stale client recovers', async () => {
    const user = await strategy().validate(
      {
        headers: { 'x-organization-id': 'other-tenant' },
        originalUrl: '/api/auth/me',
      },
      { ...payload, isSuperAdmin: false, organizationId: 'own-tenant', role: 'agent' },
    );
    expect(user.organizationId).toBe('own-tenant');
    expect(user.role).toBe('agent');
  });

  it('resolves the current membership when a member switches tenants', async () => {
    const user = await strategy({ role: 'manager', organizationId: 'tenant-2' }).validate(
      { headers: { 'x-organization-id': 'tenant-2' } },
      { ...payload, isSuperAdmin: false, organizationId: 'tenant-1', role: 'agent' },
    );
    expect(user.organizationId).toBe('tenant-2');
    expect(user.role).toBe('manager');
  });

  describe('Super Admin gate elevation', () => {
    const owner: JwtPayload = { sub: 'user-2', email: 'o@example.com', isSuperAdmin: false, organizationId: 'ventaiq' };

    it('stays a normal user without the elevation header', async () => {
      elevationResolve.mockClear();
      const user = await strategy({ role: 'owner', organizationId: 'ventaiq' }).validate(
        { headers: { 'x-organization-id': 'ventaiq' } }, owner,
      );
      expect(user.isSuperAdmin).toBe(false);
      expect(elevationResolve).not.toHaveBeenCalled();
      expect((user as any).superAdminElevation).toBeUndefined();
    });

    it('becomes Super Admin only when the server accepts the token for this user', async () => {
      elevationResolve.mockResolvedValueOnce({ id: 'el-1', expiresAt: '2030-01-01T00:00:00.000Z', organizationId: 'ventaiq', method: 'pin' });
      const user = await strategy({ role: 'owner', organizationId: 'ventaiq' }).validate(
        { headers: { 'x-organization-id': 'ventaiq', 'x-super-admin-elevation': 'tok-'.padEnd(40, 'x'), 'user-agent': 'UA' }, method: 'POST', originalUrl: '/api/admin/organizations/onboard' },
        owner,
      );
      expect(elevationResolve).toHaveBeenCalledWith('tok-'.padEnd(40, 'x'), 'user-2', expect.objectContaining({ userAgent: 'UA', method: 'POST', path: '/api/admin/organizations/onboard' }));
      expect(user.isSuperAdmin).toBe(true);
      expect((user as any).superAdminElevation.id).toBe('el-1');
    });

    it('ignores a token the server rejects', async () => {
      elevationResolve.mockResolvedValueOnce(null);
      const user = await strategy({ role: 'owner', organizationId: 'ventaiq' }).validate(
        { headers: { 'x-organization-id': 'ventaiq', 'x-super-admin-elevation': 'bad'.padEnd(40, 'y') } }, owner,
      );
      expect(user.isSuperAdmin).toBe(false);
    });
  });
});
