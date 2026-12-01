/**
 * Saves R7 field conflicts (field-provenance.util.ts) on lead_states.facts._field_conflicts, merged
 * in SQL so a concurrent AI save of other keys is not lost. One entry per field: the newest wins.
 */
import { eq, sql } from 'drizzle-orm';
import { leadStates } from '../../../core/database/schema/leads.js';
import {
  FIELD_CONFLICTS_KEY,
  type FieldConflict,
} from './field-provenance.util.js';

type Db = { insert: any; update: any };

export async function saveFieldConflicts(
  db: Db,
  leadId: string,
  conflicts: FieldConflict[],
): Promise<void> {
  if (!conflicts.length) return;
  const byKey: Record<string, FieldConflict> = {};
  for (const c of conflicts) byKey[c.key] = c;
  await db
    .update(leadStates)
    .set({
      facts: sql`coalesce(${leadStates.facts}, '{}'::jsonb) || jsonb_build_object(${FIELD_CONFLICTS_KEY}::text, coalesce(${leadStates.facts} -> ${FIELD_CONFLICTS_KEY}::text, '{}'::jsonb) || ${JSON.stringify(byKey)}::jsonb)`,
      updatedAt: new Date(),
    })
    .where(eq(leadStates.leadId, leadId));
}
