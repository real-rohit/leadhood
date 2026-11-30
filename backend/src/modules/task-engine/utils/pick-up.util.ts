import type {
  ProcessDoerRule,
  ProcessStepPickUp,
} from '../../../core/database/schema/task_engine.js';
import { isTaskManager } from './access.util.js';

const PICK_ROLES = ['owner', 'admin', 'manager', 'agent'] as const;

/** The step's pick-up setting when it is on and names at least one step to pick from. */
export function readPickUp(step: { pickUp?: unknown }): ProcessStepPickUp | null {
  const p = step.pickUp as ProcessStepPickUp | null | undefined;
  if (!p || p.on !== true) return null;
  const fromStepKeys = Array.isArray(p.fromStepKeys)
    ? p.fromStepKeys.filter((k) => typeof k === 'string' && k)
    : [];
  if (!fromStepKeys.length) return null;
  return {
    on: true,
    fromStepKeys,
    userIds: Array.isArray(p.userIds) ? p.userIds.filter((x) => typeof x === 'string' && x) : [],
    roles: Array.isArray(p.roles)
      ? p.roles.filter((r): r is ProcessStepPickUp['roles'][number] =>
          (PICK_ROLES as readonly string[]).includes(String(r)),
        )
      : [],
  };
}

/** Clean an owner's input; null = off. Throws a plain message when it names no step. */
export function normalizePickUp(
  raw: unknown,
  stepKeys: string[],
  ownKey: string,
): ProcessStepPickUp | null {
  if (raw == null || raw === false) return null;
  const p = raw as Partial<ProcessStepPickUp>;
  if (p.on === false) return null;
  const fromStepKeys = [
    ...new Set(
      (Array.isArray(p.fromStepKeys) ? p.fromStepKeys : [])
        .map((k) => String(k ?? '').trim())
        .filter((k) => k && k !== ownKey),
    ),
  ];
  const unknown = fromStepKeys.filter((k) => !stepKeys.includes(k));
  if (unknown.length) throw new Error(`Unknown step to pick from: ${unknown.join(', ')}`);
  if (!fromStepKeys.length) throw new Error('Choose at least one step to pick from');
  return {
    on: true,
    fromStepKeys,
    userIds: [
      ...new Set(
        (Array.isArray(p.userIds) ? p.userIds : [])
          .map((x) => String(x ?? '').trim())
          .filter(Boolean),
      ),
    ],
    roles: [
      ...new Set(
        (Array.isArray(p.roles) ? p.roles : []).filter((r) =>
          (PICK_ROLES as readonly string[]).includes(String(r)),
        ),
      ),
    ] as ProcessStepPickUp['roles'],
  };
}

/** Does this person work the step (its people, or a doer rule names them)? No people = everyone. */
export function isStepDoer(
  step: { assigneeUserIds?: string[] | null; doerRules?: ProcessDoerRule[] | null },
  userId: string,
): boolean {
  const people = step.assigneeUserIds ?? [];
  const ruled = (step.doerRules ?? []).map((r) => r.userId);
  if (!people.length && !ruled.length) return true;
  return people.includes(userId) || ruled.includes(userId);
}

/**
 * May this person pick an item for the step? Managers always; else the people / roles
 * the owner chose, or (none chosen) the step's own doers.
 */
export function canPickUp(
  pickUp: ProcessStepPickUp,
  step: { assigneeUserIds?: string[] | null; doerRules?: ProcessDoerRule[] | null },
  person: { userId: string; role: string },
): boolean {
  if (isTaskManager(person.role)) return true;
  if (!pickUp.userIds.length && !pickUp.roles.length) return isStepDoer(step, person.userId);
  return (
    pickUp.userIds.includes(person.userId) ||
    (pickUp.roles as readonly string[]).includes(person.role)
  );
}
