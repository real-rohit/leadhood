import { SQL, sql, or, and, eq, ilike, isNull, inArray } from 'drizzle-orm';
import {
  leads,
  leadStages,
  leadStates,
  conversations,
} from '../../../core/database/schema/index.js';
import {
  DEFAULT_ORG_TIMEZONE,
  zonedDayBounds,
} from '../../../shared/utils/org-timezone.util.js';
import {
  MISSING_FILTER_VALUE,
  phoneCallingCodeSql,
} from '../utils/phone-country.util.js';
import {
  CanonicalFilterSpec,
  FilterFieldDefinition,
  LeadFilterCatalog,
  LeadFilterCondition,
} from './lead-filter.types.js';
import { leadFieldValueParts } from './lead-field-value.sql.js';
import { normalizedValueSql } from '../../data-quality/value-lists/normalized-filter.util.js';

const NUMERIC_OPS = new Set(['gt', 'gte', 'lt', 'lte', 'eq']);

// postgres-js can't bind a raw Date inside sql`` (throws "argument must be of type string"), so pass ISO text.
const ts = (d: Date) => sql`${d.toISOString()}::timestamptz`;

export class LeadFilterSqlBuilder {
  /** `timeZone`: the org's — a date `eq` filter means that calendar day there. */
  static buildConditions(
    filterSpec: CanonicalFilterSpec,
    catalog: LeadFilterCatalog,
    timeZone: string = DEFAULT_ORG_TIMEZONE,
  ): SQL | undefined {
    if (!filterSpec.filters?.length) return undefined;

    if (filterSpec.logic === 'OR') {
      const parts = filterSpec.filters
        .map((condition) => this.buildCondition(condition, catalog, timeZone))
        .filter(Boolean) as SQL[];
      if (parts.length === 0) return undefined;
      if (parts.length === 1) return parts[0];
      return or(...parts)!;
    }

    // AND across fields, OR within the same field (multi-select Lead Intelligence).
    const byField = new Map<string, LeadFilterCondition[]>();
    for (const condition of filterSpec.filters) {
      const key = condition.field || '_';
      const list = byField.get(key) || [];
      list.push(condition);
      byField.set(key, list);
    }
    const fieldParts: SQL[] = [];
    for (const group of byField.values()) {
      const parts = group
        .map((condition) => this.buildCondition(condition, catalog, timeZone))
        .filter(Boolean) as SQL[];
      if (parts.length === 0) continue;
      fieldParts.push(parts.length === 1 ? parts[0] : or(...parts)!);
    }
    if (fieldParts.length === 0) return undefined;
    if (fieldParts.length === 1) return fieldParts[0];
    return and(...fieldParts)!;
  }

  private static buildCondition(
    condition: LeadFilterCondition,
    catalog: LeadFilterCatalog,
    timeZone: string,
  ): SQL | undefined {
    const fieldDef = this.resolveFieldDef(condition, catalog);
    if (!fieldDef) return undefined;

    switch (fieldDef.source) {
      case 'leads':
        return this.buildLeadsCondition(condition, fieldDef, timeZone);
      case 'stage':
        return this.buildStageCondition(condition);
      case 'conversation':
        return this.buildConversationCondition(condition, fieldDef, timeZone);
      case 'lead_field':
        return this.buildLeadFieldCondition(condition, fieldDef);
      case 'normalized': {
        const value = normalizedValueSql(fieldDef.key);
        if (condition.op === 'exists') return sql`${value} IS NOT NULL`;
        if (condition.op === 'is_null') return sql`${value} IS NULL`;
        return this.buildCoalescedTextCondition(value, condition);
      }
      case 'extracted_data':
        return this.buildJsonbCondition(
          condition,
          fieldDef,
          leadStates.extractedData,
          true,
        );
      case 'ai_memory':
        return this.buildJsonbCondition(
          condition,
          fieldDef,
          leads.aiMemory,
          false,
        );
      default:
        return undefined;
    }
  }

  /**
   * Resolve catalog field and aliases for the filter condition.
   *
   * When Lead Intelligence sends `aliases`, use ONLY those keys (same COALESCE
   * as the widget count). Merging catalog/cluster aliases here made the list
   * match ~5+ extra leads whose value lived on a key the widget never scanned.
   */
  private static resolveFieldDef(
    condition: LeadFilterCondition,
    catalog: LeadFilterCatalog,
  ): FilterFieldDefinition | undefined {
    let fieldDef =
      catalog.fields.find((f) => f.key === condition.field) ||
      catalog.fields.find((f) => f.aliases?.includes(condition.field));

    // A saved / sent filter on an old JSON key ("location" in extracted_data) that is a name of an
    // org Lead Field runs as that field: same leads plus what the AI saved under other names.
    if (fieldDef?.source === 'lead_field') {
      return {
        ...fieldDef,
        aliases: [
          ...new Set(
            [fieldDef.key, ...(fieldDef.aliases || []), ...(condition.aliases || [])].filter(
              (k) => k !== fieldDef!.key,
            ),
          ),
        ],
      };
    }

    if (!fieldDef && condition.source === 'extracted_data') {
      fieldDef = {
        key: condition.field,
        source: 'extracted_data',
        type: 'string',
        label: condition.field,
        ops: ['eq', 'contains', 'exists', 'is_null'],
        aliases: [],
      };
    } else if (!fieldDef && condition.source === 'ai_memory') {
      fieldDef = {
        key: condition.field,
        source: 'ai_memory',
        type: 'string',
        label: condition.field,
        ops: ['eq', 'contains', 'exists', 'is_null'],
        aliases: [],
      };
    }

    if (!fieldDef) return undefined;

    // Insight click: exact key set used for the bucket count.
    if (condition.aliases !== undefined) {
      return {
        ...fieldDef,
        key: condition.field,
        source: condition.source || fieldDef.source,
        aliases: [
          ...new Set(
            condition.aliases.filter((k) => k !== condition.field),
          ),
        ],
      };
    }

    const mergedAliases = [
      ...new Set([
        ...(fieldDef.aliases || []),
        // If matched via alias, keep the catalog canonical key searchable too
        ...(fieldDef.key !== condition.field ? [fieldDef.key] : []),
      ]),
    ].filter((k) => k !== condition.field);

    return {
      ...fieldDef,
      key: condition.field,
      source: condition.source || fieldDef.source,
      aliases: mergedAliases,
    };
  }

  private static buildLeadsCondition(
    condition: LeadFilterCondition,
    fieldDef: FilterFieldDefinition,
    timeZone: string,
  ): SQL | undefined {
    const { field, op, value } = condition;

    if (field === 'phoneCountry') {
      const codeExpr = phoneCallingCodeSql(leads.phone);
      if (op === 'is_null' || String(value ?? '') === MISSING_FILTER_VALUE) {
        return sql`${codeExpr} IS NULL`;
      }
      if (op === 'eq' || op === 'contains') {
        return sql`${codeExpr} = ${String(value)}`;
      }
      if (op === 'in' && Array.isArray(value)) {
        const codes = value.map((v) => String(v));
        const hasMissing = codes.includes(MISSING_FILTER_VALUE);
        const rest = codes.filter((c) => c !== MISSING_FILTER_VALUE);
        const parts: SQL[] = [];
        if (hasMissing) parts.push(sql`${codeExpr} IS NULL`);
        if (rest.length === 1) parts.push(sql`${codeExpr} = ${rest[0]}`);
        else if (rest.length > 1) {
          parts.push(
            sql`${codeExpr} IN (${sql.join(
              rest.map((c) => sql`${c}`),
              sql`, `,
            )})`,
          );
        }
        if (parts.length === 0) return undefined;
        return parts.length === 1 ? parts[0] : or(...parts)!;
      }
      return undefined;
    }

    if (field === 'tag') {
      if (op === 'is_null') {
        return sql`(
          jsonb_array_length(COALESCE(${leads.tags}, '[]'::jsonb)) = 0
          AND NOT EXISTS (
            SELECT 1 FROM conversations c
            WHERE c.id = ${leads.conversationId}
              AND c.deleted_at IS NULL
              AND jsonb_array_length(COALESCE(c.labels, '[]'::jsonb)) > 0
          )
        )`;
      }
      const tagValue = String(value ?? '');
      if (op === 'contains' || op === 'eq') {
        return sql`(
          EXISTS (
            SELECT 1 FROM jsonb_array_elements_text(${leads.tags}) AS t
            WHERE lower(t) LIKE lower(${`%${tagValue}%`})
          )
          OR EXISTS (
            SELECT 1 FROM conversations c
            WHERE c.id = ${leads.conversationId}
              AND c.deleted_at IS NULL
              AND EXISTS (
                SELECT 1 FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(c.labels) = 'array' THEN c.labels ELSE '[]'::jsonb END) AS lb
                WHERE lower(lb) LIKE lower(${`%${tagValue}%`})
              )
          )
        )`;
      }
      return undefined;
    }

    const column = (leads as Record<string, any>)[field];
    if (!column) return undefined;

    if (op === 'is_null') return isNull(column);

    if (fieldDef.type === 'number' && NUMERIC_OPS.has(op)) {
      const num = Number(value);
      if (Number.isNaN(num)) return undefined;
      const castCol = sql`CAST(${column} AS NUMERIC)`;
      if (op === 'eq') return sql`${castCol} = ${num}`;
      if (op === 'gt') return sql`${castCol} > ${num}`;
      if (op === 'gte') return sql`${castCol} >= ${num}`;
      if (op === 'lt') return sql`${castCol} < ${num}`;
      if (op === 'lte') return sql`${castCol} <= ${num}`;
    }

    if (fieldDef.type === 'date') {
      const dateVal = new Date(String(value));
      if (Number.isNaN(dateVal.getTime())) return undefined;
      if (op === 'eq') {
        const { start, end } = zonedDayBounds(dateVal, timeZone);
        return and(sql`${column} >= ${ts(start)}`, sql`${column} < ${ts(end)}`)!;
      }
      if (op === 'gte') return sql`${column} >= ${ts(dateVal)}`;
      if (op === 'lte') return sql`${column} <= ${ts(dateVal)}`;
    }

    if (op === 'eq') return eq(column, value as any);
    if (op === 'neq') return sql`${column} != ${value}`;
    if (op === 'in' && Array.isArray(value)) {
      return inArray(column, value as any[]);
    }
    if (op === 'contains') {
      return ilike(column, `%${String(value)}%`);
    }

    return undefined;
  }

  private static buildStageCondition(
    condition: LeadFilterCondition,
  ): SQL | undefined {
    const { op, value } = condition;
    if (op === 'is_null') return isNull(leads.stageId);
    // Subquery, not leadStages.name: most callers (counts, routing, insights) don't join lead_stages.
    const byName = (pattern: string) =>
      sql`${leads.stageId} IN (SELECT ${leadStages.id} FROM ${leadStages} WHERE ${ilike(leadStages.name, pattern)})`;
    if (op === 'eq') return byName(String(value));
    if (op === 'contains') return byName(`%${String(value)}%`);
    return undefined;
  }

  private static buildConversationCondition(
    condition: LeadFilterCondition,
    fieldDef: FilterFieldDefinition,
    timeZone: string,
  ): SQL | undefined {
    if (condition.field !== 'lastContactedAt') return undefined;
    const column = conversations.lastMessageAt;
    const { op, value } = condition;

    if (op === 'is_null') return isNull(column);

    const dateVal = new Date(String(value));
    if (Number.isNaN(dateVal.getTime())) return undefined;

    if (op === 'eq') {
      const { start, end } = zonedDayBounds(dateVal, timeZone);
      return and(sql`${column} >= ${ts(start)}`, sql`${column} < ${ts(end)}`)!;
    }
    if (op === 'gte') return sql`${column} >= ${ts(dateVal)}`;
    if (op === 'lte') return sql`${column} <= ${ts(dateVal)}`;

    return undefined;
  }

  private static buildJsonbCondition(
    condition: LeadFilterCondition,
    fieldDef: FilterFieldDefinition,
    jsonbColumn: any,
    includeCrossSource: boolean,
  ): SQL | undefined {
    const keys = [fieldDef.key, ...(fieldDef.aliases || [])];

    if (condition.op === 'exists' || condition.op === 'is_null') {
      const scalarParts = keys.map((key) =>
        this.buildScalarJsonText(jsonbColumn, key),
      );

      if (includeCrossSource && fieldDef.source === 'extracted_data') {
        scalarParts.push(...keys.map((key) => this.buildScalarJsonText(leads.aiMemory, key)));
        if (fieldDef.key === 'lead_type' || fieldDef.key === 'leadType') {
          scalarParts.push(
            this.buildScalarJsonText(leads.customerData, 'leadType'),
          );
        }
      }

      if (includeCrossSource && fieldDef.key === 'budget') {
        if (condition.op === 'exists') {
          return or(
            sql`COALESCE(${sql.join(scalarParts, sql`, `)}) IS NOT NULL`,
            sql`CAST(${leads.value} AS NUMERIC) > 0`,
          )!;
        }
        return sql`COALESCE(${sql.join(scalarParts, sql`, `)}) IS NULL AND COALESCE(CAST(${leads.value} AS NUMERIC), 0) <= 0`;
      }

      const coalesced =
        scalarParts.length === 1
          ? scalarParts[0]
          : sql`COALESCE(${sql.join(scalarParts, sql`, `)})`;

      return condition.op === 'is_null'
        ? sql`${coalesced} IS NULL`
        : sql`${coalesced} IS NOT NULL`;
    }

    // String equality / contains: use COALESCE across aliases (same as Lead
    // Intelligence) so widget counts match filtered lead lists.
    if (
      (fieldDef.type === 'string' || fieldDef.type === 'enum' || fieldDef.type === 'boolean') &&
      (condition.op === 'eq' ||
        condition.op === 'neq' ||
        condition.op === 'contains' ||
        condition.op === 'in')
    ) {
      const scalarParts = keys.map((key) =>
        this.buildScalarJsonText(jsonbColumn, key),
      );

      if (includeCrossSource && fieldDef.source === 'extracted_data') {
        scalarParts.push(...keys.map((key) => this.buildScalarJsonText(leads.aiMemory, key)));
        if (fieldDef.key === 'lead_type' || fieldDef.key === 'leadType') {
          scalarParts.push(
            this.buildScalarJsonText(leads.customerData, 'leadType'),
          );
        }
      }

      const coalesced =
        scalarParts.length === 1
          ? scalarParts[0]
          : sql`COALESCE(${sql.join(scalarParts, sql`, `)})`;

      return this.buildCoalescedTextCondition(coalesced, condition);
    }

    const keyConditions = keys
      .map((key) =>
        this.buildJsonbKeyCondition(jsonbColumn, key, condition, fieldDef.type),
      )
      .filter(Boolean) as SQL[];

    let combined =
      keyConditions.length === 1 ? keyConditions[0] : or(...keyConditions)!;

    if (
      includeCrossSource &&
      fieldDef.key === 'budget' &&
      NUMERIC_OPS.has(condition.op)
    ) {
      const num = Number(condition.value);
      if (!Number.isNaN(num)) {
        const budgetParts = [
          combined,
          this.buildJsonbKeyCondition(
            leads.aiMemory,
            'budget',
            condition,
            'number',
          ),
          this.buildLeadsCondition(
            { ...condition, field: 'value', source: 'leads' },
            {
              key: 'value',
              source: 'leads',
              type: 'number',
              label: 'Deal Value',
              ops: ['eq', 'gt', 'gte', 'lt', 'lte'],
            },
            DEFAULT_ORG_TIMEZONE, // numeric field — timezone unused
          ),
        ].filter(Boolean) as SQL[];
        combined = or(...budgetParts)!;
      }
    }

    return combined;
  }

  /**
   * An org Lead Field: one value per lead (leadFieldValueParts — same COALESCE as the Lead
   * Intelligence widget), compared like text, or as a number for number fields. A budget-role field
   * also counts the deal value, as the old budget filter did.
   */
  private static buildLeadFieldCondition(
    condition: LeadFilterCondition,
    fieldDef: FilterFieldDefinition,
  ): SQL | undefined {
    const parts = leadFieldValueParts([fieldDef.key, ...(fieldDef.aliases || [])]);
    const value = parts.length === 1 ? parts[0] : sql`COALESCE(${sql.join(parts, sql`, `)})`;
    const isBudget = fieldDef.role === 'budget';
    const { op } = condition;

    if (op === 'exists' || op === 'is_null') {
      if (isBudget)
        return op === 'exists'
          ? or(sql`${value} IS NOT NULL`, sql`CAST(${leads.value} AS NUMERIC) > 0`)!
          : sql`${value} IS NULL AND COALESCE(CAST(${leads.value} AS NUMERIC), 0) <= 0`;
      return op === 'is_null' ? sql`${value} IS NULL` : sql`${value} IS NOT NULL`;
    }

    if ((fieldDef.type === 'number' || isBudget) && NUMERIC_OPS.has(op)) {
      const num = Number(condition.value);
      if (Number.isNaN(num)) return undefined;
      const n = sql`CAST(NULLIF(regexp_replace(${value}, '[^0-9.]', '', 'g'), '') AS NUMERIC)`;
      const cmp = (x: SQL) =>
        op === 'eq'
          ? sql`${x} = ${num}`
          : op === 'gt'
            ? sql`${x} > ${num}`
            : op === 'gte'
              ? sql`${x} >= ${num}`
              : op === 'lt'
                ? sql`${x} < ${num}`
                : sql`${x} <= ${num}`;
      return isBudget ? or(cmp(n), cmp(sql`CAST(${leads.value} AS NUMERIC)`))! : cmp(n);
    }

    return this.buildCoalescedTextCondition(value, condition);
  }

  private static buildScalarJsonText(jsonbColumn: unknown, key: string): SQL {
    return sql`
      CASE
        WHEN jsonb_typeof(${jsonbColumn}->${key}) IN ('string', 'number', 'boolean')
          THEN NULLIF(TRIM(${jsonbColumn}->>${key}), '')
        ELSE NULL
      END
    `;
  }

  private static buildCoalescedTextCondition(
    coalesced: SQL,
    condition: LeadFilterCondition,
  ): SQL | undefined {
    const { op, value } = condition;
    if (op === 'eq') return sql`lower(${coalesced}) = lower(${String(value)})`;
    if (op === 'neq')
      return sql`lower(${coalesced}) != lower(${String(value)})`;
    if (op === 'contains')
      return sql`lower(${coalesced}) LIKE lower(${`%${String(value)}%`})`;
    if (op === 'in' && Array.isArray(value)) {
      const lowered = value.map((v) => String(v).toLowerCase());
      return sql`lower(${coalesced}) IN (${sql.join(
        lowered.map((v) => sql`${v}`),
        sql`, `,
      )})`;
    }
    return undefined;
  }

  private static buildJsonbKeyCondition(
    jsonbColumn: any,
    key: string,
    condition: LeadFilterCondition,
    fieldType: FilterFieldDefinition['type'],
  ): SQL | undefined {
    const { op, value } = condition;
    const path = this.buildScalarJsonText(jsonbColumn, key);

    if (op === 'is_null') {
      return sql`NOT jsonb_exists(${jsonbColumn}, ${key}) OR ${path} IS NULL`;
    }

    if (fieldType === 'number' && NUMERIC_OPS.has(op)) {
      const num = Number(value);
      if (Number.isNaN(num)) return undefined;
      const castPath = sql`CAST(NULLIF(regexp_replace(${path}, '[^0-9.]', '', 'g'), '') AS NUMERIC)`;
      if (op === 'eq') return sql`${castPath} = ${num}`;
      if (op === 'gt') return sql`${castPath} > ${num}`;
      if (op === 'gte') return sql`${castPath} >= ${num}`;
      if (op === 'lt') return sql`${castPath} < ${num}`;
      if (op === 'lte') return sql`${castPath} <= ${num}`;
    }

    if (fieldType === 'boolean' && op === 'eq') {
      return sql`lower(${path}) = ${String(value).toLowerCase()}`;
    }

    if (op === 'eq') return sql`lower(${path}) = lower(${String(value)})`;
    if (op === 'neq') return sql`lower(${path}) != lower(${String(value)})`;
    if (op === 'contains')
      return sql`lower(${path}) LIKE lower(${`%${String(value)}%`})`;
    if (op === 'in' && Array.isArray(value)) {
      const lowered = value.map((v) => String(v).toLowerCase());
      return sql`lower(${path}) IN (${sql.join(
        lowered.map((v) => sql`${v}`),
        sql`, `,
      )})`;
    }

    return undefined;
  }
}
