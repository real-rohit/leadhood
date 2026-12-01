import { and, eq, inArray, isNull, ne } from 'drizzle-orm';
import { organizationMemberships } from '../../core/database/schema/organization_memberships.js';
import { organizations } from '../../core/database/schema/organizations.js';

/**
 * Services whose connection and avatars are shared between "sister" organizations: organizations
 * that have an owner in common (the same person owns both). Owner decision 2026-11-20 (Harshit,
 * CTO): Leadhood and Stone eXpert have the same owner, so Leadhood uses Stone eXpert's HeyGen
 * account and both see each other's avatars (Ankit, Jatin). Risk, accepted by the owner: every
 * member of either organization can see and use the other's avatars (real people's faces).
 */
export const SISTER_SHARED_PROVIDERS = new Set(['heygen']);

/** The other live organizations that share an owner with this one (empty when none). */
export async function sisterOrgIds(db: any, orgId: string): Promise<string[]> {
  try {
    const owners = await db
      .select({ userId: organizationMemberships.userId })
      .from(organizationMemberships)
      .where(and(eq(organizationMemberships.organizationId, orgId), eq(organizationMemberships.role, 'owner')));
    const userIds = [...new Set((owners as Array<{ userId: string }>).map((o) => o.userId))];
    if (!userIds.length) return [];
    const rows = await db
      .select({ organizationId: organizationMemberships.organizationId })
      .from(organizationMemberships)
      .innerJoin(organizations, eq(organizations.id, organizationMemberships.organizationId))
      .where(
        and(
          inArray(organizationMemberships.userId, userIds),
          eq(organizationMemberships.role, 'owner'),
          ne(organizationMemberships.organizationId, orgId),
          isNull(organizations.deletedAt),
        ),
      );
    return [...new Set((rows as Array<{ organizationId: string }>).map((r) => r.organizationId))].sort();
  } catch {
    return [];
  }
}
