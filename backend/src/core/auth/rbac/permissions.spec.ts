import 'reflect-metadata';
import { Reflector } from '@nestjs/core';
import {
  Permission,
  effectivePermissions,
  hasEffectivePermission,
  normalizeGrantedPermissions,
} from './permissions.js';
import { PermissionsGuard } from './permissions.guard.js';

describe('per-member upload grants', () => {
  it('gives owner and admin product and marketing uploads through their role', () => {
    for (const role of ['owner', 'admin']) {
      expect(hasEffectivePermission(role, [], Permission.MANAGE_PRODUCTS)).toBe(true);
      expect(hasEffectivePermission(role, [], Permission.MANAGE_MARKETING)).toBe(true);
    }
  });

  it('keeps managers and agents off uploads until granted, but lets them read products', () => {
    for (const role of ['manager', 'agent']) {
      expect(hasEffectivePermission(role, [], Permission.MANAGE_PRODUCTS)).toBe(false);
      expect(hasEffectivePermission(role, [], Permission.MANAGE_MARKETING)).toBe(false);
      expect(hasEffectivePermission(role, [], Permission.READ_PRODUCTS)).toBe(true);
    }
    expect(hasEffectivePermission('agent', ['manage_products'], Permission.MANAGE_PRODUCTS)).toBe(true);
    expect(hasEffectivePermission('agent', ['manage_products'], Permission.MANAGE_MARKETING)).toBe(false);
    expect(hasEffectivePermission('manager', ['manage_marketing'], Permission.MANAGE_MARKETING)).toBe(true);
  });

  it('never lets a stored grant unlock anything outside the grantable list', () => {
    expect(normalizeGrantedPermissions(['manage_settings', 'manage_team', 'manage_marketing', 'manage_marketing'])).toEqual([
      Permission.MANAGE_MARKETING,
    ]);
    expect(normalizeGrantedPermissions('manage_products')).toEqual([]);
    expect(effectivePermissions('agent', ['manage_settings'])).not.toContain(Permission.MANAGE_SETTINGS);
  });

  it('PermissionsGuard reads the grants from the membership', () => {
    const reflector = new Reflector();
    jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue([Permission.MANAGE_MARKETING]);
    const guard = new PermissionsGuard(reflector);
    const ctx = (membership: unknown) =>
      ({
        getHandler: () => null,
        getClass: () => null,
        switchToHttp: () => ({ getRequest: () => ({ user: { id: 'u' }, membership }) }),
      }) as any;
    expect(guard.canActivate(ctx({ role: 'agent', permissions: [] }))).toBe(false);
    expect(guard.canActivate(ctx({ role: 'agent', permissions: ['manage_marketing'] }))).toBe(true);
    expect(guard.canActivate(ctx({ role: 'manager' }))).toBe(false);
    expect(guard.canActivate(ctx({ role: 'admin', permissions: [] }))).toBe(true);
  });
});
