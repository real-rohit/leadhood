import { Injectable, CanActivate, ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Permission, effectivePermissions } from './permissions.js';
import { PERMISSIONS_KEY } from './permissions.decorator.js';

@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(private reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredPermissions = this.reflector.getAllAndOverride<Permission[]>(
      PERMISSIONS_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (!requiredPermissions) {
      return true; // No permissions required
    }

    const request = context.switchToHttp().getRequest();
    const user = request.user;
    const membership = request.membership;

    if (!user) {
      return false; // Not authenticated
    }

    if (user.isSuperAdmin) {
      return true; // Super admin bypasses all permission checks
    }

    if (!membership || !membership.role) {
      return false; // Not part of the organization
    }

    // Owner has all access
    if (membership.role === 'owner') {
      return true;
    }

    // Role permissions plus per-member grants (product / marketing uploads).
    const userPermissions = effectivePermissions(
      membership.role,
      membership.permissions,
    );

    return requiredPermissions.every((permission) =>
      userPermissions.includes(permission),
    );
  }
}
