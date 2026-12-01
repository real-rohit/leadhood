/**
 * Who sees whose calendar (docs/calendar/spec.md "Visibility"). Pure: the service loads the rows.
 *
 * - owner / admin / super_admin: every member and every AI employee.
 * - manager: themself + the agents who report to them (the same team rule as leads and tasks), and
 *   the AI employees linked to any of those people.
 * - agent (and any other role): themself, and the AI employees linked to them.
 *
 * An AI employee is linked to a person when it reports to them (`reportsTo`), acts as them
 * (`sponsorUserId`) or looks after them (`watches`, teams expanded).
 */
import { buildTeamDataScope, canSeeOrgWide } from '../../core/auth/rbac/scope.util.js';

export interface VisibilityMember {
  userId: string;
  role: string;
  reportsToUserId: string | null;
  canSeeUnassigned?: boolean;
  blocked?: boolean;
}

export interface VisibilityEmployee {
  id: string;
  reportsTo: string[] | null;
  sponsorUserId: string | null;
  watches: { userIds?: string[]; teamIds?: string[] } | null;
}

export interface VisibilityTeam {
  id: string;
  memberUserIds: string[];
}

export interface CalendarVisibility {
  orgWide: boolean;
  memberIds: Set<string>;
  employeeIds: Set<string>;
  /** AI employees linked to the viewer themself ("My AI employees"). */
  myEmployeeIds: Set<string>;
}

/** The people an AI employee is linked to (bosses, the member it acts as, the members it looks after). */
export function employeeLinkedUserIds(e: VisibilityEmployee, teams: VisibilityTeam[]): Set<string> {
  const ids = new Set<string>(e.reportsTo ?? []);
  if (e.sponsorUserId) ids.add(e.sponsorUserId);
  for (const id of e.watches?.userIds ?? []) ids.add(id);
  const teamIds = new Set(e.watches?.teamIds ?? []);
  for (const t of teams) if (teamIds.has(t.id)) for (const id of t.memberUserIds) ids.add(id);
  return ids;
}

export function calendarVisibility(input: {
  viewer: { userId: string; role: string };
  members: VisibilityMember[];
  employees: VisibilityEmployee[];
  teams: VisibilityTeam[];
}): CalendarVisibility {
  const { viewer, members, employees, teams } = input;
  const orgWide = canSeeOrgWide(viewer.role);
  const linked = new Map(employees.map((e) => [e.id, employeeLinkedUserIds(e, teams)]));
  const myEmployeeIds = new Set(employees.filter((e) => linked.get(e.id)!.has(viewer.userId)).map((e) => e.id));

  if (orgWide) {
    return {
      orgWide,
      memberIds: new Set(members.map((m) => m.userId)),
      employeeIds: new Set(employees.map((e) => e.id)),
      myEmployeeIds,
    };
  }
  const scope = buildTeamDataScope(
    members.map((m) => ({
      userId: m.userId,
      role: m.role,
      reportsToUserId: m.reportsToUserId,
      canSeeUnassigned: m.canSeeUnassigned ?? false,
    })),
    viewer,
  );
  const memberIds = new Set(scope.assignedUserIds);
  const employeeIds = new Set(
    employees.filter((e) => [...linked.get(e.id)!].some((id) => memberIds.has(id))).map((e) => e.id),
  );
  return { orgWide, memberIds, employeeIds, myEmployeeIds };
}
