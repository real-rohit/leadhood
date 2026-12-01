import { AsyncLocalStorage } from 'async_hooks';

/**
 * Who an AI call is for (roadmap R2). Entered once per processed customer turn (and around
 * other lead-scoped jobs) so that `logUsage` can stamp lead / conversation / turn ids and the
 * reply language on every `ai_usage_logs` row without threading them through the ~40
 * generateText / generateStructured call sites. Same pattern as abort-context.ts.
 *
 * The store object is mutated in place by `patchAiCallContext`, so a value learnt later in
 * the turn (lead id after the lead lookup, language after it is resolved) reaches every AI
 * call that follows in the same async flow.
 */
export interface AiCallContext {
  organizationId?: string | null;
  conversationId?: string | null;
  leadId?: string | null;
  /** One id per processed customer turn: groups the understand, reply-loop and validate calls. */
  turnId?: string | null;
  /** Resolved reply language of the turn (english | hindi | hinglish). */
  language?: string | null;
  /** AI Employees: the employee and run the call was made for (per-employee cost, budget pool). */
  employeeId?: string | null;
  runId?: string | null;
  /** Video Studio: the confirmed paid run (studio_run_charges.id), stamped as metadata.studioRunId. */
  studioRunId?: string | null;
  /**
   * Video Studio edit quality (High / Medium / Fast): the models a Super Admin set for this
   * project's quality. A model here wins over the org's Studio model picks for that job.
   */
  studioModels?: { script?: string | null; planning?: string | null; image?: string | null } | null;
}

export const aiCallContext = new AsyncLocalStorage<AiCallContext>();

/** The current call context, or undefined outside a wrapped flow (workers, MCP, cron). */
export function currentAiCallContext(): AiCallContext | undefined {
  return aiCallContext.getStore();
}

/** Add to the current context (no-op outside one). Keys set to undefined are ignored. */
export function patchAiCallContext(patch: Partial<AiCallContext>): void {
  const store = aiCallContext.getStore();
  if (!store) return;
  for (const [k, v] of Object.entries(patch)) {
    if (v !== undefined) (store as Record<string, unknown>)[k] = v;
  }
}
