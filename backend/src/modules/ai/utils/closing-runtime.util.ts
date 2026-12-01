import { getSalesMode, setSalesMode, type SalesMode } from './sales-mode.util.js';

/** Phase 2C — closing DecisionTrace fields for outbound sends. */
export function buildClosingDecisionTrace(params: {
  runtimeContext?: Record<string, unknown> | null;
  artifactId?: string | null;
}): {
  source: 'closing_runtime';
  mode: 'closing';
  artifactId: string | null;
} | null {
  const salesMode = getSalesMode(params.runtimeContext);
  if (salesMode !== 'closing') return null;

  return {
    source: 'closing_runtime',
    mode: 'closing',
    artifactId: params.artifactId ?? null,
  };
}

/** Hard path: angry / over-cap escalate / tool escalate → human owns the lead. */
export function applyHardHumanOwned(
  runtimeContext: Record<string, any> | null | undefined,
): SalesMode {
  if (!runtimeContext) return 'human_owned';
  setSalesMode(runtimeContext, 'human_owned');
  return 'human_owned';
}

/** Decisions that must not freeform-send when the WA session window is closed. */
export const CLOSED_WINDOW_NON_FREEFORM_DECISIONS = [
  'TEMPLATE',
  'CONTINUE_ON_EVOLUTION',
  'SNOOZE_UNTIL_WINDOW',
  'ESCALATE_HUMAN',
] as const;

export function isClosedWindowNonFreeformDecision(decision: string): boolean {
  return (CLOSED_WINDOW_NON_FREEFORM_DECISIONS as readonly string[]).includes(
    decision,
  );
}
