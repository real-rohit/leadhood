/**
 * AI orchestration redesign, Phase 4 — Act-loop extraction (see
 * ai-orchestration-redesign/05-act-loop-extraction-plan.md). Mechanical extraction of the
 * `park_for_later` tool's dispatch branch from `ai-agent.service.ts` — behavior unchanged, including
 * argument parsing (this tool parses `tc.function.arguments` itself rather than using the shared
 * `parsedArgs` variable some other branches use — that inconsistency is preserved, not "fixed", per
 * the extraction's own rule: don't change behavior while extracting).
 *
 * Only the `leadState` mutation is kept as direct in-place mutation (not a returned description) —
 * see the plan's note on resolving "mutate directly vs. describe-then-apply" only once this pattern is
 * validated on more tools; `draft_product_enquiry` (tool #1) had no leadState mutation to test this on.
 */
import type { BusinessActionDispatcherService } from '../../lead-runtime/business-action-dispatcher.service.js';
import { setSalesMode } from '../../../utils/sales-mode.util.js';

export interface ParkForLaterDeps {
  dispatcher: Pick<BusinessActionDispatcherService, 'dispatchActions'>;
}

export interface ParkForLaterContext {
  organizationId: string;
  leadId: string;
}

export type ParkForLaterResult =
  | { success: true; message: string }
  | { success: false; error: string };

/**
 * Executes the park-for-later business action and — on success — mutates `leadState` in place
 * exactly as the original inline code did (clears active goals/process, flips sales mode to
 * nurturing, stamps parked-at metadata). Returns the tool-result payload shape for the caller to push
 * onto `chatMessages`.
 */
export async function executeParkForLater(
  deps: ParkForLaterDeps,
  ctx: ParkForLaterContext,
  toolArgumentsJson: string | undefined,
  leadState: any,
): Promise<ParkForLaterResult> {
  try {
    const args = JSON.parse(toolArgumentsJson || '{}');
    const reason =
      typeof args.reason === 'string' && args.reason.trim()
        ? args.reason.trim()
        : 'Customer deferred purchase';
    const resumeAt =
      typeof args.resumeAt === 'string' ? args.resumeAt.trim() : undefined;

    await deps.dispatcher.dispatchActions(
      [
        {
          type: 'CAPTURE_OUTCOME',
          version: 1,
          module: 'LeadsModule',
          executionMode: 'SYNC' as any,
          description: 'Park lead for future nurture',
          payloadSchemaSnapshot: {},
          payload: {
            outcome: 'future',
            resumeAt,
            reason,
          },
        } as any,
      ],
      {
        organizationId: ctx.organizationId,
        leadId: ctx.leadId,
      },
    );

    if (leadState) {
      if (!leadState.runtimeContext) leadState.runtimeContext = {};
      setSalesMode(leadState.runtimeContext, 'nurturing');
      leadState.runtimeContext.parkedForLater = true;
      leadState.runtimeContext.parkedAt = new Date().toISOString();
      leadState.runtimeContext.nurtureParkReason = reason;
      if (resumeAt) {
        leadState.runtimeContext.parkedUntilHint = resumeAt;
      }
    }

    return {
      success: true,
      message:
        'Lead PARKED for later. Goals cleared. Confirm follow-up timing; do not continue qualification/closing questions.',
    };
  } catch (e: any) {
    return { success: false, error: e.message || 'park_for_later failed' };
  }
}
