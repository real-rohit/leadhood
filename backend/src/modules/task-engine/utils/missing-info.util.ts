import type { OpsFieldDefinition } from '../../../core/database/schema/operations.js';
import type {
  MissingInfoMode,
  MissingInfoScope,
} from '../../../core/database/schema/task_engine.js';

export interface MissingQuestion {
  key: string;
  label: string;
  /** The owner's formula guess for this blank (shown as an estimate, never saved). */
  estimate?: number;
}

/** One owner rule as stored (missing_info_rules). */
export interface MissingInfoRuleRow {
  scope: MissingInfoScope;
  targetId: string | null;
  enabled: boolean;
  mode: MissingInfoMode;
  assigneeUserIds: string[];
  dueHours: number;
  /** Only these question keys count; empty = every blank question. */
  questionKeys: string[];
}

/** Where a form sits: the chain steps that use it, their chains, and the owner groups. */
export interface FormPlace {
  formId: string;
  formGroupIds: string[];
  steps: { stepId: string; chainId: string; chainGroupIds: string[] }[];
}

export interface EffectiveRule {
  enabled: boolean;
  mode: MissingInfoMode;
  assigneeUserIds: string[];
  dueHours: number;
  questionKeys: string[];
  /** Which level decided; null = nothing set anywhere (off). */
  from: { scope: MissingInfoScope; targetId: string | null } | null;
}

const OFF: EffectiveRule = {
  enabled: false,
  mode: 'manual',
  assigneeUserIds: [],
  dueHours: 24,
  questionKeys: [],
  from: null,
};

const isEmptyAnswer = (raw: unknown) =>
  raw === undefined ||
  raw === null ||
  (typeof raw === 'string' && raw.trim() === '') ||
  (Array.isArray(raw) && raw.length === 0);

/**
 * Questions nobody answered, required or not. `leaves` is the form's visible
 * answerable questions for this payload (repeat slots already expanded).
 * `false` and `0` are answers.
 */
export function findMissingAnswers(
  leaves: OpsFieldDefinition[],
  payload: Record<string, unknown>,
  questionKeys: string[] = [],
): MissingQuestion[] {
  const out: MissingQuestion[] = [];
  const only = questionKeys.length ? new Set(questionKeys) : null;
  for (const f of leaves) {
    if (f.type === 'formula') continue;
    if (only && !only.has(f.key)) continue;
    if (isEmptyAnswer(payload[f.key])) out.push({ key: f.key, label: f.label });
  }
  return out;
}

/**
 * The rule that applies to a form: the most specific level the owner has set —
 * form, then chain step, then chain, then owner group, then the whole org. A
 * form in several chains is on if any of its places says on (the most specific
 * "on" wins); an explicit "off" at a more specific level beats "on" above it.
 */
export function effectiveRule(
  place: FormPlace,
  rules: MissingInfoRuleRow[],
): EffectiveRule {
  const find = (scope: MissingInfoScope, id: string | null) =>
    rules.find((r) => r.scope === scope && (r.targetId ?? null) === id);
  const toEffective = (r: MissingInfoRuleRow): EffectiveRule => ({
    enabled: r.enabled,
    mode: r.mode,
    assigneeUserIds: r.assigneeUserIds,
    dueHours: r.dueHours,
    questionKeys: r.questionKeys ?? [],
    from: { scope: r.scope, targetId: r.targetId },
  });

  const formRule = find('form', place.formId);
  if (formRule) return toEffective(formRule);

  // Steps/chains/groups: prefer an "on" among the form's places at each level.
  const pick = (found: (MissingInfoRuleRow | undefined)[]) => {
    const set = found.filter((r): r is MissingInfoRuleRow => !!r);
    return set.find((r) => r.enabled) ?? set[0];
  };
  const level = (
    scope: MissingInfoScope,
    ids: (string | null)[],
  ): MissingInfoRuleRow | undefined =>
    pick([...new Set(ids)].map((id) => find(scope, id)));

  const hit =
    level(
      'step',
      place.steps.map((s) => s.stepId),
    ) ??
    level(
      'chain',
      place.steps.map((s) => s.chainId),
    ) ??
    level('group', [
      ...place.formGroupIds,
      ...place.steps.flatMap((s) => s.chainGroupIds),
    ]) ??
    find('org', null);
  return hit ? toEffective(hit) : OFF;
}

/**
 * Who of the candidates fills which blank. A question the owner showed only to
 * some people (the form's "who sees this question") goes to a candidate who sees
 * it; otherwise every candidate may take it. `seed` spreads equal choices out.
 * Empty `candidates` = empty map (the caller falls back).
 */
export function splitMissing(
  questions: MissingQuestion[],
  candidates: string[],
  canSee: (userId: string, questionKey: string) => boolean,
  seed = 0,
): Map<string, MissingQuestion[]> {
  const out = new Map<string, MissingQuestion[]>();
  if (!candidates.length) return out;
  for (const q of questions) {
    const seeing = candidates.filter((u) => canSee(u, q.key));
    const pool = seeing.length ? seeing : candidates;
    const who = pool[seed % pool.length];
    out.set(who, [...(out.get(who) ?? []), q]);
  }
  return out;
}

/**
 * Who a missing-info task may go to, most specific first: the step's
 * per-block rules (e.g. granite blocks → one person), narrowed to the rule's
 * people when the owner picked some; else the rule's people.
 */
export function missingCandidates(
  rulePeople: string[],
  blockPeople: string[] | null,
): string[] {
  if (blockPeople?.length) {
    if (!rulePeople.length) return blockPeople;
    const both = blockPeople.filter((u) => rulePeople.includes(u));
    return both.length ? both : rulePeople;
  }
  return rulePeople;
}
