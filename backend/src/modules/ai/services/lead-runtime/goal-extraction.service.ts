import { guardAiFieldPatch } from '../../../leads/utils/field-provenance.util.js';
import { saveFieldConflicts } from '../../../leads/utils/field-conflicts.store.js';
import { Injectable, Logger, Inject, forwardRef } from '@nestjs/common';
import { DatabaseService } from '../../../../core/database/database.service.js';
import { leads, leadStates } from '../../../../core/database/schema/leads.js';
import { eq } from 'drizzle-orm';
import {
  buildLeadColumnUpdates,
  EXTRACTED_FIELD_LEAD_COLUMNS,
  promoteCustomerPhoneToLead,
} from '../../../leads/utils/lead-column-sync.util.js';
import {
  restoreHumanConfirmedFacts,
  stripAiPayloadOfHumanConfirmed,
} from '../../../leads/utils/human-confirmed-facts.util.js';
import { SocialWhatsAppMergeService } from '../../../leads/services/social-whatsapp-merge.service.js';
import { LeadEnquiriesService } from '../../../leads/lead-enquiries.service.js';

@Injectable()
export class GoalExtractionService {
  private readonly logger = new Logger(GoalExtractionService.name);

  constructor(
    private readonly db: DatabaseService,
    @Inject(forwardRef(() => SocialWhatsAppMergeService))
    private readonly socialWhatsAppMerge: SocialWhatsAppMergeService,
    @Inject(forwardRef(() => LeadEnquiriesService))
    private readonly leadEnquiries: LeadEnquiriesService,
  ) {}

  /**
   * Draft product enquiry rows from an explicit AI tool payload
   * (draft_product_enquiry).
   */
  async draftEnquiriesFromExtractedData(
    leadId: string,
    extractedData: Record<string, unknown> | null | undefined,
  ): Promise<void> {
    if (!extractedData || Object.keys(extractedData).length === 0) return;
    const [leadRow] = await this.db.db
      .select({ organizationId: leads.organizationId })
      .from(leads)
      .where(eq(leads.id, leadId))
      .limit(1);
    if (!leadRow?.organizationId) return;
    await this.leadEnquiries.upsertAiDraftsFromExtraction(
      leadRow.organizationId,
      leadId,
      extractedData,
    );
  }

  async parseAndPersistExtraction(
    leadId: string,
    extractedPayload: Record<string, any>,
  ): Promise<void> {
    try {
      const [currentState] = await this.db.db
        .select({ extractedData: leadStates.extractedData, facts: leadStates.facts })
        .from(leadStates)
        .where(eq(leadStates.leadId, leadId));

      // R7: a form / person value is never replaced; a different AI value becomes a conflict.
      const guarded = guardAiFieldPatch({
        patch: stripAiPayloadOfHumanConfirmed(currentState?.extractedData || {}, extractedPayload || {}),
        facts: currentState?.facts as Record<string, unknown>,
        extractedData: currentState?.extractedData as Record<string, unknown>,
      });
      const safePayload = guarded.patch;
      if (currentState && guarded.conflicts.length) {
        await saveFieldConflicts(this.db.db, leadId, guarded.conflicts);
      }

      const mergedData = currentState
        ? restoreHumanConfirmedFacts(currentState.extractedData || {}, {
            ...(currentState.extractedData || {}),
            ...safePayload,
          })
        : safePayload;

      if (!currentState) {
        this.logger.warn(
          `[GoalExtractionService] No lead state found for leadId ${leadId}. Initializing new state.`,
        );
        await this.db.db.insert(leadStates).values({
          leadId,
          extractedData: mergedData,
        });
      } else {
        await this.db.db
          .update(leadStates)
          .set({
            extractedData: mergedData,
            updatedAt: new Date(),
          })
          .where(eq(leadStates.leadId, leadId));
      }

      await this.syncLeadColumnsFromExtraction(leadId, safePayload);

      // Product enquiries are drafted only via the draft_product_enquiry tool.

      this.logger.log(
        `[GoalExtractionService] Successfully deep merged extraction data for leadId ${leadId}`,
      );
    } catch (error: any) {
      this.logger.error(
        `[GoalExtractionService] Failed to persist extraction for lead ${leadId}: ${error.message}`,
        error.stack,
      );
      throw error;
    }
  }

  /**
   * Sync CRM lead columns from extraction.
   * Customer phone always promotes to leads.phone as soon as we have it
   */
  private async syncLeadColumnsFromExtraction(
    leadId: string,
    extractedPayload: Record<string, unknown>,
  ): Promise<void> {
    if (Object.keys(extractedPayload).length === 0) return;

    const [lead] = await this.db.db
      .select({
        phone: leads.phone,
        name: leads.name,
        email: leads.email,
        company: leads.company,
        organizationId: leads.organizationId,
        conversationId: leads.conversationId,
      })
      .from(leads)
      .where(eq(leads.id, leadId))
      .limit(1);

    if (!lead) return;

    const columnUpdates = buildLeadColumnUpdates(
      extractedPayload,
      EXTRACTED_FIELD_LEAD_COLUMNS,
      lead,
    );

    if (!columnUpdates.phone) {
      const promoted = promoteCustomerPhoneToLead(extractedPayload, lead.phone);
      if (promoted) columnUpdates.phone = promoted;
    }

    if (Object.keys(columnUpdates).length === 0) return;

    await this.db.db
      .update(leads)
      .set({ ...columnUpdates, updatedAt: new Date() })
      .where(eq(leads.id, leadId));

    this.logger.log(
      `[GoalExtractionService] Synced lead columns for ${leadId}: ${JSON.stringify(columnUpdates)}`,
    );

    if (columnUpdates.phone) {
      await this.socialWhatsAppMerge.maybeMergeAfterPhoneSet({
        organizationId: lead.organizationId,
        leadId,
        previousPhone: lead.phone,
        newPhone: columnUpdates.phone,
        conversationId: lead.conversationId,
      });
    }
  }

  generateToolSchema(expectedFieldsDefinition: any[]): any {
    return {
      type: 'object',
      properties: {
        data: {
          type: 'object',
          description:
            'Strictly typed key-value pairs of extracted information based on the required schema',
        },
      },
      required: ['data'],
    };
  }
}
