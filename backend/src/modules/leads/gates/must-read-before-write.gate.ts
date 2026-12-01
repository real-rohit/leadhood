/**
 * AI orchestration redesign — the `must_read_before_write` gate (§7 item 4 of
 * ai-orchestration-redesign/06-current-state-and-resume-guide.md; see
 * 04-market-research-and-best-practices.md's "Pipeline / stage progression" section — "no mutation of
 * a lead the agent hasn't loaded current state for... straight from the paper; cheap; catches a real
 * class of race bug"). Same pure-function, zero-I/O shape as `propose-stage-change.gate.ts` — the
 * caller loads both timestamps and passes them in.
 *
 * The race this catches: a turn loads a lead's state once at the start (`updatedAt` = T0), reasons
 * about it for the rest of the turn (possibly seconds, across several tool/LLM calls), then writes a
 * mutation based on that T0 snapshot. If something else — a human editing the lead on the dashboard, a
 * concurrent aggregated-message turn for the same lead, another background job — wrote to the record
 * in between, the T0-based write silently overwrites or contradicts that concurrent change with no
 * error. The paper's own framing: *"no error is raised, and the agent confidently reports task
 * completion, leaving the system in a wrong state"* — exactly this project's own "stuck/misrouted
 * leads" complaint, from a different angle than the exit-criteria gate.
 *
 * Scoped for now to `StageProgressionService.evaluate`'s own write (`leads.stageId`) — the codebase's
 * one central, already-gated, AI-driven mutation point for stage changes. NOT applied to
 * `update_lead_info`/`save_lead_memory`'s `lead_states.facts` writes: those already merge atomically
 * at the SQL level (`facts || $patch`), which is race-safe by construction for the keys being merged —
 * a real staleness check there would be a narrower, separate follow-up, not bundled into this pass.
 */

export interface MustReadBeforeWriteResult {
  allowed: boolean;
  reason?: string;
}

/**
 * `readAtUpdatedAt` — the record's `updatedAt` captured when the caller first loaded it this turn.
 * `currentUpdatedAt` — a fresh read of the same column, taken immediately before the write.
 * Missing either value means there's nothing to compare against (e.g. the record didn't exist at read
 * time) — allow rather than block on an inconclusive check.
 */
export function checkMustReadBeforeWrite(
  readAtUpdatedAt: Date | string | null | undefined,
  currentUpdatedAt: Date | string | null | undefined,
): MustReadBeforeWriteResult {
  if (!readAtUpdatedAt || !currentUpdatedAt) {
    return { allowed: true };
  }

  const readTime = new Date(readAtUpdatedAt).getTime();
  const currentTime = new Date(currentUpdatedAt).getTime();

  if (Number.isNaN(readTime) || Number.isNaN(currentTime)) {
    return { allowed: true };
  }

  if (currentTime > readTime) {
    return {
      allowed: false,
      reason: `Record changed since it was read (read at ${new Date(readTime).toISOString()}, now updated at ${new Date(currentTime).toISOString()}) — reload current state before writing.`,
    };
  }

  return { allowed: true };
}
