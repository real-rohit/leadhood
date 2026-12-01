import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../../../../core/database/database.service.js';
import { eq } from 'drizzle-orm';
import { leadStates } from '../../../../core/database/schema/leads.js';
import { guardAiExtractedDataWrite } from '../../../leads/utils/field-provenance.util.js';
import { saveFieldConflicts } from '../../../leads/utils/field-conflicts.store.js';

@Injectable()
export class RuntimeStateService {
  constructor(private db: DatabaseService) {}

  /**
   * Loads the lead's AI state (extracted data, objections, runtime context).
   * A lead with no lead_states row gets an empty state.
   */
  async loadRuntimeState(leadId: string): Promise<any> {
    const [row] = await this.db.db
      .select()
      .from(leadStates)
      .where(eq(leadStates.leadId, leadId))
      .limit(1);

    return {
      leadState: {
        leadId,
        extractedData: row?.extractedData || {},
        objections: row?.objections || [],
        commitments: row?.commitments || [],
        preferredLanguage: row?.preferredLanguage || 'en',
        runtimeContext: row?.runtimeContext || {},
      },
    };
  }

  /**
   * Saves the updated lead state back to the database.
   */
  async saveLeadState(leadId: string, leadState: any): Promise<void> {
    // R7: the turn's extracted_data must not replace a form / person value; a different AI value
    // is kept as a conflict on the lead instead (field-provenance.util.ts).
    let extractedData: Record<string, unknown> = leadState.extractedData || {};
    let conflicts: ReturnType<typeof guardAiExtractedDataWrite>['conflicts'] = [];
    const [current] = await this.db.db
      .select({ facts: leadStates.facts, extractedData: leadStates.extractedData })
      .from(leadStates)
      .where(eq(leadStates.leadId, leadId))
      .limit(1);
    if (current) {
      const guarded = guardAiExtractedDataWrite({
        previous: current.extractedData as Record<string, unknown>,
        next: extractedData,
        facts: current.facts as Record<string, unknown>,
      });
      extractedData = guarded.next;
      conflicts = guarded.conflicts;
      leadState.extractedData = extractedData;
    }
    const values = {
      extractedData,
      objections: leadState.objections || [],
      commitments: leadState.commitments || [],
      preferredLanguage: leadState.preferredLanguage ?? null,
      runtimeContext: leadState.runtimeContext || {},
      updatedAt: new Date(),
    };
    try {
      await this.db.db
        .insert(leadStates)
        .values({ leadId, ...values })
        .onConflictDoUpdate({ target: leadStates.leadId, set: values });
      if (conflicts.length) await saveFieldConflicts(this.db.db, leadId, conflicts);
    } catch (err) {
      console.error('saveLeadState DB Error:', err);
      throw err;
    }
  }
}
