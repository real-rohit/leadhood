import type {
  TaskEngineAccessArea,
  TaskEngineHoldWho,
} from '../../../core/database/schema/task_engine.js';

const MANAGER_ROLES = ['owner', 'admin', 'manager', 'super_admin'];

export function isTaskManager(role: string): boolean {
  return MANAGER_ROLES.includes(role);
}

/** Owner / admin / manager act on any task; others only on tasks that are theirs. */
export function canActOnTask(
  task: { assignedToId: string | null; candidateUserIds: string[] | null },
  userId: string,
  role: string,
): boolean {
  if (isTaskManager(role)) return true;
  return (
    task.assignedToId === userId ||
    (task.candidateUserIds ?? []).includes(userId)
  );
}

/** Owner (and platform staff) may do everything and alone change who else may. */
export function isOwnerRole(role: string): boolean {
  return role === 'owner' || role === 'super_admin';
}

/**
 * May this person act in `area`? The owner always may; others by role
 * (owner / admin / manager / pc) or by name, as the owner set in Settings → Permissions.
 */
export function canAccess(
  access: Record<TaskEngineAccessArea, TaskEngineHoldWho>,
  area: TaskEngineAccessArea,
  person: {
    userId: string;
    role: string;
    pcUserIds: string[];
    teamRoleKeys?: string[];
    /** The member template this person follows, if any. */
    templateId?: string | null;
  },
): boolean {
  if (isOwnerRole(person.role)) return true;
  const who = access[area];
  if (!who) return false;
  if (who.userIds.includes(person.userId)) return true;
  if (who.teamRoles?.some((k) => person.teamRoleKeys?.includes(k))) return true;
  if (person.templateId && who.templateIds?.includes(person.templateId)) return true;
  if (who.roles.includes('pc') && person.pcUserIds.includes(person.userId))
    return true;
  return (who.roles as readonly string[]).includes(person.role);
}
