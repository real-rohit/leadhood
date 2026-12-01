import { and, eq, isNull } from 'drizzle-orm';
import {
  workTeamRoles,
  workTeams,
} from '../../../core/database/schema/task_engine.js';
import { organizationMemberships } from '../../../core/database/schema/organization_memberships.js';
import { parseMembershipSettings } from '../../../shared/utils/membership-settings.util.js';

/** What a person's team roles let them do, as the members of those teams. */
export type TeamPowers = {
  /** Members whose work this person sees on Tasks. */
  seeIds: string[];
  /** Members whose work this person may give to another of them. */
  reassignIds: string[];
  /** Members whose work this person may skip / mark not required / hold. */
  decideIds: string[];
  /** Members this person may fill a step's form for. */
  fillIds: string[];
};

const NONE: TeamPowers = { seeIds: [], reassignIds: [], decideIds: [], fillIds: [] };

/**
 * Team powers of `userId`: for every team they are in, their role there (worker
 * when not set) and that role's switches decide which members' work they may see
 * or act on. Owner-made, so any business sets its own supervisors / PCs.
 */
export async function loadTeamPowers(
  db: any,
  organizationId: string,
  userId: string,
): Promise<TeamPowers> {
  const [teams, roles] = await Promise.all([
    db
      .select({ members: workTeams.memberUserIds, roles: workTeams.memberRoles })
      .from(workTeams)
      .where(and(eq(workTeams.organizationId, organizationId), isNull(workTeams.deletedAt))),
    db
      .select({
        key: workTeamRoles.key,
        sees: workTeamRoles.seesTeamWork,
        reassign: workTeamRoles.canReassign,
        decide: workTeamRoles.canDecide,
        fill: workTeamRoles.canFillForTeam,
      })
      .from(workTeamRoles)
      .where(
        and(eq(workTeamRoles.organizationId, organizationId), isNull(workTeamRoles.deletedAt)),
      ),
  ]);
  if (!teams.length || !roles.length) return NONE;
  const byKey = new Map<string, (typeof roles)[number]>(roles.map((r: any) => [r.key, r]));
  const see = new Set<string>();
  const reassign = new Set<string>();
  const decide = new Set<string>();
  const fill = new Set<string>();
  for (const t of teams as { members: string[] | null; roles: Record<string, string> | null }[]) {
    const members = t.members ?? [];
    if (!members.includes(userId)) continue;
    const r: any = byKey.get(t.roles?.[userId] ?? 'worker');
    if (!r) continue;
    for (const id of members) {
      if (r.sees) see.add(id);
      if (r.reassign) reassign.add(id);
      if (r.decide) decide.add(id);
      if (r.fill) fill.add(id);
    }
  }
  return {
    seeIds: [...see],
    reassignIds: [...reassign],
    decideIds: [...decide],
    fillIds: [...fill],
  };
}

/** Team role keys this person holds in any team (worker when not set). */
export async function teamRoleKeysOf(
  db: any,
  organizationId: string,
  userId: string,
): Promise<string[]> {
  const teams = await db
    .select({ members: workTeams.memberUserIds, roles: workTeams.memberRoles })
    .from(workTeams)
    .where(and(eq(workTeams.organizationId, organizationId), isNull(workTeams.deletedAt)));
  const keys = new Set<string>();
  for (const t of teams as { members: string[] | null; roles: Record<string, string> | null }[])
    if ((t.members ?? []).includes(userId)) keys.add(t.roles?.[userId] ?? 'worker');
  return [...keys];
}

/** The member template this person follows in this org (Team → template), or null. */
export async function memberTemplateIdOf(
  db: any,
  organizationId: string,
  userId: string,
): Promise<string | null> {
  const [row] = await db
    .select({ settings: organizationMemberships.settings })
    .from(organizationMemberships)
    .where(
      and(
        eq(organizationMemberships.organizationId, organizationId),
        eq(organizationMemberships.userId, userId),
      ),
    )
    .limit(1);
  return parseMembershipSettings(row?.settings).configTemplate?.id ?? null;
}

/** Does the task belong to one of `ids` (assigned, or among its candidates)? */
export function taskInPeople(
  task: { assignedToId: string | null; candidateUserIds: string[] | null },
  ids: string[],
): boolean {
  if (!ids.length) return false;
  if (task.assignedToId && ids.includes(task.assignedToId)) return true;
  return (task.candidateUserIds ?? []).some((id) => ids.includes(id));
}
