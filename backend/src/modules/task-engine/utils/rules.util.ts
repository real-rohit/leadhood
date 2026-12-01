import {
  PROCESS_END,
  PROCESS_STOP,
  type ProcessNextRule,
  type ProcessRuleWhen,
} from '../../../core/database/schema/task_engine.js';
import type { TaskEngineLanguage } from '../../../core/database/schema/task_engine.js';
import { tr, type MessageKey, type MessageParams } from '../i18n/translate.js';

export interface RuleContext {
  /** Form that was submitted; null when the step was skipped (no payload). */
  formId: string | null;
  payload: Record<string, unknown> | null;
}

function scalarText(value: unknown): string[] {
  if (value == null) return [];
  if (Array.isArray(value)) return value.flatMap(scalarText);
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    // Lookup / select answers sometimes arrive as { label, value }.
    return scalarText(obj.value ?? obj.label ?? null);
  }
  if (
    typeof value !== 'string' &&
    typeof value !== 'number' &&
    typeof value !== 'boolean'
  ) {
    return [];
  }
  const text = String(value).trim().toLowerCase();
  return text ? [text] : [];
}

function isTruthy(value: unknown): boolean {
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === 'string') {
    const t = value.trim().toLowerCase();
    return t !== '' && t !== 'false' && t !== 'no' && t !== 'nahi' && t !== '0';
  }
  return Boolean(value);
}

export function ruleMatches(
  when: ProcessRuleWhen | null,
  ctx: RuleContext,
): boolean {
  if (!when) return true;
  if (when.formId && when.formId !== ctx.formId) return false;
  if (!when.field) return Boolean(when.formId);
  if (!ctx.payload) return false;

  const raw = ctx.payload[when.field];
  const op = when.op ?? 'eq';
  if (op === 'truthy') return isTruthy(raw);
  if (op === 'falsy') return !isTruthy(raw);

  const have = scalarText(raw);
  const want = scalarText(when.value);
  if (op === 'in') return have.some((h) => want.includes(h));
  if (op === 'neq') return !have.some((h) => want.includes(h));
  return want.length > 0 && have.some((h) => h === want[0]);
}

/** First matching rule's target, or null when nothing matches (no default rule). */
export function evaluateNextRules(
  rules: ProcessNextRule[],
  ctx: RuleContext,
): string | null {
  for (const rule of rules ?? []) {
    if (ruleMatches(rule.when, ctx)) return rule.go;
  }
  return null;
}

export function isTerminalTarget(go: string): boolean {
  return go === PROCESS_END || go === PROCESS_STOP;
}

/** Owner-facing problems with a step's rules (unknown targets, rules after the default…). */
export function validateNextRules(
  rules: ProcessNextRule[],
  stepKeys: string[],
  stepFormIds: string[],
): ((lang: TaskEngineLanguage) => string)[] {
  const errors: ((lang: TaskEngineLanguage) => string)[] = [];
  const push = (key: MessageKey, params: MessageParams) =>
    errors.push((lang) => tr(lang, key, params));
  const known = new Set(stepKeys);
  let defaultSeenAt = -1;
  (rules ?? []).forEach((rule, i) => {
    const n = i + 1;
    if (!rule || typeof rule.go !== 'string' || !rule.go.trim()) {
      push('rules.pickNext', { n });
      return;
    }
    if (!isTerminalTarget(rule.go) && !known.has(rule.go)) {
      push('rules.unknownStep', { n, step: rule.go });
    }
    if (defaultSeenAt >= 0) {
      push('rules.afterDefault', { n, d: defaultSeenAt + 1 });
    }
    if (!rule.when) {
      defaultSeenAt = i;
      return;
    }
    if (rule.when.formId && !stepFormIds.includes(rule.when.formId)) {
      push('rules.foreignForm', { n });
    }
    if (!rule.when.formId && !rule.when.field) {
      push('rules.pickCondition', { n });
    }
  });
  return errors;
}

/**
 * Shortest route from one step to another following any rule target (conditions
 * ignored). Inclusive of both ends; null when `to` is not ahead of `from`.
 * Used when a worker fills a later step's form without the earlier task.
 */
export function stepPathAhead(
  steps: { key: string; nextRules: ProcessNextRule[] }[],
  from: string,
  to: string,
): string[] | null {
  if (from === to) return null;
  const edges = new Map(
    steps.map((s) => [s.key, s.nextRules.map((r) => r.go)]),
  );
  const prev = new Map<string, string>();
  const queue = [from];
  const seen = new Set([from]);
  while (queue.length) {
    const at = queue.shift()!;
    for (const next of edges.get(at) ?? []) {
      if (seen.has(next) || isTerminalTarget(next)) continue;
      seen.add(next);
      prev.set(next, at);
      if (next === to) {
        const path = [to];
        let cur = to;
        while (prev.has(cur)) {
          cur = prev.get(cur)!;
          path.unshift(cur);
        }
        return path;
      }
      queue.push(next);
    }
  }
  return null;
}
