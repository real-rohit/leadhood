/**
 * How a behavior rule is written into an AI prompt (live reply, Validate judge, rule replay).
 *
 * Owner report (Stone eXpert, 22 Nov 2026): "Qualify Every Turn" (priority 98: city, timeline,
 * colour, budget, Italian / Indian — one question at a time) lost to "Close Till Visit" (priority
 * 94), whose own text said its day + time question is "above" Qualify Every Turn. The prompt only
 * carried `name: content`, so the model never saw the priorities the owner had set and the rule
 * that claimed precedence in its wording won. Each rule now carries its priority and one line
 * tells the model (and the judge) how to settle a clash.
 */

export interface PromptRule {
  ruleName: string;
  content: string;
  priority?: number | string | null;
}

/** Shown once above the rules, in every prompt that lists rules with priorities. */
export const RULE_PRIORITY_NOTE =
  'RULE PRIORITY: every rule starts with its priority, e.g. [P98]. When two rules ask for different things in this reply, follow the rule with the HIGHER number. A rule\'s own words saying it is "above" or "overrides" another rule hold only over rules with a lower or equal number, never over a higher one. Rules that do not clash all apply.';

function priorityOf(rule: PromptRule): number | null {
  if (rule.priority === null || rule.priority === undefined || rule.priority === '') return null;
  const n = Number(rule.priority);
  return Number.isFinite(n) ? Math.round(n) : null;
}

/** `[P98] Qualify Every Turn: …` — without a priority, just `name: content` as before. */
export function rulePromptLine(rule: PromptRule): string {
  const p = priorityOf(rule);
  return `${p === null ? '' : `[P${p}] `}${String(rule.ruleName ?? '').trim()}: ${rule.content}`;
}

/** Rule lines, highest priority first (stable for equal priorities). */
export function rulePromptLines(rules: PromptRule[], prefix = ''): string {
  return [...rules]
    .map((r, i) => ({ r, i, p: priorityOf(r) ?? -Infinity }))
    .sort((a, b) => b.p - a.p || a.i - b.i)
    .map(({ r }) => `${prefix}${rulePromptLine(r)}`)
    .join('\n');
}

/** True when at least one rule has a priority (only then is RULE_PRIORITY_NOTE worth adding). */
export function rulesHavePriority(rules: PromptRule[]): boolean {
  return rules.some((r) => priorityOf(r) !== null);
}
