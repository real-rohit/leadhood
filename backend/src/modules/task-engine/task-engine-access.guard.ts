import {
  CanActivate,
  ExecutionContext,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { TaskEngineAccessArea } from '../../core/database/schema/task_engine.js';
import { TaskEngineSettingsService } from './task-engine-settings.service.js';

export const TE_ACCESS_KEY = 'taskEngineAccess';

/**
 * The owner's permission for this route (Settings → Permissions, groups plan
 * G1). With several areas, any one of them is enough.
 */
export const TeAccess = (...areas: TaskEngineAccessArea[]) =>
  SetMetadata(TE_ACCESS_KEY, areas);

/** Runs after PermissionsGuard; refuses in the caller's language (TeError). */
@Injectable()
export class TaskEngineAccessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly settings: TaskEngineSettingsService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const areas = this.reflector.get<TaskEngineAccessArea[] | undefined>(
      TE_ACCESS_KEY,
      context.getHandler(),
    );
    if (!areas?.length) return true;
    const req = context.switchToHttp().getRequest();
    const user = req.user;
    if (!user) return false;
    if (user.isSuperAdmin) return true;
    const role = String(req.membership?.role ?? user.role ?? '');
    const orgId = String(user.organizationId ?? '');
    for (const area of areas) {
      if (await this.settings.can(orgId, user.id, role, area)) return true;
    }
    await this.settings.assertCan(orgId, user.id, role, areas[0]);
    return false;
  }
}
