/**
 * Step "done when" rules and verify-step checks. Pure: the engine passes the
 * item's own entry (start-form answers, kept current with rollups).
 */
import type {
  ProcessGateCondition,
  ProcessGateOp,
  ProcessStepGate,
  ProcessStepVerify,
} from '../../../core/database/schema/task_engine.js';
import {
  asText,
  numericAnswer,
  plainAnswer,
} from '../../operations/forms/computed-fields.util.js';

const OPS: ProcessGateOp[] = [
  'gte',
  'gt',
  'lte',
  'lt',
  'eq',
  'neq',
  'truthy',
  'falsy',
];

export function readGate(step: { gate?: unknown }): ProcessStepGate | null {
  const g = step.gate as ProcessStepGate | null | undefined;
  if (!g || g.on !== true || !Array.isArray(g.all)) return null;
  const all = g.all.filter(
    (c) => c && typeof c.field === 'string' && c.field && OPS.includes(c.op),
  );
  return all.length ? { on: true, all } : null;
}

/** Clean an owner's input; null = off. Throws a plain message on a bad rule. */
export function normalizeGate(raw: unknown): ProcessStepGate | null {
  if (raw == null || raw === false) return null;
  const g = raw as Partial<ProcessStepGate>;
  if (g.on === false) return null;
  const all: ProcessGateCondition[] = [];
  for (const c of Array.isArray(g.all) ? g.all : []) {
    const field = String(c?.field ?? '').trim();
    const op = c?.op;
    if (!field) throw new Error('Each "done when" condition needs a question');
    if (!OPS.includes(op))
      throw new Error(`Unknown comparison "${String(c?.op)}" in "done when"`);
    const valueField =
      typeof c.valueField === 'string' && c.valueField.trim()
        ? c.valueField.trim()
        : undefined;
    if (
      op !== 'truthy' &&
      op !== 'falsy' &&
      valueField == null &&
      (c.value === undefined || c.value === '')
    ) {
      throw new Error(
        `"Done when" on ${field} needs a value or another question to compare with`,
      );
    }
    all.push({
      field,
      op,
      ...(valueField ? { valueField } : { value: c.value }),
    });
  }
  return all.length ? { on: true, all } : null;
}

function holds(
  c: ProcessGateCondition,
  payload: Record<string, unknown>,
): boolean {
  const left = plainAnswer(payload[c.field]);
  const right = c.valueField ? plainAnswer(payload[c.valueField]) : c.value;
  const empty = (v: unknown) =>
    v === undefined || v === null || v === '' || v === false;
  if (c.op === 'truthy') return !empty(left) && left !== 0;
  if (c.op === 'falsy') return empty(left) || left === 0;
  const ln = numericAnswer(left);
  const rn = numericAnswer(right);
  if (c.op === 'eq' || c.op === 'neq') {
    const same =
      ln != null && rn != null
        ? ln === rn
        : asText(left).trim().toLowerCase() ===
          asText(right).trim().toLowerCase();
    return c.op === 'eq' ? same : !same;
  }
  if (ln == null || rn == null) return false;
  switch (c.op) {
    case 'gte':
      return ln >= rn;
    case 'gt':
      return ln > rn;
    case 'lte':
      return ln <= rn;
    default:
      return ln < rn;
  }
}

/** Conditions that do not hold yet (empty = the step may close). */
export function unmetGate(
  gate: ProcessStepGate | null,
  payload: Record<string, unknown> | null | undefined,
): ProcessGateCondition[] {
  if (!gate) return [];
  return gate.all.filter((c) => !holds(c, payload ?? {}));
}

const SIGN: Record<ProcessGateOp, string> = {
  gte: '≥',
  gt: '>',
  lte: '≤',
  lt: '<',
  eq: '=',
  neq: '≠',
  truthy: 'is filled',
  falsy: 'is empty',
};

/** "Dispatched 12,000 ≥ Ordered 30,000" style line for logs and the record page. */
export function describeCondition(
  c: ProcessGateCondition,
  payload: Record<string, unknown>,
  labelOf: (key: string) => string = (k) => k,
): string {
  const show = (k: string) => {
    const v = plainAnswer(payload[k]);
    const text = asText(v);
    return text === '' ? 'not set' : text;
  };
  if (c.op === 'truthy' || c.op === 'falsy')
    return `${labelOf(c.field)} ${SIGN[c.op]}`;
  const right = c.valueField
    ? `${labelOf(c.valueField)} ${show(c.valueField)}`
    : String(c.value);
  return `${labelOf(c.field)} ${show(c.field)} ${SIGN[c.op]} ${right}`;
}

export function readVerify(step: {
  verify?: unknown;
}): ProcessStepVerify | null {
  const v = step.verify as ProcessStepVerify | null | undefined;
  if (!v || v.on !== true) return null;
  return {
    on: true,
    userIds: Array.isArray(v.userIds)
      ? v.userIds.filter((x) => typeof x === 'string')
      : [],
    roles: Array.isArray(v.roles)
      ? v.roles.filter((x) => typeof x === 'string')
      : [],
    notSameAsStepKey:
      typeof v.notSameAsStepKey === 'string' && v.notSameAsStepKey
        ? v.notSameAsStepKey
        : null,
  };
}

export function normalizeVerify(raw: unknown): ProcessStepVerify | null {
  if (raw == null || raw === false) return null;
  const v = raw as Partial<ProcessStepVerify>;
  if (v.on === false) return null;
  const roles = (Array.isArray(v.roles) ? v.roles : []).filter((r) =>
    ['owner', 'admin', 'manager', 'agent'].includes(String(r)),
  );
  return {
    on: true,
    userIds: [
      ...new Set(
        (Array.isArray(v.userIds) ? v.userIds : []).filter(
          (x) => typeof x === 'string' && x,
        ),
      ),
    ],
    roles,
    notSameAsStepKey:
      typeof v.notSameAsStepKey === 'string' && v.notSameAsStepKey.trim()
        ? v.notSameAsStepKey.trim()
        : null,
  };
}

/**
 * May this person fill a verify step? Chosen people/roles only (none chosen =
 * owners and admins), and never the person who filled the checked step.
 */
export function verifyRefusal(
  verify: ProcessStepVerify,
  who: { userId: string; role: string | null },
  proofFilledBy: string | null,
): 'not_verifier' | 'same_person' | null {
  const anyChosen = verify.userIds.length > 0 || verify.roles.length > 0;
  const allowed = anyChosen
    ? verify.userIds.includes(who.userId) ||
      (!!who.role && (verify.roles as string[]).includes(who.role))
    : who.role === 'owner' || who.role === 'admin';
  if (!allowed) return 'not_verifier';
  if (proofFilledBy && proofFilledBy === who.userId) return 'same_person';
  return null;
}
