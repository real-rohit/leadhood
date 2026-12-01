/**
 * Who may open whose AI Brain (addendum B "Access"): owner / admin / super_admin (including the
 * null-membership super admin viewing a tenant) any member; manager = members of their set
 * (reports-to or a team they lead); agent = self only. Pure functions; the service around them
 * loads the members and teams.
 */
import { ForbiddenException } from '@nestjs/common';

export type BrainViewer = { userId: string; role: string };
export type BrainRoleKind = 'director' | 'manager' | 'agent';

const DIRECTORS = new Set(['owner', 'admin', 'super_admin']);

export function brainRoleKind(role: string | null | undefined): BrainRoleKind {
  const r = (role || '').toLowerCase();
  if (DIRECTORS.has(r)) return 'director';
  if (r === 'manager') return 'manager';
  return 'agent';
}

/** Members a manager may see: everyone reporting to them plus members of teams they lead. */
export function managerSetOf(
  viewerUserId: string,
  members: Array<{ userId: string; reportsToUserId?: string | null }>,
  teams: Array<{ memberUserIds: string[]; leadUserId?: string | null }>,
): Set<string> {
  const set = new Set<string>();
  for (const m of members) if (m.reportsToUserId === viewerUserId) set.add(m.userId);
  for (const t of teams) if (t.leadUserId === viewerUserId) for (const id of t.memberUserIds) set.add(id);
  set.delete(viewerUserId);
  return set;
}

/** Members whose Brain the viewer may open (self always included). */
export function brainVisibleSet(
  viewer: BrainViewer,
  members: Array<{ userId: string; reportsToUserId?: string | null }>,
  teams: Array<{ memberUserIds: string[]; leadUserId?: string | null }>,
): Set<string> | 'all' {
  const kind = brainRoleKind(viewer.role);
  if (kind === 'director') return 'all';
  const set = kind === 'manager' ? managerSetOf(viewer.userId, members, teams) : new Set<string>();
  set.add(viewer.userId);
  return set;
}

/** Throws 403 unless the viewer may open `userId`'s Brain. */
export function assertBrainAccess(viewer: BrainViewer, userId: string, visible: Set<string> | 'all'): void {
  if (visible === 'all') return;
  if (viewer.userId === userId) return;
  if (visible.has(userId)) return;
  throw new ForbiddenException(
    brainRoleKind(viewer.role) === 'manager' ? 'You can open the AI Brain of your own team only' : 'You can open your own AI Brain only',
  );
}

/** Who may edit a member's memories: director any; manager their set; member self when the org allows it. */
export function canEditMemory(viewer: BrainViewer, userId: string, visible: Set<string> | 'all', memberMemoryEdit: boolean): boolean {
  if (viewer.userId === userId) return brainRoleKind(viewer.role) !== 'agent' || memberMemoryEdit;
  if (visible === 'all') return true;
  return visible.has(userId);
}

/** Clear-all is owner/admin or self; managers delete single items only. */
export function canClearMemory(viewer: BrainViewer, userId: string): boolean {
  return brainRoleKind(viewer.role) === 'director' || viewer.userId === userId;
}

/** USD on the Health tab is for owner / admin / manager; agents see percentages only (owner decision 4). */
export function seesUsd(viewer: BrainViewer): boolean {
  return brainRoleKind(viewer.role) !== 'agent';
}
