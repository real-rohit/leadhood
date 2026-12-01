import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { organizationMemberships } from '../../database/schema/organization_memberships.js';
import {
  isAgent,
  RequestScope,
  resolveTeamDataScope,
} from './scope.util.js';

/**
 * Enforces who may (re)assign a lead/conversation/escalation to another user.
 *
 * - Internal callers (no scope), owners, and admins are unrestricted.
 * - Managers may assign within their team tree (self included).
 *   Unassigning is allowed (work returns to the owner/intake pool).
 * - Assigning to yourself is always allowed.
 * - An agent may only hand work to someone else if they are in the org's
 *   **escalation agent pool**, and only to **other agents**. Regular agents
 *   still cannot reassign.
 *
 * `db` is the drizzle instance (e.g. `databaseService.db`). `targetUserId` may
 * be null (unassign), which escalation pool members are allowed to do.
 */
export async function assertCanReassign(
  db: any,
  organizationId: string,
  scope: RequestScope | undefined,
  targetUserId: string | null,
): Promise<void> {
  if (!scope) return;
  if (targetUserId === scope.userId) return;

  if (!isAgent(scope.role)) {
    const teamScope = await resolveTeamDataScope(db, organizationId, scope);
    if (teamScope.unrestricted) return;
    if (!targetUserId) return;
    if (!teamScope.assignedUserIds.includes(targetUserId)) {
      throw new ForbiddenException('You can only assign work to your team');
    }
    return;
  }

  const [requester] = await db
    .select({ isDefault: organizationMemberships.isDefaultEscalationAgent })
    .from(organizationMemberships)
    .where(
      and(
        eq(organizationMemberships.userId, scope.userId),
        eq(organizationMemberships.organizationId, organizationId),
      ),
    )
    .limit(1);

  if (!requester?.isDefault) {
    throw new ForbiddenException(
      'Only escalation agents can reassign leads to other agents',
    );
  }

  // Unassigning (null) is allowed; otherwise the target must be an agent.
  if (targetUserId) {
    const [target] = await db
      .select({ role: organizationMemberships.role })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.userId, targetUserId),
          eq(organizationMemberships.organizationId, organizationId),
        ),
      )
      .limit(1);

    if (!target) {
      throw new NotFoundException('Target user is not in this organization');
    }
    if (target.role !== 'agent') {
      throw new ForbiddenException(
        'Leads can only be distributed to other agents',
      );
    }
  }
}
