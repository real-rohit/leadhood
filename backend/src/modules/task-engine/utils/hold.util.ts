import type {
  TaskEngineHoldReason,
  TaskEngineHoldWho,
} from '../../../core/database/schema/task_engine.js';
import { isTaskManager } from './access.util.js';

/**
 * Hold & Release (docs/task-engine-capacity-queue-plan.md, Q7): the owner parks a
 * block at its step with a reason from their own list. Industry "SLA clock pause":
 * - the clock stops only for reasons marked `pausesClock` (outside the team's
 *   control); other reasons keep the deadline, so the work still counts;
 * - time used before the hold counts, and work already late stays late;
 * - on release the clock carries on with the time that was left.
 */

export const HOLD_GROUPS = [
  'customer',
  'material',
  'machine',
  'owner',
  'other',
] as const;

const WHO_ROLES = ['owner', 'admin', 'manager', 'pc'] as const;

const manager: TaskEngineHoldWho = {
  roles: ['owner', 'admin', 'pc'],
  userIds: [],
};

/** Starting list; every org changes it in Settings → Rules (or over MCP). */
export const DEFAULT_HOLD_REASONS: TaskEngineHoldReason[] = [
  {
    id: 'wait_order',
    label: 'Waiting for a customer order',
    group: 'customer',
    pausesClock: true,
    holdBy: manager,
    releaseBy: manager,
    remindAfterDays: 7,
    noteRequired: false,
    active: true,
  },
  {
    id: 'customer_asked',
    label: 'Customer asked to wait',
    group: 'customer',
    pausesClock: true,
    holdBy: manager,
    releaseBy: manager,
    remindAfterDays: 7,
    noteRequired: false,
    active: true,
  },
  {
    id: 'payment',
    label: 'Payment / advance pending',
    group: 'customer',
    pausesClock: true,
    holdBy: manager,
    releaseBy: manager,
    remindAfterDays: 3,
    noteRequired: false,
    active: true,
  },
  {
    id: 'quality_check',
    label: 'Quality check',
    group: 'material',
    pausesClock: true,
    holdBy: manager,
    releaseBy: manager,
    remindAfterDays: 2,
    noteRequired: false,
    active: true,
  },
  {
    id: 'no_material',
    label: 'Material not available',
    group: 'material',
    pausesClock: false,
    holdBy: manager,
    releaseBy: manager,
    remindAfterDays: 2,
    noteRequired: false,
    active: true,
  },
  {
    id: 'machine',
    label: 'Machine down / maintenance',
    group: 'machine',
    pausesClock: false,
    holdBy: manager,
    releaseBy: manager,
    remindAfterDays: 1,
    noteRequired: false,
    active: true,
  },
  {
    id: 'owner_decision',
    label: "Owner's decision (keep in stock)",
    group: 'owner',
    pausesClock: true,
    holdBy: manager,
    releaseBy: { roles: ['owner'], userIds: [] },
    remindAfterDays: 14,
    noteRequired: false,
    active: true,
  },
  {
    id: 'other',
    label: 'Other',
    group: 'other',
    pausesClock: true,
    holdBy: manager,
    releaseBy: manager,
    remindAfterDays: 7,
    noteRequired: true,
    active: true,
  },
];

function slug(label: string): string {
  return (
    label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 40) || 'reason'
  );
}

export function normalizeWho(
  raw: unknown,
  fallback: TaskEngineHoldWho,
): TaskEngineHoldWho {
  if (!raw || typeof raw !== 'object') return fallback;
  const r = raw as Record<string, unknown>;
  const roles = Array.isArray(r.roles)
    ? [
        ...new Set(
          r.roles.filter((x): x is TaskEngineHoldWho['roles'][number] =>
            (WHO_ROLES as readonly string[]).includes(String(x)),
          ),
        ),
      ]
    : fallback.roles;
  const userIds = Array.isArray(r.userIds)
    ? [...new Set(r.userIds.map((x) => String(x ?? '').trim()).filter(Boolean))]
    : fallback.userIds;
  const teamRoles = Array.isArray(r.teamRoles)
    ? [...new Set(r.teamRoles.map((x) => String(x ?? '').trim().slice(0, 40)).filter(Boolean))]
    : (fallback.teamRoles ?? []);
  const templateIds = Array.isArray(r.templateIds)
    ? [...new Set(r.templateIds.map((x) => String(x ?? '').trim()).filter(Boolean))]
    : (fallback.templateIds ?? []);
  const everyone =
    r.everyone === undefined ? fallback.everyone === true : r.everyone === true;
  return {
    roles,
    userIds,
    ...(everyone ? { everyone: true } : {}),
    ...(teamRoles.length ? { teamRoles } : {}),
    ...(templateIds.length ? { templateIds } : {}),
  };
}

/** Stored list → clean list (ids unique, every field set). Not an array → defaults. */
export function normalizeHoldReasons(raw: unknown): TaskEngineHoldReason[] {
  if (!Array.isArray(raw)) return DEFAULT_HOLD_REASONS;
  const out: TaskEngineHoldReason[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const label = (typeof r.label === 'string' ? r.label : '')
      .trim()
      .slice(0, 80);
    if (!label) continue;
    let id =
      (typeof r.id === 'string' ? r.id : '').trim().slice(0, 40) || slug(label);
    while (seen.has(id)) id = `${id}_2`.slice(0, 40);
    seen.add(id);
    const days = Number(r.remindAfterDays);
    out.push({
      id,
      label,
      group: (HOLD_GROUPS as readonly string[]).includes(String(r.group))
        ? (r.group as TaskEngineHoldReason['group'])
        : 'other',
      pausesClock: r.pausesClock !== false,
      holdBy: normalizeWho(r.holdBy, manager),
      releaseBy: normalizeWho(r.releaseBy, manager),
      remindAfterDays: Number.isFinite(days)
        ? Math.min(365, Math.max(0, Math.round(days)))
        : 7,
      noteRequired: r.noteRequired === true,
      active: r.active !== false,
    });
  }
  return out;
}

/** May this person use this hold / release rule? The owner always may. */
export function holdAllowed(
  who: TaskEngineHoldWho | undefined,
  person: { userId: string; role: string; pcUserIds: string[]; teamRoleKeys?: string[] },
): boolean {
  if (person.role === 'owner') return true;
  if (who?.everyone) return true;
  if (who?.teamRoles?.some((k) => person.teamRoleKeys?.includes(k))) return true;
  // A reason the owner later deleted: owner / admin / manager / PC may still release.
  if (!who)
    return (
      isTaskManager(person.role) || person.pcUserIds.includes(person.userId)
    );
  if (who.userIds.includes(person.userId)) return true;
  if (who.roles.includes('pc') && person.pcUserIds.includes(person.userId))
    return true;
  return (who.roles as readonly string[]).includes(person.role);
}

/**
 * What a hold stores and the deadline while held. The clock stops only for a
 * pausing reason on work that is not late yet; late work keeps its deadline.
 */
export function holdClock(
  dueAt: Date | null,
  pausesClock: boolean,
  now: Date,
): { dueWhileHeld: Date | null; remainingMs: number | null } {
  if (!dueAt) return { dueWhileHeld: null, remainingMs: null };
  const remaining = dueAt.getTime() - now.getTime();
  if (!pausesClock || remaining <= 0)
    return { dueWhileHeld: dueAt, remainingMs: null };
  return { dueWhileHeld: null, remainingMs: remaining };
}

/** Deadline after release: the time that was left, from now; else the old deadline. */
export function releaseDue(
  hold: { dueAt?: string | null; remainingMs?: number | null },
  now: Date,
): Date | null {
  if (typeof hold.remainingMs === 'number' && hold.remainingMs > 0) {
    return new Date(now.getTime() + hold.remainingMs);
  }
  return hold.dueAt ? new Date(hold.dueAt) : null;
}

/** Remind the holder once a day after the "until" date, or after the reason's days. */
export function holdNeedsReminder(
  hold: {
    at: string;
    until?: string | null;
    remindedAt?: string | null;
    remindAfterDays?: number;
  },
  now: Date,
): boolean {
  const day = 24 * 60 * 60 * 1000;
  const at = new Date(hold.at).getTime();
  const due = hold.until
    ? new Date(hold.until).getTime()
    : hold.remindAfterDays
      ? at + hold.remindAfterDays * day
      : null;
  if (due == null || Number.isNaN(due) || due > now.getTime()) return false;
  if (!hold.remindedAt) return true;
  return (
    now.getTime() - new Date(hold.remindedAt).getTime() >= 20 * 60 * 60 * 1000
  );
}
