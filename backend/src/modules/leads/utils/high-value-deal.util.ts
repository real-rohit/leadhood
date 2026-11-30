/**
 * AI orchestration redesign — high-value deal handoff trigger (see
 * ai-orchestration-redesign/04-market-research-and-best-practices.md §8, trigger #7). Pure decision
 * function, called from both places `leads.value` gets written (`LeadsService.update` for manual
 * dashboard/MCP edits, `memory-extraction.worker.ts` for AI-extracted budget numbers) so the two
 * write paths share one rule instead of drifting.
 *
 * Fires only on the CROSSING (previousValue below threshold, newValue at-or-above it) — not on every
 * save of an already-high-value lead, which would re-open a task every time an unrelated field on the
 * same lead gets touched.
 */
export function shouldTriggerHighValueHandoff(
  previousValue: number,
  newValue: number,
  threshold: number | null | undefined,
): boolean {
  if (!threshold || threshold <= 0) return false;
  if (!Number.isFinite(newValue) || newValue < threshold) return false;
  if (Number.isFinite(previousValue) && previousValue >= threshold) return false;
  return true;
}
