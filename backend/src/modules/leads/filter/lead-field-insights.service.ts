import { readLeadAggregation, mapLeadAggregations, type LeadAggregationDb } from '../utils/lead-aggregation.util.js';
import { createHash } from 'crypto';
import { Injectable, Logger, Inject, forwardRef } from '@nestjs/common';
import { SQL, sql, and, eq, isNull, desc } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { RedisService } from '../../../core/redis/redis.service.js';
import { swrCache } from '../../../core/redis/swr-cache.util.js';
import {
  leads,
  leadStates,
  conversations,
  messages,
} from '../../../core/database/schema/index.js';
import { LeadFilterCatalogService } from './lead-filter-catalog.service.js';
import { LeadInsightCanonicalizerService } from './lead-insight-canonicalizer.service.js';
import { parseFiltersParam } from './lead-filter.util.js';
import { LeadsService } from '../leads.service.js';
import type { LeadQueryDto } from '../dto/lead-query.dto.js';
import type { RequestScope } from '../../../core/auth/rbac/scope.util.js';
import { hasLeadQueryFilters } from '../utils/csv-query.util.js';
import {
  FilterFieldDefinition,
  LeadFilterCatalog,
} from './lead-filter.types.js';
import {
  FieldFillRate,
  FieldInsightWidget,
  LeadFieldInsightsResponse,
} from './lead-field-insights.types.js';
import {
  formatCallingCodeLabel,
  phoneCallingCodeSql,
} from '../utils/phone-country.util.js';
import { leadFieldValueParts } from './lead-field-value.sql.js';

const SKIP_INSIGHT_KEYS = new Set([
  'name',
  'email',
  'phone',
  'company',
  'contact_name',
  'summary',
  'tag',
  'stageId',
  'stageName',
  'assignedUserId',
  'createdAt',
  'updatedAt',
  'lastContactedAt',
  'value',
]);

/**
 * Stale-while-revalidate: unfiltered widgets are refreshed in the background after 5 min and
 * served from cache for up to a day, so the page never waits on the aggregate (it took 12s on
 * leads and 69s on the photo gallery at 70k leads). Filtered views refresh after 1 min.
 */
const UNFILTERED_SWR = { freshSeconds: 30 * 60, maxAgeSeconds: 24 * 60 * 60 };
const FILTERED_SWR = { freshSeconds: 5 * 60, maxAgeSeconds: 60 * 60 };
/** v6: stale-while-revalidate envelope. */
const REDIS_KEY_PREFIX = 'lead_insights:v6:';
/** v6: counts from lead_field_values. */
const PHOTO_INSIGHTS_CACHE_PREFIX = 'photo_insights:v6:';

function queryHash(query: unknown): string {
  return createHash('sha1').update(JSON.stringify(query ?? {})).digest('hex').slice(0, 16);
}

/** Cap how many fields we aggregate on a cold miss (widgets still capped). */
const MAX_FIELDS_TO_QUERY = 16;
const MAX_WIDGETS = 12;
const TOP_VALUES_PER_FIELD = 40;

/** Full catalog for Performance / "show all" dashboards. */
const FULL_MAX_FIELDS_TO_QUERY = 64;
const FULL_MAX_WIDGETS = 64;
const FULL_TOP_VALUES_PER_FIELD = 500;

const PINNED_INSIGHT_KEYS = new Set(['lead_type', 'leadType', 'phoneCountry']);

/** Same image detection as inbox photo gallery. */
const CUSTOMER_IMAGE_FILTER = sql`(
  ${messages.metadata}->>'mediaType' = 'image'
  OR COALESCE(${messages.metadata}->>'mimeType', '') LIKE 'image/%'
  OR COALESCE(${messages.metadata}->>'storageKey', '') ~* '\\.(jpe?g|png|webp|gif)$'
  OR lower(trim(${messages.content})) IN ('[image]', '[photo]', '[pic]')
)`;

const CUSTOMER_IMAGE_HAS_REF = sql`(
  COALESCE(trim(${messages.metadata}->>'storageKey'), '') <> ''
  OR COALESCE(trim(${messages.metadata}->>'mediaUrl'), '') <> ''
)`;

/** Normalized key for pattern checks (customer_name → customername). */
function normalizeInsightKey(key: string): string {
  return key.toLowerCase().replace(/[_\-\s]/g, '');
}

/**
 * Identity / PII fields are filterable via NL search but should not appear
 * as aggregate insight widgets (high cardinality, not useful for breakdown).
 */
function isIdentityOrPiiField(key: string): boolean {
  const n = normalizeInsightKey(key);

  if (SKIP_INSIGHT_KEYS.has(key) || SKIP_INSIGHT_KEYS.has(n)) return true;

  const behavioralFlags = [
    'shared',
    'verified',
    'provided',
    'declined',
    'available',
  ];
  if (behavioralFlags.some((flag) => n.includes(flag))) return false;

  if (
    n === 'name' ||
    n === 'fullname' ||
    n.endsWith('customername') ||
    n.endsWith('contactname') ||
    n.endsWith('leadname') ||
    n.endsWith('clientname') ||
    n.endsWith('firstname') ||
    n.endsWith('lastname')
  ) {
    return true;
  }

  if (/(mobile|phone|whatsapp|email|telephone)/.test(n)) return true;

  if (n.endsWith('number') && /(mobile|phone|whatsapp|contact)/.test(n)) {
    return true;
  }

  return false;
}

function looksLikeIdentityValues(
  rows: Array<{ label: string; count: number }>,
): boolean {
  if (rows.length === 0) return false;

  const phoneLike = rows.filter((r) =>
    /^\+?[\d][\d\s\-()]{7,}$/.test(r.label.trim()),
  ).length;
  if (phoneLike >= Math.ceil(rows.length * 0.4)) return true;

  const totalCount = rows.reduce((sum, r) => sum + r.count, 0);
  const avgCount = totalCount / rows.length;
  if (rows.length >= 4 && avgCount <= 1.5 && rows.every((r) => r.count <= 2)) {
    return true;
  }

  return false;
}

@Injectable()
export class LeadFieldInsightsService {
  private readonly logger = new Logger(LeadFieldInsightsService.name);

  constructor(
    private readonly catalogService: LeadFilterCatalogService,
    private readonly canonicalizerService: LeadInsightCanonicalizerService,
    private readonly dbService: DatabaseService,
    private readonly redis: RedisService,
    @Inject(forwardRef(() => LeadsService))
    private readonly leadsService: LeadsService,
  ) {}

  async getInsights(
    organizationId: string,
    userId: string,
    role: string,
    opts: { full?: boolean; query?: LeadQueryDto } = {},
  ): Promise<LeadFieldInsightsResponse> {
    const full = opts.full === true;
    const query = opts.query;
    const filtered = hasLeadQueryFilters(query as Record<string, unknown> | undefined);
    const base = this.cacheKey(organizationId, role, userId, full);
    if (!filtered) {
      return swrCache(this.redis, base, UNFILTERED_SWR, () =>
        this.computeInsights(organizationId, userId, role, { full }),
      );
    }
    return swrCache(this.redis, `${base}:q:${queryHash(query)}`, FILTERED_SWR, () =>
      this.computeInsights(organizationId, userId, role, {
        full,
        query,
        scope: { userId, role },
      }),
    );
  }

  /**
   * Same insight widgets as leads, but counts are customer photos
   * (inbound image messages) linked via the active lead — for Photo Gallery.
   */
  async getPhotoInsights(
    organizationId: string,
    userId: string,
    role: string,
    opts: { full?: boolean } = {},
  ): Promise<LeadFieldInsightsResponse> {
    const full = opts.full === true;
    return swrCache(
      this.redis,
      this.photoCacheKey(organizationId, role, userId, full),
      UNFILTERED_SWR,
      () => this.computePhotoInsights(organizationId, userId, role, { full }),
    );
  }

  private cacheKey(
    organizationId: string,
    role: string,
    userId: string,
    full = false,
  ): string {
    const scope = role === 'agent' ? userId : 'all';
    const mode = full ? 'full' : 'compact';
    return `${REDIS_KEY_PREFIX}${organizationId}:${role}:${scope}:${mode}`;
  }

  private photoCacheKey(
    organizationId: string,
    role: string,
    userId: string,
    full = false,
  ): string {
    const scope = role === 'agent' ? userId : 'all';
    const mode = full ? 'full' : 'compact';
    return `${PHOTO_INSIGHTS_CACHE_PREFIX}${organizationId}:${role}:${scope}:${mode}`;
  }

  private async resolveInsightFields(organizationId: string, full: boolean) {
    const maxFields = full ? FULL_MAX_FIELDS_TO_QUERY : MAX_FIELDS_TO_QUERY;
    const catalog = await this.catalogService.buildCatalog(organizationId);
    const candidateFields = catalog.fields.filter((f) => this.isInsightable(f));
    // Lead Fields are already one field per fact; only leftover JSON keys need LLM clustering.
    const leadFieldWidgets = candidateFields.filter((f) => f.source === 'lead_field');
    const leftovers = candidateFields.filter((f) => f.source !== 'lead_field');
    const insightFields = [
      ...leadFieldWidgets,
      ...(leftovers.length
        ? await this.canonicalizerService.canonicalizeForInsights(
            organizationId,
            leftovers,
          )
        : []),
    ];
    // Rank from saved coverage before slicing, rather than arbitrary schema/LLM
    // order which could fill the query budget with empty current-process fields.
    const coverage = new Map(catalog.fields.map((field) => [field.key, field.observedCount || 0]));
    const score = (field: FilterFieldDefinition) =>
      [field.key, ...(field.aliases || [])].reduce((sum, key) => sum + (coverage.get(key) || 0), 0);
    insightFields.sort((a, b) => score(b) - score(a));
    const sliced = insightFields.slice(0, maxFields);
    for (const pinned of insightFields) {
      if (
        PINNED_INSIGHT_KEYS.has(pinned.key) &&
        !sliced.some((f) => f.key === pinned.key)
      ) {
        sliced.push(pinned);
      }
    }
    return sliced;
  }

  private async computeInsights(
    organizationId: string,
    userId: string,
    role: string,
    opts: {
      full?: boolean;
      query?: LeadQueryDto;
      scope?: RequestScope;
    } = {},
  ): Promise<LeadFieldInsightsResponse> {
    const full = opts.full === true;
    const maxWidgets = full ? FULL_MAX_WIDGETS : MAX_WIDGETS;
    const topValues = full ? FULL_TOP_VALUES_PER_FIELD : TOP_VALUES_PER_FIELD;
    const fieldsToQuery = await this.resolveInsightFields(
      organizationId,
      full,
    );

    const leadConditions = [
      eq(leads.organizationId, organizationId),
      isNull(leads.deletedAt),
    ];
    if (role === 'agent') {
      leadConditions.push(eq(leads.assignedUserId, userId));
    }
    let leadWhere = and(...leadConditions);
    if (opts.query && hasLeadQueryFilters(opts.query as Record<string, unknown>)) {
      const { conditions } = await this.leadsService.collectLeadListConditions(
        organizationId,
        opts.query,
        { scope: opts.scope },
      );
      leadWhere = and(...conditions);
    }

    const [totalRow] = await this.dbService.db
      .select({ count: sql<number>`count(*)::int` })
      .from(leads)
      .leftJoin(leadStates, eq(leadStates.leadId, leads.id))
      .leftJoin(conversations, eq(leads.conversationId, conversations.id))
      .where(leadWhere);
    const total = totalRow?.count || 0;

    const filtered =
      !!opts.query && hasLeadQueryFilters(opts.query as Record<string, unknown>);
    // Fields whose own filter is not part of the query share one WHERE, so aggregate them
    // all in a single scan (was one full scan of leads per field). Only fields that drop
    // their own filter need a separate query.
    // Baseline goes through the same omit (with a field that matches nothing) so the
    // re-serialized `filters` JSON compares equal when nothing was removed.
    const noField = { key: '\u0000', source: 'leads', type: 'string', label: '', ops: [] } as FilterFieldDefinition;
    const queryJson = filtered
      ? JSON.stringify(this.omitQueryForInsightField(opts.query!, noField))
      : '';
    const sharesWhere = (field: FilterFieldDefinition) =>
      !filtered ||
      JSON.stringify(this.omitQueryForInsightField(opts.query!, field)) === queryJson;
    const batched = await this.queryFieldInsightsBatch(
      organizationId,
      fieldsToQuery.filter(sharesWhere),
      leadWhere,
      topValues,
    ).catch(
          (error) => {
            // One bad field expression must not hide every widget: fall back to per-field.
            this.logger.warn(
              `Batched insights failed, per-field fallback: ${
                error instanceof Error ? error.message : error
              }`,
            );
            return null;
          },
        );
    const whereByQuery = new Map<string, Promise<SQL | undefined>>();
    const settled = await mapLeadAggregations(fieldsToQuery, async (field) => {
        if (batched && sharesWhere(field)) {
          const pre = batched.get(field.key);
          return pre ? this.widgetFromRows(field, pre.rows, pre.filledCount, 0, total) : null;
        }
        const widgetWhere = await this.insightWhereForField(
          organizationId,
          field,
          leadWhere,
          opts,
          whereByQuery,
        );
        return this.buildWidgetForField(organizationId, field, widgetWhere, total, topValues);
      });
    const phoneWidget = await this.buildPhoneCountryWidget(
      await this.insightWhereForField(
        organizationId,
        {
          key: 'phoneCountry',
          source: 'leads',
          type: 'string',
          label: 'Phone Country',
          ops: ['eq', 'in', 'is_null'],
        },
        leadWhere,
        opts,
        whereByQuery,
      ),
      total,
      topValues,
    );
    return this.finalizeWidgets(
      [...settled, phoneWidget],
      total,
      maxWidgets,
    );
  }

  private async insightWhereForField(
    organizationId: string,
    field: FilterFieldDefinition,
    fallbackWhere: SQL | undefined,
    opts: { query?: LeadQueryDto; scope?: RequestScope },
    whereByQuery: Map<string, Promise<SQL | undefined>> = new Map(),
  ): Promise<SQL | undefined> {
    if (!opts.query || !hasLeadQueryFilters(opts.query as Record<string, unknown>)) return fallbackWhere;
    const next = this.omitQueryForInsightField(opts.query, field);
    const key = JSON.stringify(next);
    let pending = whereByQuery.get(key);
    if (!pending) {
      pending = this.leadsService.collectLeadListConditions(organizationId, next, { scope: opts.scope })
        .then(({ conditions }) => and(...conditions));
      whereByQuery.set(key, pending);
    }
    return pending;
  }

  private omitQueryForInsightField(
    query: LeadQueryDto,
    field: FilterFieldDefinition,
  ): LeadQueryDto {
    const next: LeadQueryDto = { ...query };
    const names = new Set(
      [field.key, ...(field.aliases || [])].map((k) =>
        k.toLowerCase().replace(/_/g, '').replace(/-/g, '').replace(/\s/g, ''),
      ),
    );
    if (names.has('leadtype')) delete next.leadType;
    if (names.has('phonecountry')) delete next.phoneCountryCode;
    if (names.has('stageid') || names.has('stagename')) delete next.stageId;
    if (names.has('assigneduserid')) delete next.assignedUserId;
    if (names.has('priority')) delete next.priority;
    if (names.has('tag')) delete next.tag;
    if (names.has('segmentid')) delete next.segmentId;
    if (query.filters) {
      try {
        const spec = parseFiltersParam(query.filters);
        if (spec?.filters?.length) {
          spec.filters = spec.filters.filter((f) => {
            const fk = f.field.toLowerCase().replace(/_/g, '').replace(/-/g, '').replace(/\s/g, '');
            return !names.has(fk) && f.field !== field.key;
          });
          next.filters = spec.filters.length
            ? JSON.stringify(spec)
            : undefined;
        }
      } catch {
        /* keep original filters */
      }
    }
    return next;
  }

  private async computePhotoInsights(
    organizationId: string,
    userId: string,
    role: string,
    opts: { full?: boolean } = {},
  ): Promise<LeadFieldInsightsResponse> {
    const full = opts.full === true;
    const maxWidgets = full ? FULL_MAX_WIDGETS : MAX_WIDGETS;
    const topValues = full ? FULL_TOP_VALUES_PER_FIELD : TOP_VALUES_PER_FIELD;
    const fieldsToQuery = await this.resolveInsightFields(
      organizationId,
      full,
    );

    const photoWhereParts = [
      eq(messages.organizationId, organizationId),
      eq(messages.senderType, 'customer'),
      isNull(messages.deletedAt),
      isNull(conversations.deletedAt),
      eq(conversations.organizationId, organizationId),
      CUSTOMER_IMAGE_FILTER,
      CUSTOMER_IMAGE_HAS_REF,
    ];
    if (role === 'agent') {
      photoWhereParts.push(
        sql`COALESCE(${leads.assignedUserId}, ${conversations.assignedUserId}) = ${userId}`,
      );
    }
    // The image JSON filter scans every message of the org; run it once and pin later
    // queries to the matching ids (one text param, so no bind-parameter limit).
    const photoRows = await this.dbService.db
      .select({ id: messages.id })
      .from(messages)
      .innerJoin(
        conversations,
        eq(conversations.id, messages.conversationId),
      )
      .leftJoin(
        leads,
        and(eq(leads.id, conversations.activeLeadId), isNull(leads.deletedAt)),
      )
      .where(and(...photoWhereParts));
    const total = photoRows.length;
    if (total === 0) return this.finalizeWidgets([], 0, maxWidgets);
    const photoIds = photoRows.map((r) => r.id).join(',');

    const batch = await this.queryPhotoInsightsBatch(
      organizationId,
      fieldsToQuery,
      photoIds,
      topValues,
    );
    const widgets = fieldsToQuery.map((field) => {
      const { rows, filledCount } = batch.get(field.key) ?? { rows: [], filledCount: 0 };
      return this.photoWidgetFromRows(field, rows, filledCount, total);
    });
    return this.finalizeWidgets(widgets, total, maxWidgets);
  }

  private finalizeWidgets(
    settled: Array<FieldInsightWidget | null>,
    total: number,
    maxWidgets: number,
  ): LeadFieldInsightsResponse {
    const widgets = settled.filter((w): w is FieldInsightWidget => w !== null);

    widgets.sort((a, b) => {
      const pin = (w: FieldInsightWidget) =>
        PINNED_INSIGHT_KEYS.has(w.fieldKey) ? 1 : 0;
      const pinDiff = pin(b) - pin(a);
      if (pinDiff !== 0) return pinDiff;
      const aScore =
        a.fillRate + a.values.reduce((s, v) => s + v.count, 0) / 100;
      const bScore =
        b.fillRate + b.values.reduce((s, v) => s + v.count, 0) / 100;
      return bScore - aScore;
    });

    const pinned = widgets.filter((w) => PINNED_INSIGHT_KEYS.has(w.fieldKey));
    const rest = widgets.filter((w) => !PINNED_INSIGHT_KEYS.has(w.fieldKey));
    const displayWidgets = [
      ...pinned,
      ...rest.slice(0, Math.max(0, maxWidgets - pinned.length)),
    ];

    const fillRates: FieldFillRate[] = widgets
      .map((w) => ({
        fieldKey: w.fieldKey,
        label: w.label,
        source: w.source,
        fillRate: w.fillRate,
      }))
      .sort((a, b) => b.fillRate - a.fillRate);

    return {
      widgets: displayWidgets,
      fillRates,
      total,
    };
  }

  private async buildWidgetForField(
    organizationId: string,
    field: FilterFieldDefinition,
    leadWhere: SQL | undefined,
    total: number,
    topValues = TOP_VALUES_PER_FIELD,
  ): Promise<FieldInsightWidget | null> {
    try {
      const { rows, filledCount, missingCount } = await this.queryFieldInsights(
        organizationId,
        field,
        leadWhere,
        topValues,
      );
      return this.widgetFromRows(field, rows, filledCount, missingCount, total);
    } catch (error) {
      this.logger.warn(
        `Skipping insights for field "${field.key}": ${
          error instanceof Error ? error.message : error
        }`,
      );
      return null;
    }
  }

  private widgetFromRows(
    field: FilterFieldDefinition,
    rows: Array<{ label: string; count: number }>,
    filled: number,
    missingCount: number,
    total: number,
  ): FieldInsightWidget | null {
    const missing = missingCount > 0 ? missingCount : Math.max(0, total - filled);
    if (rows.length === 0 && missing === 0) return null;
    if (rows.length > 0 && looksLikeIdentityValues(rows)) return null;

    const fillRate = total > 0 ? Math.round((filled / total) * 100) : 0;

    return {
      fieldKey: field.key,
      label: field.label,
      source: field.source,
      type: field.type,
      // Always eq: insight rows are exact aggregated values. Using contains
      // made counts diverge (e.g. "marble" bucket vs LIKE '%marble%').
      filterOp: 'eq' as const,
      aliases: field.aliases?.length ? [...field.aliases] : undefined,
      ...(field.role ? { role: field.role } : {}),
      values: rows.map((r) => ({
        label: String(r.label),
        count: r.count,
      })),
      fillRate,
      missingCount: missing,
    };
  }

  /**
   * Top values of every field in one query, read from lead_field_values (one row per scalar
   * JSON key, kept in sync by triggers; migration 0219) instead of each lead's JSON.
   * A field's value is its first (store, key) pair present on the lead, in the same priority
   * as buildValueExpression, so counts equal the clicked filter.
   */
  private async queryFieldInsightsBatch(
    organizationId: string,
    fields: FilterFieldDefinition[],
    leadWhere: SQL | undefined,
    topValues: number,
  ): Promise<Map<string, { rows: Array<{ label: string; count: number }>; filledCount: number }>> {
    const out = new Map<string, { rows: Array<{ label: string; count: number }>; filledCount: number }>();
    if (fields.length === 0) return out;
    const pairs: SQL[] = [];
    fields.forEach((f, idx) =>
      this.fieldValuePairs(f).forEach(([store, key], ord) =>
        pairs.push(sql`(${sql.raw(String(idx))}, ${sql.raw(String(ord))}, ${sql.raw(String(store))}::smallint, ${key}::text)`),
      ),
    );
    const all: Array<{ idx: number; label: string; count: number }> = [];
    if (pairs.length > 0) {
      const result = await readLeadAggregation(this.dbService.db, (db) =>
        db.execute(sql`
          WITH f(idx, ord, store, key) AS (VALUES ${sql.join(pairs, sql`, `)}),
          picked AS (
            SELECT DISTINCT ON (f.idx, v.lead_id) f.idx, v.lead_id, v.value
            FROM lead_field_values v
            JOIN f ON f.store = v.store AND f.key = v.key
            WHERE v.organization_id = ${organizationId}
            ORDER BY f.idx, v.lead_id, f.ord
          )
          SELECT picked.idx AS idx,
                 mode() WITHIN GROUP (ORDER BY picked.value) AS label,
                 count(*)::int AS count
          FROM picked
          JOIN ${leads} ON ${leads.id} = picked.lead_id
          LEFT JOIN ${leadStates} ON ${leadStates.leadId} = ${leads.id}
          LEFT JOIN ${conversations} ON ${leads.conversationId} = ${conversations.id}
          WHERE ${leadWhere ?? sql`true`} AND picked.value <> 'Unknown'
          GROUP BY picked.idx, lower(picked.value)
        `),
      );
      all.push(
        ...((Array.isArray(result) ? result : ((result as any)?.rows ?? [])) as typeof all),
      );
    }
    const byIdx = new Map<number, Array<{ label: string; count: number }>>();
    for (const r of all) {
      const list = byIdx.get(Number(r.idx)) ?? [];
      list.push({ label: String(r.label), count: Number(r.count || 0) });
      byIdx.set(Number(r.idx), list);
    }
    fields.forEach((f, i) => {
      const list = (byIdx.get(i) ?? []).sort((a, b) => b.count - a.count);
      out.set(f.key, {
        rows: list.slice(0, topValues),
        filledCount: list.reduce((sum, r) => sum + r.count, 0),
      });
    });
    return out;
  }

  /**
   * Photo Gallery widgets: like queryFieldInsightsBatch, but each lead's value counts once per
   * customer photo in its chats (photo -> conversation -> active lead), as the gallery filter does.
   */
  private async queryPhotoInsightsBatch(
    organizationId: string,
    fields: FilterFieldDefinition[],
    photoIds: string,
    topValues: number,
  ): Promise<Map<string, { rows: Array<{ label: string; count: number }>; filledCount: number }>> {
    const out = new Map<string, { rows: Array<{ label: string; count: number }>; filledCount: number }>();
    const pairs: SQL[] = [];
    fields.forEach((f, idx) =>
      this.fieldValuePairs(f).forEach(([store, key], ord) =>
        pairs.push(sql`(${sql.raw(String(idx))}, ${sql.raw(String(ord))}, ${sql.raw(String(store))}::smallint, ${key}::text)`),
      ),
    );
    if (pairs.length === 0) return out;
    const result = await readLeadAggregation(this.dbService.db, (db) =>
      db.execute(sql`
        WITH f(idx, ord, store, key) AS (VALUES ${sql.join(pairs, sql`, `)}),
        photo_leads AS (
          SELECT ${leads.id} AS lead_id, count(*)::int AS photos
          FROM ${messages}
          JOIN ${conversations} ON ${conversations.id} = ${messages.conversationId}
          JOIN ${leads} ON ${leads.id} = ${conversations.activeLeadId} AND ${leads.deletedAt} IS NULL
          WHERE ${messages.id} = ANY(string_to_array(${photoIds}, ',')::uuid[])
          GROUP BY ${leads.id}
        ),
        picked AS (
          SELECT DISTINCT ON (f.idx, v.lead_id) f.idx, v.lead_id, v.value
          FROM lead_field_values v
          JOIN f ON f.store = v.store AND f.key = v.key
          JOIN photo_leads p ON p.lead_id = v.lead_id
          WHERE v.organization_id = ${organizationId}
          ORDER BY f.idx, v.lead_id, f.ord
        )
        SELECT picked.idx AS idx,
               mode() WITHIN GROUP (ORDER BY picked.value) AS label,
               sum(p.photos)::int AS count
        FROM picked
        JOIN photo_leads p ON p.lead_id = picked.lead_id
        WHERE picked.value <> 'Unknown'
        GROUP BY picked.idx, lower(picked.value)
      `),
    );
    const all = (Array.isArray(result) ? result : ((result as any)?.rows ?? [])) as Array<{
      idx: number;
      label: string;
      count: number;
    }>;
    const byIdx = new Map<number, Array<{ label: string; count: number }>>();
    for (const r of all) {
      const list = byIdx.get(Number(r.idx)) ?? [];
      list.push({ label: String(r.label), count: Number(r.count || 0) });
      byIdx.set(Number(r.idx), list);
    }
    fields.forEach((f, i) => {
      const list = (byIdx.get(i) ?? []).sort((a, b) => b.count - a.count);
      out.set(f.key, {
        rows: list.slice(0, topValues),
        filledCount: list.reduce((sum, r) => sum + r.count, 0),
      });
    });
    return out;
  }

  /**
   * (store, key) pairs a field reads, highest priority first — the lead_field_values form of
   * buildValueExpression. store: 1 facts, 2 extracted_data, 3 customer_data, 4 ai_memory.
   */
  private fieldValuePairs(field: FilterFieldDefinition): Array<[number, string]> {
    const keys = [field.key, ...(field.aliases || [])];
    if (field.source === 'lead_field') {
      return [1, 2, 3, 4].flatMap((store) => keys.map((key) => [store, key] as [number, string]));
    }
    if (field.source === 'extracted_data') {
      return [
        ...keys.map((key) => [2, key] as [number, string]),
        ...keys.map((key) => [4, key] as [number, string]),
        ...(field.key === 'lead_type' || field.key === 'leadType' ? [[3, 'leadType'] as [number, string]] : []),
      ];
    }
    if (field.source === 'ai_memory') return keys.map((key) => [4, key] as [number, string]);
    return [];
  }

  private photoWidgetFromRows(
    field: FilterFieldDefinition,
    rows: Array<{ label: string; count: number }>,
    filledCount: number,
    total: number,
  ): FieldInsightWidget | null {
    const missing = Math.max(0, total - filledCount);
    if (rows.length === 0 && missing === 0) return null;
    if (rows.length > 0 && looksLikeIdentityValues(rows)) return null;

    const fillRate = total > 0 ? Math.round((filledCount / total) * 100) : 0;

    return {
      fieldKey: field.key,
      label: field.label,
      source: field.source,
      type: field.type,
      filterOp: 'eq' as const,
      // Always send aliases (even []) so gallery filter uses the exact
      // COALESCE key set — never merges extra catalog/cluster aliases.
      aliases: [...(field.aliases || [])],
      values: rows.map((r) => ({
        label: String(r.label),
        count: r.count,
      })),
      fillRate,
      missingCount: missing,
    };
  }

  private isInsightable(field: FilterFieldDefinition): boolean {
    if (
      field.source !== 'lead_field' &&
      field.source !== 'extracted_data' &&
      field.source !== 'ai_memory'
    ) {
      return false;
    }
    if (isIdentityOrPiiField(field.key)) return false;
    if (field.aliases?.some((alias) => isIdentityOrPiiField(alias)))
      return false;
    if (field.key.includes('confidence')) return false;
    if (
      field.type === 'number' ||
      field.type === 'date' ||
      field.type === 'uuid'
    ) {
      return false;
    }
    return (
      field.type === 'string' ||
      field.type === 'enum' ||
      field.type === 'boolean'
    );
  }

  /** One field's top values + filledCount; same query as the batch, with this field's own WHERE. */
  private async queryFieldInsights(
    organizationId: string,
    field: FilterFieldDefinition,
    leadWhere: SQL | undefined,
    topValues = TOP_VALUES_PER_FIELD,
  ): Promise<{
    rows: Array<{ label: string; count: number }>;
    filledCount: number;
    missingCount: number;
  }> {
    const batch = await this.queryFieldInsightsBatch(organizationId, [field], leadWhere, topValues);
    const one = batch.get(field.key) ?? { rows: [], filledCount: 0 };
    return { ...one, missingCount: 0 };
  }

  private async buildPhoneCountryWidget(
    leadWhere: SQL | undefined,
    total: number,
    topValues = TOP_VALUES_PER_FIELD,
  ): Promise<FieldInsightWidget | null> {
    try {
      const codeExpr = phoneCallingCodeSql(leads.phone);
      const grouped = await readLeadAggregation(this.dbService.db, async (db) => db
        .select({
          code: codeExpr,
          count: sql<number>`count(*)::int`,
        })
        .from(leads)
        .leftJoin(leadStates, eq(leadStates.leadId, leads.id))
        .leftJoin(conversations, eq(leads.conversationId, conversations.id))
        .where(leadWhere)
        // By position: codeExpr binds its country codes as params, so a second
        // copy in GROUP BY gets new $n and Postgres sees a different expression.
        .groupBy(sql`1`)
        .orderBy(desc(sql`count(*)`)));

      const missingCount = grouped
        .filter((r) => r.code == null || r.code === '')
        .reduce((sum, r) => sum + Number(r.count || 0), 0);
      const valueRows = grouped
        .filter((r) => r.code != null && r.code !== '')
        .map((r) => ({
          value: String(r.code),
          label: formatCallingCodeLabel(String(r.code)),
          count: Number(r.count || 0),
        }))
        .slice(0, topValues);

      if (valueRows.length === 0 && missingCount === 0) return null;

      const filledCount = Math.max(0, total - missingCount);
      const fillRate = total > 0 ? Math.round((filledCount / total) * 100) : 0;

      return {
        fieldKey: 'phoneCountry',
        label: 'Phone Country',
        source: 'leads',
        type: 'string',
        filterOp: 'eq',
        values: valueRows,
        fillRate,
        missingCount,
      };
    } catch (error) {
      this.logger.warn(
        `Skipping phone country insights: ${
          error instanceof Error ? error.message : error
        }`,
      );
      return null;
    }
  }

  private buildScalarJsonText(jsonbColumn: unknown, key: string): SQL {
    return sql`
      CASE
        WHEN jsonb_typeof(${jsonbColumn}->${key}) IN ('string', 'number', 'boolean')
          THEN NULLIF(TRIM(${jsonbColumn}->>${key}), '')
        ELSE NULL
      END
    `;
  }

  private buildValueExpression(field: FilterFieldDefinition): SQL<string> {
    const keys = [field.key, ...(field.aliases || [])];
    if (field.source === 'lead_field') {
      // Same value expression the lead list filter uses (lead-field-value.sql.ts).
      return sql<string>`COALESCE(${sql.join(leadFieldValueParts(keys), sql`, `)}, 'Unknown')`;
    }
    const parts: SQL[] = [];

    if (field.source === 'extracted_data') {
      for (const key of keys) {
        parts.push(this.buildScalarJsonText(leadStates.extractedData, key));
      }
      for (const key of keys) {
        parts.push(this.buildScalarJsonText(leads.aiMemory, key));
      }
      if (field.key === 'lead_type' || field.key === 'leadType') {
        parts.push(this.buildScalarJsonText(leads.customerData, 'leadType'));
      }
    } else if (field.source === 'ai_memory') {
      for (const key of keys) {
        parts.push(this.buildScalarJsonText(leads.aiMemory, key));
      }
    }

    if (parts.length === 0) {
      return sql<string>`'Unknown'`;
    }
    if (parts.length === 1) {
      return sql<string>`COALESCE(${parts[0]}, 'Unknown')`;
    }
    return sql<string>`COALESCE(${sql.join(parts, sql`, `)}, 'Unknown')`;
  }
}
