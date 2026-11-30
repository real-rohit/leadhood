import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { users } from '../../core/database/schema/users.js';

/**
 * Only the platform owner (CTO): a real super admin account (`users.is_super_admin`, not a PIN
 * elevation) with `users.is_platform_owner`. Read from the database on every request, so taking
 * the flag away works at once.
 */
export async function isPlatformOwner(
  db: DatabaseService['db'],
  userId: string | null | undefined,
): Promise<boolean> {
  if (!userId) return false;
  const [u] = await db
    .select({
      superAdmin: users.isSuperAdmin,
      owner: users.isPlatformOwner,
      status: users.status,
    })
    .from(users)
    .where(and(eq(users.id, userId), isNull(users.deletedAt)))
    .limit(1);
  return !!u && u.superAdmin && u.owner && u.status === 'active';
}

@Injectable()
export class PlatformOwnerGuard implements CanActivate {
  constructor(private readonly database: DatabaseService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context
      .switchToHttp()
      .getRequest<{ user?: { id?: string; superAdminElevation?: unknown } }>();
    const user = req.user;
    if (!user?.id)
      throw new ForbiddenException(
        'Access denied: Authentication context is missing',
      );
    if (
      user.superAdminElevation ||
      !(await isPlatformOwner(this.database.db, user.id))
    ) {
      throw new ForbiddenException('Access denied: Platform owner only');
    }
    return true;
  }
}
