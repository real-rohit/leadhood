/**
 * S4 stage-change logging. Every writer of a lead's stage must leave (1) a `stage_change` row in
 * lead_activities and (2) `domainEvents.leadStageChanged` (which writes the experience-ledger outcome and
 * tells Meta). `LeadsService.update` does both; writers that update the row directly call this helper for
 * the activity next to their `leadStageChanged` call. The audit of every writer is in
 * `stage-writers.spec.ts` and in the module README.
 */
import { leadActivities } from '../../../core/database/schema/index.js';
import { stageChangeActivity } from '../../leads/utils/stage-undo.util.js';

type Db = {
  insert: (table: typeof leadActivities) => {
    values: (v: any) => unknown;
  };
};

export async function logStageMoveActivity(
  db: Db,
  input: {
    organizationId: string;
    leadId: string;
    fromStageId: string | null;
    toStageId: string;
    toStageName?: string | null;
    description: string;
    metadata?: Record<string, unknown>;
    performedById?: string | null;
  },
): Promise<void> {
  const row = stageChangeActivity({
    fromStageId: input.fromStageId,
    toStageId: input.toStageId,
    toStageName: input.toStageName,
    description: input.description,
    metadata: input.metadata,
  });
  await db.insert(leadActivities).values({
    organizationId: input.organizationId,
    leadId: input.leadId,
    type: row.type,
    description: row.description,
    metadata: row.metadata,
    performedById: input.performedById ?? null,
  });
}
