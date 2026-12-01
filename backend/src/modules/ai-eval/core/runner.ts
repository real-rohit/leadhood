import { runDeterministicChecks } from './deterministic-checks.js';
import {
  GRADER_MODEL,
  GRADER_SCHEMA,
  GRADER_SYSTEM,
  graderSystem,
  buildGraderPrompt,
  costUsd,
  emptyReplyVerdict,
  estimateGradeCostUsd,
  mergeVerdict,
  scoreVerdict,
} from './grader.js';
import type {
  EvalReplyPath,
  GoldenScenario,
  ScoredAttempt,
} from './eval.types.js';

/** The grader model behind an interface: the backend passes the org's Claude key, the CLI an env key. */
export interface GraderClient {
  grade(
    system: string,
    prompt: string,
    schema: Record<string, unknown>,
  ): Promise<{
    data: unknown;
    usage?: {
      promptTokens?: number;
      completionTokens?: number;
      cachedTokens?: number;
      cacheCreatedTokens?: number;
    };
  }>;
}

export interface RunOptions {
  organizationId: string;
  scenarios: GoldenScenario[];
  path: EvalReplyPath;
  grader: GraderClient;
  repeats: number;
  /** Stop starting new attempts once replies + grades cost this much (USD). */
  budgetUsd: number;
  concurrency?: number;
  onResult?: (r: ScoredAttempt) => Promise<void> | void;
  /** Checked between attempts; return true to stop (run cancelled). */
  shouldStop?: () => boolean | Promise<boolean>;
  /** How the grader names the business (its own profile, business-line.util.ts); default neutral. */
  businessLine?: string;
}

export interface CostEstimate {
  scenarios: number;
  repeats: number;
  attempts: number;
  replyUsd: number;
  graderUsd: number;
  totalUsd: number;
}

export function estimateRunCost(
  scenarios: GoldenScenario[],
  path: EvalReplyPath,
  repeats: number,
): CostEstimate {
  const reply =
    scenarios.reduce((n, s) => n + path.estimateReplyCostUsd(s), 0) * repeats;
  const grader =
    scenarios.reduce((n, s) => n + estimateGradeCostUsd(s), 0) * repeats;
  const r = (x: number) => Math.round(x * 100) / 100;
  return {
    scenarios: scenarios.length,
    repeats,
    attempts: scenarios.length * repeats,
    replyUsd: r(reply),
    graderUsd: r(grader),
    totalUsd: r(reply + grader),
  };
}

/** One scenario attempt: make the reply, run the code checks, grade. Never throws. */
export async function scoreAttempt(
  organizationId: string,
  scenario: GoldenScenario,
  attempt: number,
  path: EvalReplyPath,
  grader: GraderClient,
  businessLine?: string,
): Promise<ScoredAttempt> {
  const base: ScoredAttempt = {
    scenarioId: scenario.id,
    pattern: scenario.pattern,
    attempt,
    reply: null,
    score: null,
    rubric: null,
    mustDoMet: [],
    mustNotViolated: [],
    hardLimitFailures: [],
    deterministic: null,
    graderNotes: '',
    replyCostUsd: 0,
    graderCostUsd: 0,
    latencyMs: 0,
  };
  let reply: string | null = null;
  let grounding: string[] | undefined;
  let business: { teamContacts?: string[]; timingFacts?: string[] } = {};
  try {
    const out = await path.generate({ organizationId, scenario, attempt });
    base.replyCostUsd = out.costUsd || 0;
    base.latencyMs = out.latencyMs || 0;
    if (out.skipped) return { ...base, skipped: out.skipped };
    reply = out.reply;
    base.reply = reply;
    grounding = out.groundingFacts;
    business = { teamContacts: out.teamContacts, timingFacts: out.timingFacts };
  } catch (err: any) {
    return {
      ...base,
      error: `reply: ${String(err?.message || err).slice(0, 300)}`,
    };
  }
  const findings = runDeterministicChecks(reply, scenario);
  base.deterministic = findings;
  if (findings.empty) {
    const v = emptyReplyVerdict(scenario);
    return { ...base, ...v, graderNotes: v.notes, score: scoreVerdict(v) };
  }
  try {
    const res = await grader.grade(
      graderSystem(businessLine),
      buildGraderPrompt(scenario, reply || '', findings, grounding, business),
      GRADER_SCHEMA,
    );
    const v = mergeVerdict(res.data, scenario, findings);
    return {
      ...base,
      rubric: v.rubric,
      mustDoMet: v.mustDoMet,
      mustNotViolated: v.mustNotViolated,
      hardLimitFailures: v.hardLimitFailures,
      graderNotes: v.notes,
      score: scoreVerdict(v),
      graderCostUsd: costUsd(GRADER_MODEL, res.usage),
    };
  } catch (err: any) {
    return {
      ...base,
      error: `grader: ${String(err?.message || err).slice(0, 300)}`,
    };
  }
}

/**
 * Every scenario `repeats` times (attempt 1 of every scenario first, then attempt 2…, so a run
 * cut short by the budget still covers the whole set once). Stops starting attempts at the budget.
 */
export async function runEval(o: RunOptions): Promise<{
  results: ScoredAttempt[];
  stoppedReason: 'done' | 'budget' | 'cancelled';
}> {
  const queue: Array<{ s: GoldenScenario; attempt: number }> = [];
  for (let a = 1; a <= o.repeats; a++)
    for (const s of o.scenarios) queue.push({ s, attempt: a });
  const results: ScoredAttempt[] = [];
  let spent = 0;
  let stoppedReason: 'done' | 'budget' | 'cancelled' = 'done';
  const conc = Math.max(1, Math.min(8, o.concurrency ?? 4));
  let next = 0;
  const worker = async () => {
    while (next < queue.length) {
      if (stoppedReason !== 'done') return;
      if (o.shouldStop && (await o.shouldStop())) {
        stoppedReason = 'cancelled';
        return;
      }
      // Re-check after the await: another worker may have taken the last item meanwhile.
      if (next >= queue.length || stoppedReason !== 'done') return;
      const item = queue[next];
      const nextCost =
        o.path.estimateReplyCostUsd(item.s) + estimateGradeCostUsd(item.s);
      if (spent + nextCost > o.budgetUsd) {
        stoppedReason = 'budget';
        return;
      }
      next++;
      const r = await scoreAttempt(
        o.organizationId,
        item.s,
        item.attempt,
        o.path,
        o.grader,
        o.businessLine,
      );
      spent += r.replyCostUsd + r.graderCostUsd;
      results.push(r);
      await o.onResult?.(r);
    }
  };
  await Promise.all(Array.from({ length: conc }, worker));
  return { results, stoppedReason };
}
