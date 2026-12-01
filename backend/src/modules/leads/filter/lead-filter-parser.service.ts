import { Injectable, Logger } from '@nestjs/common';
import { AiCoreService } from '../../ai/services/ai-core.service.js';
import { DatabaseService } from '../../../core/database/database.service.js';
import { DEFAULT_ORG_TIMEZONE, loadOrgTimezone } from '../../../shared/utils/org-timezone.util.js';
import { LeadFilterCatalogService } from './lead-filter-catalog.service.js';
import { LeadInsightCanonicalizerService } from './lead-insight-canonicalizer.service.js';
import {
  CanonicalFilterSpec,
  FilterOperator,
  LeadFilterCatalog,
  LeadFilterCondition,
  ParsedLeadFilterResult,
} from './lead-filter.types.js';
import {
  getFilterDateContext,
  resolveFilterDateValue,
} from './lead-filter-date.util.js';

const FILTER_OUTPUT_SCHEMA = {
  type: 'object',
  properties: {
    filters: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          field: { type: 'string' },
          source: {
            type: 'string',
            enum: [
              'leads',
              'lead_field',
              'extracted_data',
              'ai_memory',
              'stage',
              'conversation',
            ],
          },
          op: {
            type: 'string',
            enum: [
              'eq',
              'neq',
              'contains',
              'in',
              'gt',
              'gte',
              'lt',
              'lte',
              'exists',
              'is_null',
            ],
          },
          value: {
            description:
              'Filter value. Use string for text, number for numeric, array for "in" operator. Omit for exists/is_null.',
          },
        },
        required: ['field', 'source', 'op'],
      },
    },
    logic: { type: 'string', enum: ['AND', 'OR'] },
    explanation: {
      type: 'string',
      description:
        'Short human-readable summary of the filter in plain English',
    },
    unmappedTerms: {
      type: 'array',
      items: { type: 'string' },
      description:
        'Parts of the user query that could not be mapped to a field',
    },
  },
  required: ['filters', 'logic', 'explanation'],
};

@Injectable()
export class LeadFilterParserService {
  private readonly logger = new Logger(LeadFilterParserService.name);

  constructor(
    private readonly aiCore: AiCoreService,
    private readonly databaseService: DatabaseService,
    private readonly catalogService: LeadFilterCatalogService,
    private readonly canonicalizerService: LeadInsightCanonicalizerService,
  ) {}

  async parseNaturalLanguageQuery(
    organizationId: string,
    query: string,
  ): Promise<ParsedLeadFilterResult> {
    const catalog = await this.canonicalizerService.enrichCatalogWithClusters(
      organizationId,
      await this.catalogService.buildCatalog(organizationId),
    );
    const compactCatalog = catalog.fields.map((f) => ({
      key: f.key,
      source: f.source,
      type: f.type,
      label: f.label,
      ops: f.ops,
      enumValues: f.enumValues?.slice(0, 20),
      aliases: f.aliases,
      description: f.description,
    }));

    const timeZone = await loadOrgTimezone(this.databaseService.db, organizationId);
    const dateCtx = getFilterDateContext(timeZone);

    const systemPrompt = `You are a lead filter parser. Convert natural language filter requests into structured JSON filters.

CURRENT DATE CONTEXT:
- TODAY = ${dateCtx.todayIso} (use this ISO value for "today"/"aaj" date filters)
- YESTERDAY = ${dateCtx.yesterdayIso}
- Today label: ${dateCtx.todayLabel}

RULES:
- Use ONLY fields from the provided catalog. Never invent field names.
- Customer facts (city, material, quantity, budget, timeline, …) are the org's Lead Fields: catalog fields with source "lead_field". Use them with source "lead_field"; each field's label, description and aliases say what it holds (e.g. "Jaipur" → the city field, op "contains"; "granite" → the material field, op "contains"; "2 months" → the timeline field, op "contains").
- For custom intents (visits, bookings, etc.) use intent eq/in — only values listed in catalog enumValues.
- For urgency use fields from catalog (e.g. buying_signals, or goal-specific urgency fields) — never invent field names.
- For "has budget" or "budget wale" use the budget Lead Field with op "exists".
- For numeric comparisons use gt/gte/lt/lte (e.g. "above 1 lakh" → the budget Lead Field gte 100000). Convert "1L"/"1 lakh" to 100000, "80k" to 80000.
- For pipeline stage names use field "stageName" with source "stage" ONLY when user explicitly mentions stage/pipeline (e.g. "in qualified stage").
- CRITICAL: "contacted today" / "messaged today" / "baat hui aaj" → field "lastContactedAt" source "conversation" op "gte" value "${dateCtx.todayIso}". Do NOT use stageName=Contacted or createdAt for this.
- "contacted yesterday" → lastContactedAt gte YESTERDAY ISO.
- For lead creation date use "createdAt". For record updates use "updatedAt".
- For unassigned leads use assignedUserId with op "is_null" (no value).
- For missing facts ("no location", "not filled") use op "is_null" on that Lead Field.
- For lead type / buyer type (Home Buyer, Reseller, Builder, Exporter) use field "segmentId" source "leads" op "eq" with the nurture segment UUID from catalog enumValues when present; otherwise do not invent a lead_type extracted_data filter.
- For country / calling-code filters ("India numbers", "+971", "UAE phones") use field "phoneCountry" source "leads" op "eq" with the numeric code (91, 971, 1). Missing phones → phoneCountry is_null.
- For date ranges use ISO date strings from context above, not words like "TODAY".
- Default logic is AND unless user explicitly asks for OR (e.g. "Jaipur OR Delhi").
- Put unmappable parts in unmappedTerms.
- Return empty filters array if query is too vague — explain in explanation.
- Do NOT wrap output in markdown.`;

    const prompt = `AVAILABLE FILTER FIELDS:
${JSON.stringify(compactCatalog, null, 2)}

USER FILTER REQUEST:
"${query}"

Return the canonical filter JSON.`;

    try {
      const raw = await this.aiCore.generateStructured<CanonicalFilterSpec>(
        organizationId,
        'lead_filter_parse',
        prompt,
        FILTER_OUTPUT_SCHEMA,
        systemPrompt,
        'low',
      );

      return this.validateAndNormalize(raw, catalog, timeZone);
    } catch (error: any) {
      this.logger.error(`Lead filter parse failed: ${error.message}`);
      return {
        filterSpec: {
          filters: [],
          logic: 'AND',
          explanation:
            'Could not parse filter request. Try being more specific.',
          unmappedTerms: [query],
        },
        valid: false,
        validationErrors: [error.message],
      };
    }
  }

  validateAndNormalize(
    raw: CanonicalFilterSpec,
    catalog: LeadFilterCatalog,
    timeZone: string = DEFAULT_ORG_TIMEZONE,
  ): ParsedLeadFilterResult {
    const validationErrors: string[] = [];
    const normalizedFilters: LeadFilterCondition[] = [];

    for (const condition of raw.filters || []) {
      const fieldDef = this.catalogService.findField(catalog, condition.field);
      if (!fieldDef) {
        validationErrors.push(`Unknown field: ${condition.field}`);
        continue;
      }

      const source = fieldDef.source;
      const op = condition.op;

      if (!fieldDef.ops.includes(op)) {
        validationErrors.push(
          `Invalid operator "${op}" for field "${condition.field}"`,
        );
        continue;
      }

      if (
        (op === 'exists' || op === 'is_null') &&
        condition.value !== undefined
      ) {
        normalizedFilters.push({ field: fieldDef.key, source, op });
        continue;
      }

      if (
        op !== 'exists' &&
        op !== 'is_null' &&
        condition.value === undefined
      ) {
        validationErrors.push(`Missing value for field "${condition.field}"`);
        continue;
      }

      let value = condition.value;
      if (fieldDef.type === 'number' && value !== undefined) {
        value = this.parseIndianNumber(value);
        if (Number.isNaN(Number(value))) {
          validationErrors.push(
            `Invalid number for field "${condition.field}"`,
          );
          continue;
        }
      }

      if (fieldDef.type === 'date' && value !== undefined) {
        value = resolveFilterDateValue(value, timeZone);
        const dateVal = new Date(String(value));
        if (Number.isNaN(dateVal.getTime())) {
          validationErrors.push(`Invalid date for field "${condition.field}"`);
          continue;
        }
      }

      normalizedFilters.push({
        field: fieldDef.key,
        source,
        op,
        value,
      });
    }

    const filterSpec: CanonicalFilterSpec = {
      filters: normalizedFilters,
      logic: raw.logic === 'OR' ? 'OR' : 'AND',
      explanation: raw.explanation || 'Custom filter',
      unmappedTerms: raw.unmappedTerms || [],
    };

    return {
      filterSpec,
      valid: normalizedFilters.length > 0,
      validationErrors: validationErrors.length ? validationErrors : undefined,
    };
  }

  private parseIndianNumber(
    value: string | number | boolean | string[],
  ): number {
    if (typeof value === 'number') return value;
    if (Array.isArray(value)) return Number.NaN;
    const str = String(value)
      .trim()
      .toLowerCase()
      .replace(/[,₹\s]/g, '');
    if (/^\d+(\.\d+)?$/.test(str)) return parseFloat(str);
    const lakhMatch = str.match(/^(\d+(?:\.\d+)?)\s*l(akh)?$/);
    if (lakhMatch) return parseFloat(lakhMatch[1]) * 100000;
    const kMatch = str.match(/^(\d+(?:\.\d+)?)\s*k$/);
    if (kMatch) return parseFloat(kMatch[1]) * 1000;
    const crMatch = str.match(/^(\d+(?:\.\d+)?)\s*cr(?:ore)?$/);
    if (crMatch) return parseFloat(crMatch[1]) * 10000000;
    return Number(str);
  }
}
