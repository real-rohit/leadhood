import {
  CallHandler,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Observable } from 'rxjs';
import { DatabaseService } from '../../core/database/database.service.js';
import { moduleForApiPath } from '../../modules/admin/org-modules.registry.js';
import { orgOffAreas } from '../utils/org-modules-gate.util.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * An area switched off for the org (Super Admin → Organization → Modules) is really off: its API
 * routes answer 403 "module off". Runs after the guards, so the org is known; requests without an
 * org (platform, public, webhooks) pass. Business orgs with default switches have no off areas.
 */
@Injectable()
export class OrgModuleRouteInterceptor implements NestInterceptor {
  constructor(private readonly db: DatabaseService) {}

  async intercept(
    context: ExecutionContext,
    next: CallHandler,
  ): Promise<Observable<unknown>> {
    if (context.getType() !== 'http') return next.handle();
    const req = context.switchToHttp().getRequest();
    const header = req?.headers?.['x-organization-id'];
    const orgId: string | undefined =
      req?.organizationId ??
      (typeof header === 'string' ? header : undefined) ??
      req?.user?.organizationId;
    if (!orgId || !UUID.test(orgId)) return next.handle();
    const areas = await orgOffAreas(this.db.db, orgId);
    if (!areas.length) return next.handle();
    const path = String(req.path ?? req.url ?? '').split('?')[0];
    const off = moduleForApiPath(path, areas);
    if (off) {
      throw new ForbiddenException({
        statusCode: 403,
        error: 'module_off',
        module: off.key,
        message: `${off.label} is turned off for this workspace.`,
      });
    }
    return next.handle();
  }
}
