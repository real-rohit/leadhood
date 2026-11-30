import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { organizationMemberships } from '../../core/database/schema/organization_memberships.js';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../core/auth/rbac/permissions.guard.js';

/**
 * Server-side Vendors page gate (owner decision: vendor phones, vendor matches under customer photos
 * and every /vendors* endpoint only for members who may open the Vendors page).
 *
 * Same rule as the clients (frontend/src/utils/nav-sections.ts canOpenSection, mobile
 * User.canAccessNav): owner / admin (and a super admin viewing the tenant) always; anyone else when
 * their page list (organization_memberships.allowed_nav_sections) is unrestricted (null / empty) or
 * contains 'vendors'. The controller's MANAGE_LEADS permission still applies on top.
 */
export const VENDORS_PAGE_ID = 'vendors';
export const VENDORS_PAGE_DENIED = 'You do not have access to the Vendors page.';

export interface VendorAccessMember {
  role?: string | null;
  allowedNavSections?: string[] | null;
  isSuperAdmin?: boolean;
}

/** Pure check on a loaded membership. */
export function canAccessVendorsFor(member: VendorAccessMember | null | undefined): boolean {
  if (!member) return false;
  if (member.isSuperAdmin) return true;
  const role = member.role ?? null;
  if (role === 'owner' || role === 'admin') return true;
  if (!role) return false;
  const allowed = member.allowedNavSections;
  if (!Array.isArray(allowed) || allowed.length === 0) return true;
  return allowed.includes(VENDORS_PAGE_ID);
}

export interface VendorAccessActor {
  userId?: string | null;
  role?: string | null;
  isSuperAdmin?: boolean;
}

const ACCESS_TTL_MS = 30_000;
const accessCache = new Map<string, { allowed: boolean; at: number }>();

/**
 * Loads the member's page list (cached 30 s per org + user) and applies canAccessVendorsFor.
 * No user (system / AI path) → false: the AI and customers never get vendor data through this gate.
 */
export async function canAccessVendors(
  dbService: DatabaseService,
  organizationId: string,
  actor: VendorAccessActor,
): Promise<boolean> {
  if (actor.role === 'owner' || actor.role === 'admin') return true;
  if (!actor.userId || !organizationId) return !!actor.isSuperAdmin;
  const key = `${organizationId}:${actor.userId}`;
  const hit = accessCache.get(key);
  if (hit && Date.now() - hit.at < ACCESS_TTL_MS) return hit.allowed;
  const [m] = await dbService.db
    .select({
      role: organizationMemberships.role,
      allowedNavSections: organizationMemberships.allowedNavSections,
    })
    .from(organizationMemberships)
    .where(
      and(
        eq(organizationMemberships.organizationId, organizationId),
        eq(organizationMemberships.userId, actor.userId),
      ),
    )
    .limit(1);
  const allowed = m
    ? canAccessVendorsFor({ role: m.role, allowedNavSections: m.allowedNavSections ?? null })
    : !!actor.isSuperAdmin;
  accessCache.set(key, { allowed, at: Date.now() });
  if (accessCache.size > 5000) {
    const cutoff = Date.now() - ACCESS_TTL_MS;
    for (const [k, v] of accessCache) if (v.at < cutoff) accessCache.delete(k);
  }
  return allowed;
}

/** Throws 403 with an English message when the actor may not open the Vendors page (REST + MCP). */
export async function assertVendorsAccess(
  dbService: DatabaseService,
  organizationId: string,
  actor: VendorAccessActor,
): Promise<void> {
  if (!(await canAccessVendors(dbService, organizationId, actor))) {
    throw new ForbiddenException(VENDORS_PAGE_DENIED);
  }
}

/** Drop a member's cached answer (call after their pages change, optional). */
export function forgetVendorsAccess(organizationId: string, userId: string): void {
  accessCache.delete(`${organizationId}:${userId}`);
}

interface VendorGuardRequest {
  headers: Record<string, string | string[] | undefined>;
  organizationId?: string;
  membership?: { id: string; role: string };
  user?: { id: string; isSuperAdmin?: boolean; organizationId?: string; role?: string };
}

/**
 * Route guard. Must run after JwtAuthGuard + OrganizationRoleGuard (they set user / org / role);
 * use VENDORS_PAGE_GUARDS on the controller so the order is right.
 */
@Injectable()
export class VendorsPageGuard implements CanActivate {
  constructor(private readonly dbService: DatabaseService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<VendorGuardRequest>();
    const user = req.user;
    if (!user) throw new ForbiddenException(VENDORS_PAGE_DENIED);
    const header = req.headers['x-organization-id'];
    const orgId =
      req.organizationId ||
      (typeof header === 'string' ? header : undefined) ||
      user.organizationId ||
      '';
    const role = req.membership?.role ?? user.role ?? null;
    await assertVendorsAccess(this.dbService, orgId, {
      userId: user.id,
      role,
      isSuperAdmin: req.membership?.id === 'super-admin-impersonation' || !!user.isSuperAdmin,
    });
    return true;
  }
}

/** Class-level guard list for every vendor controller: @UseGuards(...VENDORS_PAGE_GUARDS). */
export const VENDORS_PAGE_GUARDS = [
  JwtAuthGuard,
  OrganizationRoleGuard,
  PermissionsGuard,
  VendorsPageGuard,
] as const;
