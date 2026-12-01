/**
 * Undo-safe lead stage writes (AI Agent Brain History undo, addendum WS-M).
 *
 * A stage revert made by the undo button must look like a plain write to the lead row but must
 * NOT behave like a person moving the lead: no `stage_changed` routing re-run, no won/lost side
 * effects (customer upsert, task auto-close, follow-up lifecycle), and the timeline row is of
 * type `undo` rather than `stage_change` so the funnel / Meta CAPI see "the latest stage change
 * of this lead was undone" (meta-capi.util `dropUndoneStageLeads`).
 */

/** Only value today; kept as a union so a later `'import'` / `'merge'` source can reuse the switch. */
export type LeadWriteSource = 'undo';

/** `lead_activities.type` written by an undo revert (stage or task). */
export const UNDO_ACTIVITY_TYPE = 'undo';

/** Timeline types that count as "a stage write" when looking for the latest one per lead. */
export const STAGE_WRITE_ACTIVITY_TYPES = [
  'stage_change',
  UNDO_ACTIVITY_TYPE,
] as const;

export type LeadUpdateWriteOptions = {
  stageChangeMetadata?: Record<string, unknown>;
  stageChangeDescription?: string;
  /** `'undo'` = Brain History undo: skip routing + side effects, write an `undo` timeline row. */
  source?: LeadWriteSource;
};

export type StageActivityRow = {
  type: 'stage_change' | typeof UNDO_ACTIVITY_TYPE;
  description: string;
  metadata: Record<string, unknown>;
};

/** The `lead_activities` row for a stage write; `undo` rows carry `metadata.undo = 'stage'`. */
export function stageChangeActivity(params: {
  source?: LeadWriteSource;
  fromStageId: string | null;
  toStageId: string;
  toStageName?: string | null;
  description?: string;
  metadata?: Record<string, unknown>;
}): StageActivityRow {
  const name = params.toStageName || params.toStageId;
  const base = { fromStageId: params.fromStageId, toStageId: params.toStageId };
  if (params.source === 'undo') {
    return {
      type: UNDO_ACTIVITY_TYPE,
      description:
        params.description || `Stage change undone — back to ${name}`,
      metadata: { ...base, undo: 'stage', ...(params.metadata || {}) },
    };
  }
  return {
    type: 'stage_change',
    description: params.description || `Stage updated to ${name}`,
    metadata: { ...base, ...(params.metadata || {}) },
  };
}

/** Won / lost / future hooks (customer upsert, task auto-close, follow-up lifecycle) run only for real moves. */
export function runsStageSideEffects(source?: LeadWriteSource): boolean {
  return source !== 'undo';
}

/**
 * Whether `stage_changed` routing rules re-check the lead after this write. Mirrors the rule in
 * `LeadsService.update`: a real move to another open stage without a hand-picked owner.
 */
export function shouldRerunStageRouting(params: {
  stageId?: string | null;
  previousStageId?: string | null;
  assignedUserId?: string | null;
  stageClosed: boolean;
  stageFuture: boolean;
  source?: LeadWriteSource;
}): boolean {
  if (params.source === 'undo') return false;
  if (!params.stageId || params.stageId === params.previousStageId)
    return false;
  if (params.assignedUserId !== undefined) return false;
  return !params.stageClosed && !params.stageFuture;
}

/**
 * `leads.is_open` after an undo revert: back to an open stage reopens the lead, back into a
 * won / lost / future stage closes it again. `null` = leave the column alone (plain writes).
 */
export function undoOpenState(
  source: LeadWriteSource | undefined,
  stageKind: string | null | undefined,
): boolean | null {
  if (source !== 'undo' || !stageKind) return null;
  return !(
    stageKind === 'won' ||
    stageKind === 'lost' ||
    stageKind === 'future'
  );
}
