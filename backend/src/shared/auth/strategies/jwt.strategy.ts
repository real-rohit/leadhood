import {
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { ConfigService } from '@nestjs/config';
import { DatabaseService } from '../../../core/database/database.service.js';
import { organizationMemberships } from '../../../core/database/schema/organization_memberships.js';
import { users } from '../../../core/database/schema/users.js';
import { and, eq } from 'drizzle-orm';
import {
  parseAppSettings,
  resolveTasksPage,
  type ResolvedTasksPage,
} from '../../policies/member-app-config.js';
import { parseMembershipSettings } from '../../utils/membership-settings.util.js';
import { SuperAdminElevationService, type ActiveElevation } from '../super-admin-gate/super-admin-elevation.service.js';
import { ELEVATION_HEADER } from '../super-admin-gate/gate-settings.util.js';

export interface JwtPayload {
  sub: string;
  email: string;
  isSuperAdmin: boolean;
  organizationId?: string;
  role?: string;
}

/** /auth/* (profile, org list, switch) must work while the selected org is stale. */
export const BLOCKED_MESSAGE =
  'Your access to this organization has been blocked. Contact your owner or admin.';

function isLogoutRoute(req: { originalUrl?: string; url?: string }): boolean {
  const path = (req.originalUrl || req.url || '').split('?')[0];
  return /(^|\/)auth\/logout$/.test(path);
}

function isAuthRoute(req: { originalUrl?: string; url?: string }): boolean {
  const path = (req.originalUrl || req.url || '').split('?')[0];
  return /(^|\/)auth(\/|$)/.test(path);
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    private readonly configService: ConfigService,
    private readonly databaseService: DatabaseService,
    private readonly elevations: SuperAdminElevationService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: configService.get<string>('JWT_SECRET') as string,
      // Needed so we can resolve the active org from the request header and
      // load the current membership role from DB (JWT role goes stale after
      // Team Management role changes until the token is refreshed).
      passReqToCallback: true,
    });
  }

  async validate(
    req: {
      headers?: Record<string, unknown>;
      originalUrl?: string;
      url?: string;
      method?: string;
      ip?: string;
    },
    payload: JwtPayload,
  ) {
    const [account] = await this.databaseService.db
      .select({
        status: users.status,
        deletedAt: users.deletedAt,
      })
      .from(users)
      .where(eq(users.id, payload.sub))
      .limit(1);

    if (!account || account.deletedAt || account.status === 'suspended') {
      throw new UnauthorizedException('This account has been deactivated');
    }

    // Super Admin gate (plan 9.3): a tab unlocked with the PIN / OTP sends its elevation token.
    // Checked here on every request, bound to this user and browser; never trusted from the JWT.
    let elevation: ActiveElevation | null = null;
    const elevationToken = req.headers?.[ELEVATION_HEADER];
    if (!payload.isSuperAdmin && typeof elevationToken === 'string' && elevationToken) {
      elevation = await this.elevations.resolve(elevationToken, payload.sub, {
        userAgent: typeof req.headers?.['user-agent'] === 'string' ? (req.headers['user-agent'] as string) : null,
        ip: req.ip ?? null,
        method: req.method,
        path: (req.originalUrl || req.url || '').split('?')[0],
      });
    }
    if (elevation) payload = { ...payload, isSuperAdmin: true };

    const headerOrgId = req.headers?.['x-organization-id'];
    const orgId =
      (typeof headerOrgId === 'string' && headerOrgId) ||
      payload.organizationId ||
      undefined;

    let role = payload.role ?? null;
    let tasksPage: ResolvedTasksPage | undefined;
    // Super Admin inside an org they are not a member of (logged in that org's Leadhood access log).
    let viaSuperAdmin = false;
    // Superadmins can inspect a tenant without being one of its members.
    // Preserve their selected context so /auth/me can resolve its tenant profile.
    let organizationId = payload.isSuperAdmin
      ? orgId ?? null
      : payload.organizationId ?? null;

    if (orgId) {
      const [membership] = await this.databaseService.db
        .select({
          role: organizationMemberships.role,
          organizationId: organizationMemberships.organizationId,
          blockedAt: organizationMemberships.blockedAt,
          allowedNavSections: organizationMemberships.allowedNavSections,
          settings: organizationMemberships.settings,
        })
        .from(organizationMemberships)
        .where(
          and(
            eq(organizationMemberships.userId, payload.sub),
            eq(organizationMemberships.organizationId, orgId),
          ),
        )
        .limit(1);

      if (membership?.blockedAt && !payload.isSuperAdmin && !isLogoutRoute(req)) {
        // Blocked in this org: nothing here, not even /auth/me (the client
        // then logs out; a login lands on another org or is refused).
        throw new UnauthorizedException(BLOCKED_MESSAGE);
      }
      if (membership) {
        role = membership.role;
        organizationId = membership.organizationId;
        // The owner's Tasks page settings, enforced by the Tasks endpoints.
        tasksPage = resolveTasksPage({
          role,
          allowedNavSections: membership.allowedNavSections as string[] | null,
          app: parseAppSettings(parseMembershipSettings(membership.settings).app),
        });
      } else if (payload.isSuperAdmin) {
        // View tenant: act as the tenant's owner, same as OrganizationRoleGuard
        // and /auth/me. The token role is null (or another org's role), which
        // left lead/task scoping with an empty team and returned nothing.
        role = 'owner';
        viaSuperAdmin = true;
      } else if (headerOrgId === orgId && !isAuthRoute(req)) {
        // A client still on an org the user left (or never joined) must not
        // silently get the token's org data under the wrong tenant.
        // /auth/* falls back to the default org so the client can recover.
        throw new ForbiddenException(
          'You are not a member of this organization',
        );
      }
    }

    return {
      id: payload.sub,
      email: payload.email,
      isSuperAdmin: payload.isSuperAdmin,
      organizationId,
      role,
      tasksPage,
      ...(viaSuperAdmin ? { viaSuperAdmin: true } : {}),
      ...(elevation ? { superAdminElevation: elevation } : {}),
    };
  }
}
