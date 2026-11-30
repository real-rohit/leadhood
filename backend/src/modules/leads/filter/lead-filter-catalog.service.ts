import { swrCache } from '../../../core/redis/swr-cache.util.js';
import { readLeadAggregation } from '../utils/lead-aggregation.util.js';
import { Injectable, Optional } from '@nestjs/common';
import { FIXED_INTENTS } from '../../ai/utils/message-analysis-schema.util.js';
import { LeadFieldsService } from '../lead-fields/lead-fields.service.js';
import { normalizedFilterFields } from '../../data-quality/value-lists/normalized-filter.util.js';
import type { LeadFieldDef } from '../utils/lead-fields.util.js';
import { RedisService } from '../../../core/redis/redis.service.js';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  leadStages,
  leads,
  leadStates,
} from '../../../core/database/schema/index.js';
import { customIntents } from '../../../core/database/schema/business_rules.js';
import { eq, and, sql } from 'drizzle-orm';
import {
  FilterFieldDefinition,
  LeadFilterCatalog,
} from './lead-filter.types.js';

const BASE_FIELDS: FilterFieldDefinition[] = [
  {
    key: 'id',
    source: 'leads',
    type: 'uuid',
    label: 'Lead ID',
    ops: ['eq', 'in'],
    description:
      'Exact lead UUID(s) — used by broadcast campaigns to freeze a picked list.',
  },
  {
    key: 'name',
    source: 'leads',
    type: 'string',
    label: 'Lead Name',
    ops: ['contains', 'eq'],
  },
  {
    key: 'email',
    source: 'leads',
    type: 'string',
    label: 'Email',
    ops: ['contains', 'eq'],
  },
  {
    key: 'phone',
    source: 'leads',
    type: 'string',
    label: 'Phone',
    ops: ['contains', 'eq'],
  },
  {
    key: 'phoneCountry',
    source: 'leads',
    type: 'string',
    label: 'Phone Country',
    ops: ['eq', 'is_null'],
    description:
      'Calling code inferred from the lead phone (91, 971, 1). Use is_null for leads with no phone.',
  },
  {
    key: 'company',
    source: 'leads',
    type: 'string',
    label: 'Company',
    ops: ['contains', 'eq'],
  },
  {
    key: 'value',
    source: 'leads',
    type: 'number',
    label: 'Deal Value',
    ops: ['eq', 'gt', 'gte', 'lt', 'lte'],
  },
  {
    key: 'priority',
    source: 'leads',
    type: 'enum',
    label: 'Priority',
    ops: ['eq', 'in'],
    enumValues: ['low', 'medium', 'high', 'urgent'],
  },
  {
    key: 'stageId',
    source: 'leads',
    type: 'uuid',
    label: 'Pipeline Stage ID',
    ops: ['eq', 'in'],
  },
  {
    key: 'segmentId',
    source: 'leads',
    type: 'uuid',
    label: 'Lead Type',
    ops: ['eq', 'in', 'is_null'],
    aliases: ['segment'],
    description:
      'Inbox / mobile Lead type — nurture segment (Home Buyer, Reseller / Dealer, Builder / Project, …).',
  },
  {
    key: 'stageName',
    source: 'stage',
    type: 'string',
    label: 'Pipeline Stage',
    ops: ['contains', 'eq'],
  },
  {
    key: 'assignedUserId',
    source: 'leads',
    type: 'uuid',
    label: 'Assigned Agent ID',
    ops: ['eq', 'is_null'],
  },
  {
    key: 'createdAt',
    source: 'leads',
    type: 'date',
    label: 'Created Date',
    ops: ['gte', 'lte', 'eq'],
  },
  {
    key: 'updatedAt',
    source: 'leads',
    type: 'date',
    label: 'Last Updated',
    ops: ['gte', 'lte', 'eq'],
  },
  {
    key: 'tag',
    source: 'leads',
    type: 'string',
    label: 'Tag',
    ops: ['contains', 'eq'],
    description: 'Matches against lead tags array',
  },
  {
    key: 'lastContactedAt',
    source: 'conversation',
    type: 'date',
    label: 'Last Contacted',
    ops: ['gte', 'lte', 'eq'],
    description:
      'Last message/chat activity time. Use for "contacted today", "messaged yesterday", "no contact in X days". NOT the same as pipeline stage "Contacted".',
  },
];

const CORE_EXTRACTED_FIELDS: FilterFieldDefinition[] = [
  {
    key: 'lead_type',
    source: 'extracted_data',
    type: 'string',
    label: 'Lead Type',
    ops: ['eq', 'in', 'contains', 'exists', 'is_null'],
    aliases: ['leadType'],
    description:
      'Deprecated JSON fact. Inbox / Leads “Lead Type” is nurture segment (segmentId). Prefer that.',
  },
  {
    key: 'budget',
    source: 'extracted_data',
    type: 'number',
    label: 'Budget',
    ops: ['eq', 'gt', 'gte', 'lt', 'lte', 'exists', 'is_null'],
    aliases: ['budget_amount', 'budgetRange'],
    description: 'Also checks ai_memory.budget and leads.value',
  },
  {
    key: 'location',
    source: 'extracted_data',
    type: 'string',
    label: 'Location',
    ops: ['contains', 'eq', 'exists', 'is_null'],
    aliases: ['projectLocation', 'city', 'project_location'],
  },
  {
    key: 'property_type',
    source: 'extracted_data',
    type: 'string',
    label: 'Project / Property Type',
    ops: ['contains', 'eq', 'exists', 'is_null'],
    aliases: ['project_type', 'projectType', 'application'],
    description:
      'Project or property context (new home construction, renovation, commercial). Not the same as stone product type (Marble/Granite).',
  },
  {
    key: 'productTypeInterest',
    source: 'extracted_data',
    type: 'string',
    label: 'Product Type',
    ops: ['contains', 'eq', 'exists', 'is_null'],
    aliases: ['productType', 'product_type', 'material'],
    description: 'Stone/product category interest (Marble, Granite, etc.)',
  },
  {
    key: 'timeline',
    source: 'extracted_data',
    type: 'string',
    label: 'Timeline / Material Needed By',
    ops: ['contains', 'eq', 'exists', 'is_null'],
    aliases: ['material_deadline', 'needed_by', 'delivery_timeline'],
    description:
      'When customer needs material or project completion (ASAP, next month, 2 weeks, etc.)',
  },
  {
    key: 'contact_name',
    source: 'extracted_data',
    type: 'string',
    label: 'Contact Name',
    ops: ['contains', 'eq'],
  },
  {
    key: 'intent',
    source: 'extracted_data',
    type: 'enum',
    label: 'Intent',
    ops: ['eq', 'in'],
    // The message intent written by message analysis (live turn, or the memory job for paused
    // chats) — the same list analyzeMessageContext offers, so a preset never names a dead value.
    enumValues: [...FIXED_INTENTS],
  },
];

const AI_MEMORY_FIELDS: FilterFieldDefinition[] = [
  {
    key: 'buying_signals',
    source: 'ai_memory',
    type: 'number',
    label: 'Buying Signals',
    ops: ['eq', 'gt', 'gte', 'lt', 'lte'],
    description: 'Score from 0 to 100',
  },
  {
    key: 'summary',
    source: 'ai_memory',
    type: 'string',
    label: 'AI Summary',
    ops: ['contains'],
  },
  {
    key: 'intent',
    source: 'ai_memory',
    type: 'enum',
    label: 'Intent (AI Memory)',
    ops: ['eq', 'in'],
  },
];

@Injectable()
export class LeadFilterCatalogService {
  private readonly pendingInventories = new Map<
    string,
    Promise<FilterFieldDefinition[]>
  >();

  constructor(
    private readonly dbService: DatabaseService,
    private readonly redis: RedisService,
    @Optional() private readonly leadFields?: LeadFieldsService,
  ) {}

  async buildCatalog(organizationId: string): Promise<LeadFilterCatalog> {
    const savedFields = await this.discoverSavedFields(organizationId);
    const coverage = new Map(
      savedFields.map((field) => [field.key, field.observedCount || 0]),
    );
    const stages = await this.dbService.db
      .select({ id: leadStages.id, name: leadStages.name })
      .from(leadStages)
      .where(eq(leadStages.organizationId, organizationId));

    const stageField = BASE_FIELDS.find((f) => f.key === 'stageName');
    if (stageField) {
      stageField.enumValues = stages.map((s) => s.name);
    }

    const stageIdField = BASE_FIELDS.find((f) => f.key === 'stageId');
    if (stageIdField) {
      stageIdField.enumValues = stages.map((s) => s.id);
    }

    const customIntentRows = await this.dbService.db
      .select({ intentName: customIntents.intentName })
      .from(customIntents)
      .where(
        and(
          eq(customIntents.organizationId, organizationId),
          eq(customIntents.isActive, true),
        ),
      );

    const intentField = CORE_EXTRACTED_FIELDS.find((f) => f.key === 'intent');
    const customNames = customIntentRows.map((r) => r.intentName);
    if (intentField) {
      intentField.enumValues = [
        ...new Set([...(intentField.enumValues || []), ...customNames]),
      ];
    }

    // The org's Lead Fields are the filterable facts: one filter per field, matching every store and
    // every old name of it. JSON keys that are a name of a Lead Field fold into that field.
    const index = this.leadFields ? await this.leadFields.index(organizationId) : undefined;
    const leadFieldDefs = index
      ? index.fields.filter((f) => f.storage === 'facts').map((f) => leadFieldFilter(f))
      : [];
    const belongsToLeadField = (f: FilterFieldDefinition) =>
      !!index &&
      (f.source === 'extracted_data' || f.source === 'ai_memory') &&
      f.key !== 'intent' &&
      [f.key, ...(f.aliases || [])].some((k) => index.field(k)?.storage === 'facts');
    for (const def of leadFieldDefs) {
      const observed = [def.key, ...(def.aliases || [])].reduce(
        (sum, k) => sum + (coverage.get(k) || 0),
        0,
      );
      coverage.set(def.key, observed);
    }

    const seenKeys = new Set<string>();
    const fields: FilterFieldDefinition[] = [];

    const normalizedDefs = await normalizedFilterFields(this.dbService.db, organizationId);
    for (const field of [
      ...BASE_FIELDS,
      ...leadFieldDefs,
      ...normalizedDefs,
      ...CORE_EXTRACTED_FIELDS,
      ...AI_MEMORY_FIELDS,
      ...savedFields,
    ]) {
      if (seenKeys.has(field.key) || belongsToLeadField(field)) continue;
      seenKeys.add(field.key);
      fields.push({ ...field, observedCount: coverage.get(field.key) || 0 });
    }

    return {
      fields,
      generatedAt: new Date().toISOString(),
    };
  }

  /** Discover surviving legacy values even if their old schema was removed.
   * Cache only key/type/coverage metadata; no customer values leave the database.
   */
  private async discoverSavedFields(
    organizationId: string,
  ): Promise<FilterFieldDefinition[]> {
    const pending = this.pendingInventories.get(organizationId);
    if (pending) return pending;
    const task = this.loadSavedFields(organizationId);
    this.pendingInventories.set(organizationId, task);
    try {
      return await task;
    } finally {
      this.pendingInventories.delete(organizationId);
    }
  }

  private loadSavedFields(
    organizationId: string,
  ): Promise<FilterFieldDefinition[]> {
    // Unnests every lead's JSON (~5s at 75k leads); keys change slowly, so serve the last
    // inventory and refresh it in the background.
    return swrCache(
      this.redis,
      `lead_filter_saved_fields:v3:${organizationId}`,
      { freshSeconds: 30 * 60, maxAgeSeconds: 24 * 60 * 60 },
      () => this.computeSavedFields(organizationId),
    );
  }

  private async computeSavedFields(
    organizationId: string,
  ): Promise<FilterFieldDefinition[]> {
    const result = await readLeadAggregation(this.dbService.db, async (db) =>
      db.execute(sql`
      SELECT entry.key,
             CASE WHEN bool_and(jsonb_typeof(entry.value) = 'boolean') THEN 'boolean'
                  WHEN bool_and(jsonb_typeof(entry.value) = 'number') THEN 'number'
                  ELSE 'string' END AS type,
             count(*)::int AS count
      FROM ${leads}
      LEFT JOIN ${leadStates} ON ${leadStates.leadId} = ${leads.id}
      CROSS JOIN LATERAL jsonb_each(
        (CASE WHEN jsonb_typeof(${leads.aiMemory}) = 'object' THEN ${leads.aiMemory} ELSE '{}'::jsonb END)
        || (CASE WHEN jsonb_typeof(${leadStates.extractedData}) = 'object' THEN ${leadStates.extractedData} ELSE '{}'::jsonb END)
        || (CASE WHEN jsonb_typeof(${leadStates.facts}) = 'object' THEN ${leadStates.facts} ELSE '{}'::jsonb END)
      ) AS entry(key, value)
      WHERE ${leads.organizationId} = ${organizationId}
        AND ${leads.deletedAt} IS NULL
        AND jsonb_typeof(entry.value) IN ('string', 'number', 'boolean')
        AND NULLIF(trim(entry.value #>> '{}'), '') IS NOT NULL
        AND left(entry.key, 2) <> '__'
        AND entry.key NOT ILIKE '%confidence%'
        AND entry.key <> 'last_updated'
      GROUP BY entry.key
      ORDER BY count(*) DESC, entry.key
      LIMIT 256
    `),
    );
    const rows = (
      Array.isArray(result) ? result : (result as any)?.rows || []
    ) as Array<{
      key: string;
      type: 'string' | 'number' | 'boolean';
      count: number;
    }>;
    const fields: FilterFieldDefinition[] = rows.map((row) => ({
      key: row.key,
      source: 'extracted_data', // Same fallback to ai_memory as historical widgets.
      type: row.type,
      label: row.key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' '),
      ops:
        row.type === 'number'
          ? ['eq', 'gt', 'gte', 'lt', 'lte', 'exists', 'is_null']
          : ['eq', 'in', 'contains', 'exists', 'is_null'],
      observedCount: Number(row.count),
    }));
    return fields;
  }

  findField(
    catalog: LeadFilterCatalog,
    key: string,
  ): FilterFieldDefinition | undefined {
    return catalog.fields.find((f) => f.key === key);
  }
}

/** A Lead Field as a filter (source lead_field: facts > extracted_data > customer_data > ai_memory). */
export function leadFieldFilter(f: LeadFieldDef): FilterFieldDefinition {
  const type: FilterFieldDefinition['type'] =
    f.type === 'number' || f.type === 'boolean' || f.type === 'date' || f.type === 'enum' ? f.type : 'string';
  const ops: FilterFieldDefinition['ops'] =
    type === 'number'
      ? ['eq', 'gt', 'gte', 'lt', 'lte', 'exists', 'is_null']
      : type === 'boolean'
        ? ['eq', 'exists', 'is_null']
        : ['eq', 'in', 'contains', 'exists', 'is_null'];
  return {
    key: f.key,
    source: 'lead_field',
    type,
    label: f.label,
    ops,
    aliases: [...f.aliases],
    ...(f.options?.length ? { enumValues: [...f.options] } : {}),
    ...(f.description ? { description: f.description } : {}),
    ...(f.role ? { role: f.role } : {}),
  };
}

