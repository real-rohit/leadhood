import type {
  OpsFieldShowIf,
  OpsStageAssignment,
  OpsStageDefinition,
  OpsStageTransition,
} from '../../../core/database/schema/operations.js';

export type ShowIfEvalOpts = {
  /** Earlier-stage saved values. Current `values` win when that key has a saved answer. */
  priorValues?: Record<string, unknown>;
  /** When true, boolean eq does not treat missing/null as false. */
  distinguishUnsetBoolean?: boolean;
};

const YES_TOKENS = new Set(['true', 'yes', 'y', 'haan', 'han', 'ha', '1']);
const NO_TOKENS = new Set(['false', 'no', 'n', 'nahi', 'na', '0']);

/** Yes / Haan / true — not a non-empty string like "No". */
export function isOpsYesLike(raw: unknown): boolean {
  if (raw === true || raw === 1) return true;
  if (typeof raw === 'string') return YES_TOKENS.has(raw.trim().toLowerCase());
  return false;
}

export function isOpsNoLike(raw: unknown): boolean {
  if (raw === false || raw === 0) return true;
  if (raw === null || raw === undefined) return true;
  if (typeof raw === 'string') {
    const s = raw.trim();
    if (!s) return true;
    return NO_TOKENS.has(s.toLowerCase());
  }
  return false;
}

function isSavedShowIfValue(value: unknown): boolean {
  if (value === undefined || value === null) return false;
  if (typeof value === 'string' && value.trim() === '') return false;
  if (Array.isArray(value) && value.length === 0) return false;
  return true;
}

function resolveShowIfActual(
  field: string,
  values: Record<string, unknown>,
  opts?: ShowIfEvalOpts,
): unknown {
  if (Object.prototype.hasOwnProperty.call(values, field) && isSavedShowIfValue(values[field])) {
    return values[field];
  }
  const prior = opts?.priorValues;
  if (prior && Object.prototype.hasOwnProperty.call(prior, field) && isSavedShowIfValue(prior[field])) {
    return prior[field];
  }
  if (Object.prototype.hasOwnProperty.call(values, field)) return values[field];
  return undefined;
}

export function evaluateShowIf(
  showIf: OpsFieldShowIf | undefined,
  values: Record<string, unknown>,
  opts?: ShowIfEvalOpts,
): boolean {
  if (!showIf?.field) return true;
  const actual = opts?.priorValues
    ? resolveShowIfActual(showIf.field, values, opts)
    : values[showIf.field];
  const op = showIf.op ?? 'eq';
  const expected = showIf.value;
  switch (op) {
    case 'truthy':
      if (isOpsNoLike(actual)) return false;
      if (isOpsYesLike(actual)) return true;
      return (
        Boolean(actual) &&
        actual !== '' &&
        !(Array.isArray(actual) && actual.length === 0)
      );
    case 'falsy':
      if (isOpsYesLike(actual)) return false;
      if (isOpsNoLike(actual)) return true;
      return (
        !actual || actual === '' || (Array.isArray(actual) && actual.length === 0)
      );
    case 'neq':
      if (Array.isArray(actual)) {
        return !actual.map(String).includes(String(expected ?? ''));
      }
      return String(actual ?? '') !== String(expected ?? '');
    case 'in': {
      const list = Array.isArray(expected)
        ? expected.map(String)
        : String(expected ?? '')
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);
      if (Array.isArray(actual)) {
        return actual.map(String).some((item) => list.includes(item));
      }
      return list.includes(String(actual ?? ''));
    }
    case 'eq':
    default:
      if (Array.isArray(actual)) {
        return actual.map(String).includes(String(expected ?? ''));
      }
      if (typeof expected === 'boolean') {
        if (opts?.distinguishUnsetBoolean) {
          if (actual === true || actual === false) return actual === expected;
          return false;
        }
        return Boolean(actual) === expected;
      }
      if (typeof expected === 'string' && expected.trim()) {
        if (isOpsYesLike(expected)) return isOpsYesLike(actual);
        if (isOpsNoLike(expected)) return isOpsNoLike(actual) && actual !== '' && actual != null;
      }
      return String(actual ?? '') === String(expected ?? '');
  }
}

export function isDisplayFieldType(type: string): boolean {
  return type === 'heading' || type === 'description' || type === 'divider';
}

export function sortedStages(stages: OpsStageDefinition[]): OpsStageDefinition[] {
  return [...(stages ?? [])].sort((a, b) => a.order - b.order);
}

export function isFolderStage(
  stage: OpsStageDefinition,
  all: OpsStageDefinition[],
): boolean {
  return all.some((s) => s.parentStageId === stage.id);
}

export function workStages(stages: OpsStageDefinition[]): OpsStageDefinition[] {
  const all = sortedStages(stages);
  return all.filter((s) => !isFolderStage(s, all));
}

export function resolveWorkStage(
  stageId: string,
  stages: OpsStageDefinition[],
): OpsStageDefinition | null {
  const all = sortedStages(stages);
  const stage = all.find((s) => s.id === stageId);
  if (!stage) return null;
  if (!isFolderStage(stage, all)) return stage;
  const children = all.filter((s) => s.parentStageId === stage.id);
  for (const child of children) {
    const work = resolveWorkStage(child.id, all);
    if (work) return work;
  }
  return null;
}

export type ResolveNextOpts = {
  /** When false, edges marked loopBack are skipped (then linear next). Default false. */
  followLoopBack?: boolean;
};

export type ResolvedAdvance = {
  stage: OpsStageDefinition | null;
  viaLoopBack: boolean;
};

/**
 * Pick next work stage from transitions + payload, else linear order among work stages.
 * Extra opts are optional so existing callers keep today's result when no edge is marked loopBack.
 */
export function resolveNextAdvance(
  stages: OpsStageDefinition[],
  currentStageId: string,
  payload: Record<string, unknown>,
  opts?: ResolveNextOpts,
): ResolvedAdvance {
  const followLoopBack = opts?.followLoopBack === true;
  const all = sortedStages(stages);
  const current = all.find((s) => s.id === currentStageId);
  if (!current) return { stage: null, viaLoopBack: false };

  const transitions = (current.transitions ?? []).filter(
    (t) => followLoopBack || t.loopBack !== true,
  );
  if (transitions.length > 0) {
    const conditional = transitions.filter((t) => t.when?.field);
    const defaults = transitions.filter((t) => !t.when?.field);

    for (const edge of conditional) {
      if (evaluateShowIf(edge.when, payload)) {
        return {
          stage: resolveWorkStage(edge.toStageId, all),
          viaLoopBack: edge.loopBack === true,
        };
      }
    }
    if (defaults.length > 0) {
      return {
        stage: resolveWorkStage(defaults[0].toStageId, all),
        viaLoopBack: defaults[0].loopBack === true,
      };
    }
  }

  const work = workStages(all);
  const idx = work.findIndex((s) => s.id === currentStageId);
  if (idx < 0) return { stage: null, viaLoopBack: false };
  return { stage: work[idx + 1] ?? null, viaLoopBack: false };
}

export function resolveNextStage(
  stages: OpsStageDefinition[],
  currentStageId: string,
  payload: Record<string, unknown>,
  opts?: ResolveNextOpts,
): OpsStageDefinition | null {
  return resolveNextAdvance(stages, currentStageId, payload, opts).stage;
}

export function applyStageAssignment(params: {
  nextStage: OpsStageDefinition | null;
  isLast: boolean;
  record: { assigneeId: string | null; ownerId: string | null };
  nextDepartment: string | null;
}): {
  assigneeId: string | null;
  currentDepartment: string | null;
} {
  const { nextStage, isLast, record, nextDepartment } = params;
  if (isLast || !nextStage) {
    return {
      assigneeId: record.assigneeId,
      currentDepartment: null,
    };
  }

  const assignment: OpsStageAssignment | undefined = nextStage.assignment;
  const mode = assignment?.mode ?? 'department_pool';

  switch (mode) {
    case 'keep_assignee':
      return {
        assigneeId: record.assigneeId,
        currentDepartment: nextDepartment,
      };
    case 'record_owner':
      return {
        assigneeId: record.ownerId,
        currentDepartment: nextDepartment,
      };
    case 'fixed_user':
      return {
        assigneeId: assignment?.fixedUserId || null,
        currentDepartment: nextDepartment,
      };
    case 'department_pool':
    default:
      return {
        assigneeId: null,
        currentDepartment: nextDepartment,
      };
  }
}

export type ValidateStageGraphOpts = {
  /**
   * When true, transitions explicitly marked loopBack are omitted from the
   * cycle check. Default false keeps today's "any cycle is rejected" behavior,
   * including edges that happen to carry loopBack.
   */
  allowLoopBack?: boolean;
};

export function validateStageGraph(
  stages: OpsStageDefinition[],
  opts?: ValidateStageGraphOpts,
): string | null {
  const all = sortedStages(stages);
  const ids = new Set(all.map((s) => s.id));

  for (const stage of all) {
    if (stage.parentStageId) {
      if (!ids.has(stage.parentStageId)) {
        return `Stage "${stage.id}" nests under unknown parent "${stage.parentStageId}"`;
      }
      if (stage.parentStageId === stage.id) {
        return `Stage "${stage.id}" cannot nest under itself`;
      }
    }
    for (const edge of stage.transitions ?? []) {
      if (!edge.toStageId || !ids.has(edge.toStageId)) {
        return `Stage "${stage.id}" has transition to unknown stage "${edge.toStageId}"`;
      }
    }
  }

  // Cycle check on parent links
  for (const stage of all) {
    const seen = new Set<string>();
    let cur: string | null | undefined = stage.parentStageId;
    while (cur) {
      if (seen.has(cur)) {
        return `Cycle in stage nesting involving "${stage.id}"`;
      }
      seen.add(cur);
      cur = all.find((s) => s.id === cur)?.parentStageId;
    }
  }

  // Cycle check on transition graph (work stages)
  const allowLoopBack = opts?.allowLoopBack === true;
  const work = workStages(all);
  const adj = new Map<string, string[]>();
  for (const s of work) {
    const outs: string[] = [];
    const considered = allowLoopBack
      ? (s.transitions ?? []).filter((t) => t.loopBack !== true)
      : (s.transitions ?? []);
    for (const t of considered) {
      const target = resolveWorkStage(t.toStageId, all);
      if (target) outs.push(target.id);
    }
    if (outs.length === 0) {
      const idx = work.findIndex((w) => w.id === s.id);
      if (idx >= 0 && work[idx + 1]) outs.push(work[idx + 1].id);
    }
    adj.set(s.id, outs);
  }

  const visiting = new Set<string>();
  const visited = new Set<string>();
  const dfs = (id: string): boolean => {
    if (visiting.has(id)) return true;
    if (visited.has(id)) return false;
    visiting.add(id);
    for (const n of adj.get(id) ?? []) {
      if (dfs(n)) return true;
    }
    visiting.delete(id);
    visited.add(id);
    return false;
  };
  for (const s of work) {
    if (dfs(s.id)) {
      return `Cycle in stage transitions involving "${s.id}"`;
    }
  }

  return null;
}

export type { OpsStageTransition };
