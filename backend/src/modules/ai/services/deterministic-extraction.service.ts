import { Injectable, Logger } from '@nestjs/common';
import { AiCoreService } from './ai-core.service.js';
import { AiMemory } from '../../../core/database/schema/leads.js';
import {
  ZodExtractionSchema,
  ExtractedData,
} from '../schemas/extraction.schema.js';
import { groundContactNameInCustomerMessages } from '../../leads/utils/lead-name.util.js';
import {
  isFactHumanConfirmed,
  restoreHumanConfirmedFacts,
} from '../../leads/utils/human-confirmed-facts.util.js';

/**
 * Which lines a fact may come from. The memory worker feeds the extractor every line of the
 * relationship (chat, calls, team notes, task remarks — see memory-input.util.ts); before this
 * both prompts said "customer only", so a budget agreed on a call never became a fact.
 */
export const EXTRACTION_SOURCE_RULES = `SOURCES (each line starts with its role):
- customer = what the customer wrote. Always counts.
- call_recording / call_log = a phone call with the customer: a budget, quantity, size, city, timeline or product AGREED or STATED BY THE CUSTOMER on the call counts; never record what our side merely offered.
- internal_note = a note or task remark our team wrote after talking to the customer. Counts as the team's record of what the customer said.
- ai / agent = our side of the chat. NEVER take a value from these lines (what we offered is not what the customer agreed).
- system_event = a template / broadcast we sent: never a source of facts (its prices and product names are ours, not the customer's).
- Lines are in time order; a later line is newer. When the customer's own words and a call or note disagree, the newer one wins; when equally new, the customer's words win.
- contact_name: from customer lines only (a caller introducing themselves on a call counts only when clearly the customer, never our agent).`;

@Injectable()
export class DeterministicExtractionService {
  private readonly logger = new Logger(DeterministicExtractionService.name);

  constructor(private readonly aiCore: AiCoreService) {}

  async extractData(
    organizationId: string,
    currentFacts: Record<string, any>,
    unsummarizedMessages: { role: string; content: string }[],
  ): Promise<Record<string, any>> {
    if (unsummarizedMessages.length === 0) {
      return currentFacts;
    }

    const schema = {
      type: 'object',
      properties: {
        budget: { type: 'number', nullable: true },
        budget_confidence: { type: 'number' },
        location: { type: 'string', nullable: true },
        location_confidence: { type: 'number' },
        timeline: { type: 'string', nullable: true },
        timeline_confidence: { type: 'number' },
        property_type: { type: 'string', nullable: true },
        property_type_confidence: { type: 'number' },
        contact_name: { type: 'string', nullable: true },
        contact_name_confidence: { type: 'number' },
      },
      required: [
        'budget',
        'budget_confidence',
        'location',
        'location_confidence',
        'timeline',
        'timeline_confidence',
        'property_type',
        'property_type_confidence',
        'contact_name',
        'contact_name_confidence',
      ],
      additionalProperties: false,
    };

    // Facts only: the message intent comes from message analysis (one intent source per turn).
    const systemPrompt = `You are an expert data extraction engine.
Your sole purpose is to extract structured entities from the conversation lines below and return ONLY a valid JSON object.
Do NOT include any conversational text, markdown formatting, or explanations.
If a value is not explicitly mentioned or clearly implied, return null.

${EXTRACTION_SOURCE_RULES}

- budget: Convert spoken numbers into absolute integers (e.g., "80k" -> 80000, "1.5L" -> 150000).
- location: The city or area mentioned.
- timeline: Expected timeline (e.g., "ASAP", "2 months").
- property_type: The category of product, service, or requirement the customer is inquiring about (e.g., "SaaS Software", "Coaching", "3BHK flat", "Personal Training").
- contact_name: The customer's own name per the SOURCES rule — never a name from role "agent" / "ai" lines (agents often introduce themselves, e.g. "main Priyanka bol rahi hoon"). If only our side mentioned a name, return null for contact_name.

The messages may be in English, Hindi, or Hinglish (Hindi written in English alphabet) with typos.
Also, assign a confidence score (0.0 to 1.0) for each extracted field based on how explicitly it was stated.
`;

    const prompt = `CURRENT EXTRACTED DATA:
${JSON.stringify(
  {
    budget: currentFacts.budget,
    location: currentFacts.location,
    timeline: currentFacts.timeline,
    property_type: currentFacts.property_type,
    contact_name: currentFacts.contact_name,
  },
  null,
  2,
)}

NEW MESSAGES:
${unsummarizedMessages.map((m) => `${m.role}: ${m.content}`).join('\n')}

Output the updated extracted data structured exactly as requested. Override previous values ONLY if the new messages provide updated or more accurate information.`;

    let extractedData: ExtractedData;

    try {
      extractedData = await this.executeExtraction(
        organizationId,
        prompt,
        schema,
        systemPrompt,
      );
    } catch (error: any) {
      this.logger.warn(
        `First extraction attempt failed: ${error.message}. Retrying once...`,
      );
      try {
        extractedData = await this.executeExtraction(
          organizationId,
          prompt,
          schema,
          systemPrompt,
        );
      } catch (retryError: any) {
        this.logger.error(
          `Retry failed. Returning fallback empty state. Error: ${retryError.message}`,
        );
        // Return default empty state on complete failure
        extractedData = {
          budget: null,
          budget_confidence: 0,
          location: null,
          location_confidence: 0,
          timeline: null,
          timeline_confidence: 0,
          property_type: null,
          property_type_confidence: 0,
          contact_name: null,
          contact_name_confidence: 0,
        };
      }
    }

    const groundedContactName = groundContactNameInCustomerMessages(
      extractedData.contact_name,
      currentFacts.contact_name,
      unsummarizedMessages,
    );
    let resolvedContactName: string | null;
    let resolvedContactNameConfidence: number;
    if (groundedContactName !== null) {
      resolvedContactName = groundedContactName;
      resolvedContactNameConfidence =
        extractedData.contact_name !== null
          ? extractedData.contact_name_confidence
          : (currentFacts.contact_name_confidence ?? 0);
    } else if (extractedData.contact_name !== null) {
      // Agent-sourced proposal rejected — keep previous customer name if any
      resolvedContactName = currentFacts.contact_name ?? null;
      resolvedContactNameConfidence =
        currentFacts.contact_name_confidence ?? 0;
    } else {
      resolvedContactName = currentFacts.contact_name ?? null;
      resolvedContactNameConfidence =
        currentFacts.contact_name_confidence ?? 0;
    }

    // Merge new deterministic extraction into the current facts
    const merged = {
      ...currentFacts,
      budget:
        extractedData.budget !== null
          ? String(extractedData.budget)
          : (currentFacts.budget ?? null),
      budget_confidence:
        extractedData.budget !== null
          ? extractedData.budget_confidence
          : (currentFacts.budget_confidence ?? 0),
      location:
        extractedData.location !== null
          ? extractedData.location
          : (currentFacts.location ?? null),
      location_confidence:
        extractedData.location !== null
          ? extractedData.location_confidence
          : (currentFacts.location_confidence ?? 0),
      timeline:
        extractedData.timeline !== null
          ? extractedData.timeline
          : (currentFacts.timeline ?? null),
      timeline_confidence:
        extractedData.timeline !== null
          ? extractedData.timeline_confidence
          : (currentFacts.timeline_confidence ?? 0),
      property_type:
        extractedData.property_type !== null
          ? extractedData.property_type
          : (currentFacts.property_type ?? null),
      property_type_confidence:
        extractedData.property_type !== null
          ? extractedData.property_type_confidence
          : (currentFacts.property_type_confidence ?? 0),
      contact_name: resolvedContactName,
      contact_name_confidence: resolvedContactNameConfidence,
      last_updated: new Date().toISOString(),
    };

    return restoreHumanConfirmedFacts(currentFacts, merged);
  }

  /**
   * T3.2: Conservative union-schema extraction for all process goal fields.
   * Only extracts values explicitly stated by the customer — no assumptions.
   */
  async extractGoalFields(
    organizationId: string,
    currentFacts: Record<string, any>,
    unsummarizedMessages: { role: string; content: string }[],
    goalUnionSchema: { type: string; properties: Record<string, any> },
  ): Promise<Record<string, any>> {
    if (unsummarizedMessages.length === 0 || !goalUnionSchema?.properties) {
      return {};
    }

    const propertyKeys = Object.keys(goalUnionSchema.properties);
    if (propertyKeys.length === 0) return {};

    const extractionSchema = {
      type: 'object',
      properties: goalUnionSchema.properties,
      additionalProperties: false,
    };

    const knownData = Object.fromEntries(
      propertyKeys
        .filter(
          (k) =>
            currentFacts[k] !== undefined &&
            currentFacts[k] !== null &&
            currentFacts[k] !== '',
        )
        .map((k) => [k, currentFacts[k]]),
    );

    const systemPrompt = `You are a conservative sales-data extraction engine.
Your sole purpose is to extract structured fields from the customer's messages and return ONLY a valid JSON object.

CRITICAL RULES:
- Extract ONLY information EXPLICITLY stated by the customer, or agreed with the customer on a call / recorded in a team note (see SOURCES). Do NOT guess, assume, or infer.
- If a field is not clearly mentioned, OMIT it entirely — do NOT return null or placeholder values.
- Do NOT fill fields based on assumptions or general knowledge.
- Override existing values ONLY when a newer line provides updated information.

${EXTRACTION_SOURCE_RULES}

DERIVED FIELD MAPPING (only when both parts are explicitly stated together):
- "City, Country" or "City/Country" → split into separate city and country fields when the schema has both
- Composite location strings → map to the matching schema fields only when every part is explicitly stated`;

    const prompt = `CURRENT KNOWN DATA:
${JSON.stringify(knownData, null, 2)}

CONVERSATION LINES (role: text):
${unsummarizedMessages.map((m) => `${m.role}: ${m.content}`).join('\n')}

Extract only explicitly stated values. Omit any field not clearly mentioned.`;

    try {
      const rawResult = await this.aiCore.generateStructured<
        Record<string, any>
      >(
        organizationId,
        'goal_union_extraction',
        prompt,
        extractionSchema,
        systemPrompt,
        'low',
      );

      const filtered: Record<string, any> = {};
      for (const [key, val] of Object.entries(rawResult || {})) {
        if (
          val !== null &&
          val !== undefined &&
          val !== '' &&
          val !== 'UNKNOWN' &&
          val !== 'unknown' &&
          val !== 'NOT_ASKED' &&
          val !== 'not_asked'
        ) {
          if (isFactHumanConfirmed(currentFacts, key)) {
            continue;
          }
          const isNameField =
            key === 'name' ||
            /(?:^|_)(contact_name|customer_name|customerName|fullName|full_name)$/i.test(
              key,
            );
          if (isNameField && typeof val === 'string') {
            const grounded = groundContactNameInCustomerMessages(
              val,
              currentFacts[key],
              unsummarizedMessages,
            );
            if (grounded === null) continue;
            filtered[key] = grounded;
            continue;
          }
          filtered[key] = val;
        }
      }
      return filtered;
    } catch (error: any) {
      this.logger.warn(
        `Goal union extraction failed: ${error.message}. Returning empty.`,
      );
      return {};
    }
  }

  private async executeExtraction(
    organizationId: string,
    prompt: string,
    schema: Record<string, any>,
    systemPrompt: string,
  ): Promise<ExtractedData> {
    const rawResult = await this.aiCore.generateStructured<any>(
      organizationId,
      'deterministic_extraction',
      prompt,
      schema,
      systemPrompt,
      'low', // Critical for cost: force Gemini Flash / GPT-4o-mini
    );

    // Validate using Zod to catch hallucinated anomalies
    return ZodExtractionSchema.parse(rawResult);
  }
}
