import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Observable, catchError, from, mergeMap, throwError } from 'rxjs';
import { TaskEngineLanguageService } from '../task-engine-language.service.js';
import { TeError } from './translate.js';

/**
 * Puts a Task Engine error (TeError) into the caller's language. Every other
 * error passes through untouched, so the global filter sees what it always did.
 */
@Injectable()
export class TaskEngineI18nInterceptor implements NestInterceptor {
  constructor(private readonly language: TaskEngineLanguageService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    return next.handle().pipe(
      catchError((err: unknown) => {
        if (!(err instanceof TeError)) return throwError(() => err);
        const user = context.switchToHttp().getRequest()?.user;
        if (!user?.organizationId) return throwError(() => err);
        return from(
          this.language
            .forUser(user.organizationId, user.id)
            .catch(() => 'english' as const),
        ).pipe(mergeMap((lang) => throwError(() => err.translated(lang))));
      }),
    );
  }
}
