import type {
  ProcessDoerRule,
  ProcessDoerRuleCondition,
  ProcessUnmatchedTo,
} from '../../../core/database/schema/task_engine.js';
import { ruleMatches } from './rules.util.js';

export const DOER_RULE_OPS = ['in', 'eq', 'neq'] as const;

function conditionMatches(
  c: ProcessDoerRuleCondition,
  answers: Record<string, unknown>,
): boolean {
  // A block without this answer is "unmatched", even for a "not" condition.
  if (!factText(answers[c.field]).trim()) return false;
  return ruleMatches(
    { field: c.field, op: c.op ?? 'in', value: c.values },
    { formId: null, payload: answers },
  );
}

/** A rule with no conditions never matches (an empty row is not "everything"). */
export function doerRuleMatches(
  rule: ProcessDoerRule,
  answers: Record<string, unknown>,
): boolean {
  const when = rule.when ?? [];
  return when.length > 0 && when.every((c) => conditionMatches(c, answers));
}

export interface DoerMatch {
  /** People whose rules match this block (only those on `people`). */
  userIds: string[];
  /** false = no rule matched; the step's unmatchedTo decides. */
  matched: boolean;
  /** Field → value of the block for the fields the rules look at. */
  facts: Record<string, string>;
}

function factText(value: unknown): string {
  if (value == null) return '';
  if (Array.isArray(value)) return value.map(factText).filter(Boolean).join(', ');
  if (typeof value === 'object') {
    const o = value as Record<string, unknown>;
    return factText(o.label ?? o.value ?? null);
  }
  return String(value);
}

/**
 * Who of `people` should see this block, by the step's doer rules.
 * null = the step has no rules (behaviour as before).
 */
export function matchDoers(
  rules: ProcessDoerRule[] | null | undefined,
  answers: Record<string, unknown>,
  people: string[],
): DoerMatch | null {
  const list = (rules ?? []).filter((r) => r?.userId && r.when?.length);
  if (!list.length) return null;
  const facts: Record<string, string> = {};
  for (const r of list)
    for (const c of r.when) facts[c.field] = factText(answers[c.field]);
  const hits = list
    .filter((r) => doerRuleMatches(r, answers))
    .map((r) => r.userId);
  const userIds = [...new Set(hits)].filter((id) => people.includes(id));
  return { userIds, matched: userIds.length > 0, facts };
}

/** People for a block no rule took, from the step's unmatchedTo setting. */
export function unmatchedPeople(
  unmatchedTo: ProcessUnmatchedTo | null | undefined,
  people: string[],
  managerIds: string[],
): string[] {
  const to = unmatchedTo || 'everyone';
  if (to === 'everyone') return people;
  if (to === 'managers') return managerIds.length ? managerIds : people;
  return [to];
}

/** Owner-facing problems with doer rules; empty = fine. */
export function validateDoerRules(
  rules: ProcessDoerRule[],
  stepPeople: string[],
): string[] {
  const errors: string[] = [];
  rules.forEach((r, i) => {
    const n = i + 1;
    if (!r?.userId) errors.push(`Rule ${n}: pick a person.`);
    else if (!stepPeople.includes(r.userId))
      errors.push(`Rule ${n}: this person is not one of the step's people.`);
    if (!r?.when?.length) errors.push(`Rule ${n}: add at least one condition.`);
    (r?.when ?? []).forEach((c, j) => {
      if (!c?.field) errors.push(`Rule ${n}, condition ${j + 1}: pick a field.`);
      if (c?.op && !DOER_RULE_OPS.includes(c.op))
        errors.push(`Rule ${n}, condition ${j + 1}: unknown match type.`);
      if (!c?.values?.length)
        errors.push(`Rule ${n}, condition ${j + 1}: pick at least one value.`);
    });
  });
  return errors;
}
