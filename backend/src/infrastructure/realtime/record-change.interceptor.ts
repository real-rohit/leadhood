import {
  CallHandler,
  ExecutionContext,
  Injectable,
  Logger,
  NestInterceptor,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Observable, tap } from 'rxjs';
import { RECORD_CHANGE_EVENT, recordChangeFromHttp } from './record-change.js';

/**
 * App writes (web and mobile) → one `record.changed` event, so live dashboards and widgets refresh
 * when someone edits a lead, task, form entry… in the normal screens. Runs after the guards: the
 * org and user come from the checked membership, never from a raw header. Fire-and-forget.
 */
@Injectable()
export class RecordChangeInterceptor implements NestInterceptor {
  private readonly logger = new Logger(RecordChangeInterceptor.name);

  constructor(private readonly events: EventEmitter2) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();
    const req = context.switchToHttp().getRequest();
    const method = String(req?.method || 'GET').toUpperCase();
    if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return next.handle();
    return next.handle().pipe(
      tap((response) => {
        try {
          const organizationId: string | undefined =
            req.organizationId ?? req.membership?.organizationId ?? req.user?.organizationId;
          if (!organizationId) return;
          const change = recordChangeFromHttp({
            organizationId,
            userId: req.user?.userId ?? req.user?.id ?? null,
            method,
            path: String(req.path ?? req.url ?? ''),
            body: req.body,
            response,
          });
          if (change) this.events.emit(RECORD_CHANGE_EVENT, change);
        } catch (e) {
          this.logger.debug(`record change skipped: ${(e as Error).message}`);
        }
      }),
    );
  }
}
