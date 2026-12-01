import {
  CallHandler,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { Observable } from 'rxjs';
import { DatabaseService } from '../../core/database/database.service.js';
import { organizations } from '../../core/database/schema/index.js';
import {
  isSubscriptionLocked,
  resolveSubscription,
} from './subscription.util.js';

const ALLOWED_PREFIXES = [
  '/auth/login',
  '/auth/register',
  '/auth/refresh',
  '/auth/logout',
  '/auth/magic-login',
  '/auth/me',
  '/team/invites/accept',
  '/onboarding/status',
  '/onboarding/steps/',
  '/onboarding/complete-tour',
  '/onboarding/skip',
  '/onboarding/dismiss',
  '/onboarding/company-profile',
  // A locked workspace must still be able to buy a plan.
  '/billing/',
  '/admin/',
];

function normalizePath(url: string | undefined): string {
  let path = (url || '').split('?')[0];
  try {
    if (path.startsWith('http')) path = new URL(path).pathname;
  } catch {
    // keep path
  }
  if (path.startsWith('/api')) path = path.slice(4) || '/';
  return path;
}

function isAllowed(method: string, path: string): boolean {
  const m = method.toUpperCase();
  if (path.startsWith('/admin')) return true;
  if (path.startsWith('/webhooks') || path.includes('/webhook')) return true;
  for (const prefix of ALLOWED_PREFIXES) {
    if (path === prefix || path.startsWith(prefix)) return true;
  }
  // Device token sync after login should not be blocked on the lock screen.
  if (path.startsWith('/auth/device')) return true;
  if (m === 'OPTIONS') return true;
  return false;
}

@Injectable()
export class TrialExpiredInterceptor implements NestInterceptor {
  constructor(private readonly databaseService: DatabaseService) {}

  async intercept(
    context: ExecutionContext,
    next: CallHandler,
  ): Promise<Observable<unknown>> {
    const req = context.switchToHttp().getRequest();
    const user = req.user as
      | {
          isSuperAdmin?: boolean;
          organizationId?: string | null;
        }
      | undefined;

    if (!user || user.isSuperAdmin) {
      return next.handle();
    }

    const path = normalizePath(req.url || req.raw?.url);
    const method = req.method || 'GET';
    if (isAllowed(method, path)) {
      return next.handle();
    }

    const orgId = user.organizationId;
    if (!orgId) {
      return next.handle();
    }

    const [org] = await this.databaseService.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);

    const subscription = resolveSubscription(org?.settings || {});
    if (isSubscriptionLocked(subscription)) {
      if (
        org?.settings &&
        (org.settings as any).subscription?.status === 'trial' &&
        subscription.status === 'expired'
      ) {
        await this.databaseService.db
          .update(organizations)
          .set({
            settings: {
              ...org.settings,
              subscription: {
                ...(org.settings as any).subscription,
                status: 'expired',
              },
            },
            updatedAt: new Date(),
          })
          .where(eq(organizations.id, orgId));
      }
      throw new HttpException(
        subscription.status === 'pending_payment'
          ? 'Choose a plan to start using Leadhood.'
          : 'Trial ended. Choose a plan or contact Leadhood to continue.',
        HttpStatus.PAYMENT_REQUIRED,
      );
    }

    return next.handle();
  }
}
