import {
  CanActivate,
  ExecutionContext,
  Injectable,
  ForbiddenException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { IS_SUPER_ADMIN_KEY } from '../decorators/is-super-admin.decorator';
import { AuthenticatedRequest } from './jwt-auth.guard';

@Injectable()
export class SuperAdminGuard implements CanActivate {
  constructor(private reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const isSuperAdminRequired = this.reflector.getAllAndOverride<boolean>(
      IS_SUPER_ADMIN_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (!isSuperAdminRequired) {
      return true; // No super admin requirement
    }

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const user = request.user;

    if (!user) {
      throw new ForbiddenException(
        'Access denied: Authentication context is missing',
      );
    }

    if (!user.isSuperAdmin) {
      throw new ForbiddenException(
        'Access denied: Super Admin privileges required',
      );
    }

    return true;
  }
}
