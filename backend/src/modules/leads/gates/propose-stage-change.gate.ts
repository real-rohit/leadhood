/**
 * AI orchestration redesign, Phase 3 (see ai-orchestration-redesign/02-plan.md at repo root, §3.4).
 *
 * Pure function, zero model calls, zero DB access — exactly the "deterministic pre-execution gate"
 * pattern the redesign's market research (04-market-research-and-best-practices.md §5) found has a
 * controlled experiment behind it: gating a proposed state mutation against concrete evidence,
 * rather than trusting the LLM/caller to have gotten it right, measurably recovers a "silent policy
 * violation" failure mode — an agent (or any caller) advances a lead past a stage it hasn't actually
 * earned, with no error, leaving the pipeline in a wrong state. That symptom matches this project's
 * "leads get stuck / misrouted" complaint.
 *
 * Caller (`StageProgressionService.evaluate`) is responsible for loading `exitCriteria` (from the
 * FROM stage — leadStages.exitCriteria) and `facts` (from lead_states.facts) and passing them in;
 * this function does no I/O so it's trivially unit-testable.
 */

export interface ExitCriterion {
  key: string;
  label: string;
}

export interface StageChangeGateResult {
  allowed: boolean;
  reason?: string;
  missingCriteria?: ExitCriterion[];
}

/**
 * A criterion is satisfied if `facts[criterion.key]` is present and not an empty/falsy placeholder.
 * Deliberately simple (presence + truthiness) — richer per-criterion validators (numeric ranges,
 * enum membership) can be added later without changing this function's signature.
 */
export function checkStageExitCriteria(
  exitCriteria: ExitCriterion[] | null | undefined,
  facts: Record<string, unknown> | null | undefined,
): StageChangeGateResult {
  if (!exitCriteria || exitCriteria.length === 0) {
    return { allowed: true };
  }

  const safeFacts = facts ?? {};
  const missing = exitCriteria.filter((criterion) => {
    const value = safeFacts[criterion.key];
    return value === undefined || value === null || value === '' || value === false;
  });

  if (missing.length > 0) {
    return {
      allowed: false,
      reason: `Missing required facts before advancing: ${missing
        .map((m) => m.label)
        .join(', ')}`,
      missingCriteria: missing,
    };
  }

  return { allowed: true };
}
