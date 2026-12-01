/**
 * Role-based data scoping helpers.
 *
 * Visibility:
 * - Owner, admin, super_admin (and internal callers with no scope): whole
 *   organization, including unassigned.
 * - Manager: self + agents who report to them. Never unassigned.
 * - Agent: self only.
 *
 * Members with no parent (orphan agents/managers) are visible only to
 * owners/admins.
 */

import { SQL, inArray, isNull, or, sql, eq, and } from 'drizzle-orm';
import { organizationMemberships } from '../../database/schema/organization_memberships.js';
import { users } from '../../database/schema/users.js';

export const AGENT_ROLE = 'agent';

const ORG_WIDE_ROLES = ['owner', 'admin', 'super_admin'];

export interface RequestScope {
  userId: string;
  role: string;
}

export type TeamDataScope = {
  /** Owner / super_admin / internal (no request scope). */
  unrestricted: boolean;
  /** Assigned records for these user IDs are visible. Always includes self when restricted. */
  assignedUserIds: string[];
  /** Whether records with assignedUserId = null are visible. */
  includeUnassigned: boolean;
};

export type MembershipHierarchyRow = {
  userId: string;
  role: string;
  reportsToUserId: string | null;
  canSeeUnassigned: boolean;
};

export function isAgent(role?: string | null): boolean {
  return role === AGENT_ROLE;
}

/**
 * True only for roles that may see every record in the organization
 * (including unassigned and people outside any team tree).
 */
export function canSeeOrgWide(role?: string | null): boolean {
  return ORG_WIDE_ROLES.includes(role || '');
}

export function buildTeamDataScope(
  members: MembershipHierarchyRow[],
  scope?: RequestScope,
): TeamDataScope {
  if (!scope || canSeeOrgWide(scope.role)) {
    return {
      unrestricted: true,
      assignedUserIds: [],
      includeUnassigned: true,
    };
  }

  if (scope.role === 'agent') {
    return {
      unrestricted: false,
      assignedUserIds: [scope.userId],
      includeUnassigned: false,
    };
  }

  if (scope.role === 'manager') {
    const agentIds = members
      .filter(
        (m) => m.role === 'agent' && m.reportsToUserId === scope.userId,
      )
      .map((m) => m.userId);
    return {
      unrestricted: false,
      assignedUserIds: uniqueIds([scope.userId, ...agentIds]),
      includeUnassigned: false,
    };
  }

  return {
    unrestricted: false,
    assignedUserIds: [scope.userId],
    includeUnassigned: false,
  };
}

export async function resolveTeamDataScope(
  db: any,
  organizationId: string,
  scope?: RequestScope,
): Promise<TeamDataScope> {
  if (!scope || canSeeOrgWide(scope.role)) {
    return buildTeamDataScope([], scope);
  }

  if (scope.role === 'agent') {
    return buildTeamDataScope([], scope);
  }

  const members = (await db
    .select({
      userId: organizationMemberships.userId,
      role: organizationMemberships.role,
      reportsToUserId: organizationMemberships.reportsToUserId,
      canSeeUnassigned: organizationMemberships.canSeeUnassigned,
    })
    .from(organizationMemberships)
    .innerJoin(users, eq(users.id, organizationMemberships.userId))
    .where(
      and(
        eq(organizationMemberships.organizationId, organizationId),
        isNull(users.deletedAt),
      ),
    )) as MembershipHierarchyRow[];

  return buildTeamDataScope(members, scope);
}

export function canAccessAssignedUser(
  teamScope: TeamDataScope,
  assignedUserId: string | null | undefined,
): boolean {
  if (teamScope.unrestricted) return true;
  if (!assignedUserId) return teamScope.includeUnassigned;
  return teamScope.assignedUserIds.includes(assignedUserId);
}

export function assignedUserCondition(
  column: any,
  teamScope: TeamDataScope,
): SQL | undefined {
  if (teamScope.unrestricted) return undefined;
  const ids = teamScope.assignedUserIds;
  if (!ids.length) return sql`false`;
  const inTeam = inArray(column, ids);
  if (teamScope.includeUnassigned) {
    return or(inTeam, isNull(column));
  }
  return inTeam;
}

/** Extra `AND ...` fragment for raw SQL aliases like `l.assigned_user_id`. */
export function assignedUserSqlAnd(
  columnSql: SQL,
  teamScope: TeamDataScope,
): SQL {
  if (teamScope.unrestricted) return sql``;
  const ids = teamScope.assignedUserIds;
  if (!ids.length) return sql`AND false`;
  const inList = sql.join(
    ids.map((id) => sql`${id}`),
    sql`, `,
  );
  if (teamScope.includeUnassigned) {
    return sql`AND (${columnSql} IN (${inList}) OR ${columnSql} IS NULL)`;
  }
  return sql`AND ${columnSql} IN (${inList})`;
}

export function sqlAssignedToTeam(
  teamScope: TeamDataScope,
  expr: SQL,
): SQL | undefined {
  if (teamScope.unrestricted) return undefined;
  const ids = teamScope.assignedUserIds;
  if (!ids.length) return sql`false`;
  const inList = sql.join(
    ids.map((id) => sql`${id}`),
    sql`, `,
  );
  if (teamScope.includeUnassigned) {
    return sql`(${expr} IN (${inList}) OR ${expr} IS NULL)`;
  }
  return sql`${expr} IN (${inList})`;
}

export function filterMembersByTeamScope<T extends { id: string }>(
  members: T[],
  teamScope: TeamDataScope,
): T[] {
  if (teamScope.unrestricted) return members;
  const allowed = new Set(teamScope.assignedUserIds);
  return members.filter((m) => allowed.has(m.id));
}

function uniqueIds(ids: string[]): string[] {
  return [...new Set(ids.filter(Boolean))];
}
