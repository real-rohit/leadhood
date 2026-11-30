import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Observable } from 'rxjs';
import { DatabaseService } from '../../core/database/database.service.js';
import { loadOrgTimezone } from '../utils/org-timezone.util.js';
import { runWithOrgTimezone } from '../utils/request-timezone.context.js';

/**
 * Runs every org-scoped HTTP request inside its org's timezone context (`currentOrgTimezone()`).
 * Guards (which set `req.organizationId`) run before interceptors.
 */
@Injectable()
export class OrgTimezoneInterceptor implements NestInterceptor {
  constructor(private readonly db: DatabaseService) {}

  async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    if (context.getType() !== 'http') return next.handle();
    const req = context.switchToHttp().getRequest();
    const orgId: string | undefined = req?.organizationId;
    if (!orgId) return next.handle();
    let timeZone: string;
    try {
      timeZone = await loadOrgTimezone(this.db.db, orgId);
    } catch {
      return next.handle();
    }
    // Subscribe inside the context so the handler (run on subscribe) sees it.
    return new Observable((subscriber) =>
      runWithOrgTimezone(timeZone, () => next.handle().subscribe(subscriber)),
    );
  }
}
