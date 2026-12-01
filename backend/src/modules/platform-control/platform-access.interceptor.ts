import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Observable, tap } from 'rxjs';
import { PlatformAccessLogService } from './platform-access-log.service.js';

const WRITE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/** Route pattern without ids: `/api/leads/:id` rather than the real id. */
function routeOf(req: any): string {
  const pattern = req?.route?.path ? `${req.baseUrl || ''}${req.route.path}` : '';
  const raw = pattern || String(req?.path ?? req?.url ?? '').split('?')[0];
  return raw.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ':id');
}

/** A Super Admin acting in an org they are not a member of ("Open as this org" / View tenant). */
export function isSuperAdminVisit(req: any): boolean {
  return (
    !!req?.user?.isSuperAdmin &&
    (req?.membership?.id === 'super-admin-impersonation' || req?.user?.viaSuperAdmin === true)
  );
}

/**
 * Every web change a Super Admin makes inside a tenant goes into that tenant's Leadhood access log
 * (route pattern and outcome only, never the body). Reads are not logged.
 */
@Injectable()
export class PlatformAccessInterceptor implements NestInterceptor {
  constructor(private readonly log: PlatformAccessLogService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();
    const req = context.switchToHttp().getRequest();
    if (!WRITE.has(String(req?.method || '').toUpperCase()) || !isSuperAdminVisit(req)) {
      return next.handle();
    }
    const orgId: string | undefined = req.organizationId ?? req.user?.organizationId;
    if (!orgId) return next.handle();
    const action = `${String(req.method).toUpperCase()} ${routeOf(req)}`;
    const write = (success: boolean, status?: number) =>
      void this.log.record({
        organizationId: orgId,
        actorUserId: req.user?.id,
        channel: 'web',
        action,
        success,
        metadata: status ? { status } : {},
      });
    return next.handle().pipe(
      tap({
        next: () => write(true),
        error: (err: any) => write(false, Number(err?.status) || undefined),
      }),
    );
  }
}
