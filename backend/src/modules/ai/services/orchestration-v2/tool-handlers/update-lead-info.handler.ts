/**
 * AI orchestration redesign, Act-loop extraction — the 6th of 7 tools, and the one that was blocked
 * for most of this project (see ai-orchestration-redesign/06-current-state-and-resume-guide.md §3 for
 * the full history). Unlike the prior 5 extractions, this is NOT a behavior-preserving mechanical
 * extraction — it's a deliberate redesign, decided with the owner, of what the old
 * `update_lead_info`/`save_lead_memory` handlers did:
 *
 * 1. Extract & save data -> kept, but writes to `lead_states.facts` (the Phase 1 unified store)
 *    instead of the old `lead_states.extracted_data`. Still runs the SAME sanitization the old handler
 *    did (`sanitizeExtractionPayload` — refusal-phrase detection, strict enum matching, rejecting
 *    non-monetary text in price/budget fields) via `resolvedFieldsToJsonSchema`, which turns
 *    `RetrieveService`'s `requiredFields` into the `{type, enum?}`-per-key shape that validator
 *    expects — it was never actually Goal-Engine-specific, it just always received the Goal Engine's
 *    schema before. This was NOT part of the redesign decision; it's real data-quality protection that
 *    would have silently regressed if dropped, caught only by re-reading the old handler line by line
 *    before wiring this one in, not by the original 3-part design conversation.
 * 2. Figure out which fields are needed -> no longer this handler's job. `RetrieveService` now
 *    computes this once per turn via `resolveRequiredFields(stage, segment)` — see
 *    retrieve.service.ts — because segment is already known (classified in Understand) before Act
 *    runs, unlike the old Goal Engine which discovered segment and field-requirements together,
 *    incrementally, goal-node by goal-node, mid-turn. The same list is now ALSO the sanitization
 *    schema (see #1) — one source of truth for "what fields exist and what shape they are".
 * 3. "Is this already known" dedup check -> DROPPED. The old system ran a separate LLM call
 *    (`SemanticMemoryService.preEvaluateGoal`) for this. Decision: trust the main reply-drafting call
 *    instead — it already sees the full facts + conversation in its prompt, so it should not re-ask
 *    known info without a dedicated check. Revisit only if real conversations show the AI re-asking.
 * 4. Mid-loop system-prompt/tool-schema rebuild -> ELIMINATED, not just deferred. It existed only to
 *    react to #2 being unknown until goals activated mid-turn; since #2 is now resolved once upfront,
 *    there is nothing left to react to mid-turn.
 *
 * Still triggers stage progression exactly like the old handler did (Goal Engine's own
 * `updateGoalStates`/`evaluateLeadProcessState` are not called here — that responsibility already
 * lives in the live `StageProgressionService`, called here via the existing `memory_qualified` trigger,
 * the same one `NurtureClassifierService` uses for its own `nurture_intent` trigger).
 *
 * Additive — NOT wired into ai-agent.service.ts's live dispatch. That cutover (disabling the old
 * ~240-line inline handler) is a separate, deliberate step needing explicit owner sign-off, same
 * caution level as the segmentation classifier's live wiring.
 */
import type { Logger } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import type { DatabaseService } from '../../../../../core/database/database.service.js';
import { leadStates } from '../../../../../core/database/schema/leads.js';
import type { StageProgressionService } from '../../../../leads/stage-progression.service.js';
import { sanitizeExtractionPayload } from '../../../utils/field-extraction-validation.util.js';
import { resolvedFieldsToJsonSchema } from '../resolved-fields-to-json-schema.util.js';
import type { ResolvedRequiredField } from '../resolve-required-fields.util.js';
import {
  normalizeFactKeys,
  type LeadFieldIndex,
} from '../../../../leads/utils/lead-fields.util.js';
import { guardAiFieldPatch, type FieldConflict } from '../../../../leads/utils/field-provenance.util.js';
import { saveFieldConflicts } from '../../../../leads/utils/field-conflicts.store.js';

export interface UpdateLeadInfoDeps {
  db: Pick<DatabaseService, 'db'>;
  stageProgression: Pick<StageProgressionService, 'evaluate'> &
    Partial<Pick<StageProgressionService, 'reevaluateAfterLeadInfoChanged'>>;
  logger?: Pick<Logger, 'warn'>;
}

export interface UpdateLeadInfoContext {
  organizationId: string;
  leadId: string;
  /** From RetrieveService.retrieve()'s result — the same list used to build the tool's own JSON
   * schema this turn, reused here as the sanitization schema too. */
  requiredFields: ResolvedRequiredField[];
  /** The org's Lead Fields: keys are saved under the org's key (customerCity → city). */
  index?: LeadFieldIndex;
}

export type UpdateLeadInfoResult =
  | { success: true; message: string; updatedKeys: string[]; saved: Record<string, unknown> }
  | { success: false; error: string };

export async function executeUpdateLeadInfo(
  deps: UpdateLeadInfoDeps,
  ctx: UpdateLeadInfoContext,
  toolArgumentsJson: string | undefined,
): Promise<UpdateLeadInfoResult> {
  try {
    const args = JSON.parse(toolArgumentsJson || '{}');
    const rawData = args?.data;
    if (!rawData || typeof rawData !== 'object' || Array.isArray(rawData)) {
      return { success: false, error: 'update_lead_info requires a "data" object.' };
    }

    const schema = resolvedFieldsToJsonSchema(ctx.requiredFields);
    const patch = sanitizeExtractionPayload(
      ctx.index ? normalizeFactKeys(rawData, ctx.index) : rawData,
      schema,
    );
    // A value an agent confirmed, or one a lead form filled, is never overwritten by the AI (R7):
    // a different value is kept as a conflict for the agent to pick (field-provenance.util.ts).
    let conflicts: FieldConflict[] = [];
    if (Object.keys(patch).length) {
      const [state] = await deps.db.db
        .select({ facts: leadStates.facts, extractedData: leadStates.extractedData })
        .from(leadStates)
        .where(eq(leadStates.leadId, ctx.leadId))
        .limit(1);
      const guarded = guardAiFieldPatch({
        patch,
        facts: state?.facts as Record<string, unknown>,
        extractedData: state?.extractedData as Record<string, unknown>,
        index: ctx.index,
      });
      for (const k of Object.keys(patch)) if (!(k in guarded.patch)) delete patch[k];
      conflicts = guarded.conflicts;
      if (conflicts.length) await saveFieldConflicts(deps.db.db, ctx.leadId, conflicts);
    }
    const updatedKeys = Object.keys(patch);
    if (updatedKeys.length === 0) {
      return {
        success: true,
        message: conflicts.length
          ? `Not saved: ${conflicts.map((c) => c.key).join(', ')} already set by the ${conflicts[0].kept.source === 'form' ? 'customer\'s form' : 'team'}; the team will check the difference.`
          : 'No fields with a real value to save.',
        updatedKeys: [],
        saved: {},
      };
    }

    // Merge into the existing facts blob at the SQL level (not read-then-write) so two concurrent
    // saves for the same lead can't clobber each other's keys.
    await deps.db.db
      .insert(leadStates)
      .values({ leadId: ctx.leadId, facts: patch })
      .onConflictDoUpdate({
        target: leadStates.leadId,
        set: {
          facts: sql`${leadStates.facts} || ${JSON.stringify(patch)}::jsonb`,
          updatedAt: new Date(),
        },
      });

    try {
      await deps.stageProgression.evaluate(ctx.organizationId, ctx.leadId, {
        trigger: 'memory_qualified',
      });
      // §10bb: retry a remembered blocked move / auto-advance once this stage's criteria are met.
      await deps.stageProgression.reevaluateAfterLeadInfoChanged?.(ctx.organizationId, ctx.leadId);
    } catch (progErr: any) {
      deps.logger?.warn?.(
        `Stage progression after update_lead_info failed: ${progErr?.message}`,
      );
    }

    return {
      success: true,
      message: `Saved: ${updatedKeys.join(', ')}`,
      updatedKeys,
      saved: patch,
    };
  } catch (e: any) {
    return { success: false, error: e.message || 'update_lead_info failed' };
  }
}
