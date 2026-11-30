/**
 * AI orchestration redesign, Act-loop extraction — the 7th and last tool (see
 * update-lead-info.handler.ts's file header for the full redesign rationale and history; this is its
 * sibling). Original tool purpose, preserved exactly: a freeform escape hatch for a fact that is NOT
 * one of the current turn's known-required fields (e.g. referral source, a warehouse note) — as
 * opposed to `update_lead_info`, which is for the bounded set of fields `resolveRequiredFields`
 * already determined are relevant this turn. Both tools write to the same place
 * (`lead_states.facts`) via the same merge mechanic; the distinction is which JSON-schema the LLM
 * sees for each (constrained vs. free-key), preserved from the original tool design.
 *
 * The old code's `save_lead_memory` -> `update_lead_info` redirect (when the LLM picked a `key` that
 * happened to match a live goal schema field) is DROPPED here, not preserved: both tools write to the
 * exact same store now, so which one the LLM picked no longer matters for where the data lands. That
 * redirect existed only to reconcile two different Goal-Engine-era storage locations
 * (`extracted_data` vs. a separate memory table) — a problem that doesn't exist in the new design.
 *
 * Sanitizes `value` via `sanitizeLeadMemoryValue` (field-extraction-validation.util.ts) — the exact
 * same call the old inline handler made. This is real data hygiene (trims strings, drops "UNKNOWN"/
 * "NOT_ASKED" placeholders, filters empty array entries), not Goal-Engine-specific, so it's kept as-is
 * rather than being part of the redesign decision.
 *
 * Additive — NOT wired into ai-agent.service.ts's live dispatch. See update-lead-info.handler.ts.
 */
import { sql } from 'drizzle-orm';
import type { DatabaseService } from '../../../../../core/database/database.service.js';
import { leadStates } from '../../../../../core/database/schema/leads.js';
import { sanitizeLeadMemoryValue } from '../../../utils/field-extraction-validation.util.js';
import {
  isLeadSignalKey,
  type LeadFieldIndex,
} from '../../../../leads/utils/lead-fields.util.js';

export interface SaveLeadMemoryDeps {
  db: Pick<DatabaseService, 'db'>;
}

export interface SaveLeadMemoryContext {
  leadId: string;
  /** The org's Lead Fields: a known fact is saved under the org's key; signals are not saved. */
  index?: LeadFieldIndex;
}

export type SaveLeadMemoryResult =
  | { success: true; message: string; key: string }
  | { success: false; error: string };

export async function executeSaveLeadMemory(
  deps: SaveLeadMemoryDeps,
  ctx: SaveLeadMemoryContext,
  toolArgumentsJson: string | undefined,
): Promise<SaveLeadMemoryResult> {
  try {
    const args = JSON.parse(toolArgumentsJson || '{}');
    const rawKey = typeof args?.key === 'string' ? args.key.trim() : '';

    if (!rawKey) {
      return { success: false, error: 'save_lead_memory requires a non-empty "key".' };
    }
    if (ctx.index && isLeadSignalKey(rawKey)) {
      return { success: true, message: `${rawKey} is detected by the system; not saved.`, key: rawKey };
    }
    const key = ctx.index ? ctx.index.canonical(rawKey) : rawKey;

    const value = sanitizeLeadMemoryValue(args?.value);
    if (value === null) {
      return { success: true, message: 'Empty value skipped.', key };
    }

    const patch = { [key]: value };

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

    return { success: true, message: `Saved ${key}.`, key };
  } catch (e: any) {
    return { success: false, error: e.message || 'save_lead_memory failed' };
  }
}
