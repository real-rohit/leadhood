import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException, Optional
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { createHash } from 'node:crypto';
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  sql,
} from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  captureDatasetRows,
  captureDatasets,
} from '../../core/database/schema/capture_runs.js';
import { leads } from '../../core/database/schema/leads.js';
import { LeadsService } from '../leads/leads.service.js';
import { mergeDetail } from './capture-recipe.util.js';
import { DomainEventsService } from '../ai-employees/events/domain-events.service.js';

const MANAGER_ROLES = new Set(['owner', 'admin', 'super_admin', 'manager']);
const KEY_RE = /^[a-z0-9-]{2,40}$/;
const COLUMN_RE = /^[a-zA-Z][a-zA-Z0-9_]{0,39}$/;
/** Rows the extension may send in one call (one or a few list pages). */
export const MAX_ROWS_PER_SAVE = 500;
/** Rows one import may turn into leads. */
const MAX_IMPORT = 2000;
/** Detail results the extension may send in one call. */
export const MAX_DETAIL_PER_SAVE = 50;
/** Rows still waiting for their detail page that one answer lists. */
const NEED_DETAIL_LIST = 100;

/** An http(s) detail page address without its #fragment, or null. */
function cleanDetailUrl(v: unknown): string | null {
  const s = clean(v, 2000);
  if (!s) return null;
  try {
    const u = new URL(s);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    u.hash = '';
    return u.toString();
  } catch {
    return null;
  }
}

/** Lead fields a data set column can fill. */
export const DATASET_LEAD_FIELDS = [
  'name',
  'phone',
  'email',
  'company',
  'city',
  'state',
  'product',
  'businessType',
] as const;
type LeadField = (typeof DATASET_LEAD_FIELDS)[number];

const clean = (v: unknown, max: number) =>
  typeof v === 'string' || typeof v === 'number'
    ? String(v).replace(/\s+/g, ' ').trim().slice(0, max)
    : '';

/** Columns the phone lookup writes beside "phone" (never a name, city or phone suggestion). */
const LOOKUP_META_COLUMNS = new Set(['phone_source', 'phone_source_url', 'phone_checked_at', 'phone_lookup']);

export interface DatasetSuggest {
  nameColumn: string | null;
  cityColumn: string | null;
  phoneColumn: string | null;
}

export interface DatasetPhoneStats {
  rows: number;
  withPhone: number;
  withoutPhone: number;
  /** Rows the phone lookup has tried (found or not). */
  lookedUp: number;
  /** Rows the phone lookup tried and found no number for. */
  notFound: number;
  /** Rows already made into leads. */
  imported: number;
}

/**
 * The columns of a data set that look like the name, the city and the phone (first match in saved
 * order; null when none fits). Used to pre-fill the phone lookup and the import to leads.
 */
export function suggestColumns(columns: readonly string[] | null | undefined): DatasetSuggest {
  const cols = (columns ?? []).filter((c) => typeof c === 'string' && !LOOKUP_META_COLUMNS.has(c));
  const CITY = /city|town|district|place/i;
  const NAME = /name|company|contractor|firm|supplier/i;
  // "tel" only as a word of the name (tel, telNo, office_tel), so "hotel" or "websiteLink" never match.
  const words = (c: string) => c.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[\s_]+/);
  const phoneColumn =
    cols.find((c) => c.toLowerCase() === 'phone') ??
    cols.find((c) => /phone|mobile|whatsapp/i.test(c) || words(c).some((w) => w === 'tel' || w === 'telephone')) ??
    cols.find((c) => /contact/i.test(c) && !/name|person|email|address/i.test(c)) ??
    null;
  const cityColumn = cols.find((c) => CITY.test(c) && c !== phoneColumn) ?? null;
  const nameColumn =
    cols.find((c) => NAME.test(c) && c !== phoneColumn && c !== cityColumn && !/url|link|email|website/i.test(c)) ?? null;
  return { nameColumn, cityColumn, phoneColumn };
}

export interface SaveRowsInput {
  key: string;
  label?: string;
  site?: string;
  url?: string;
  /** Columns that make a row unique (default: every column). */
  keyColumns?: string[];
  rows: unknown[];
  /** The detail page of each row, in the same order as rows (null for a row without one). */
  detailUrls?: unknown[];
}

export interface SaveDetailInput {
  key: string;
  /** One detail page per item: the row (rowKey from needDetail), its address, and what was read or why not. */
  items: unknown[];
}

export interface ImportInput {
  key: string;
  /** Lead field → data set column, e.g. { name: "name", phone: "mobile", state: "state" }. phone is required. */
  mapping: Record<string, unknown>;
  tags?: string[];
  /** Column values saved on the lead as extra fields (lead field key → column). */
  extraColumns?: string[];
  dryRun?: boolean;
  limit?: number;
}

/**
 * Data sets: rows the Leadhood Capture extension reads from list pages by list recipe (a table of
 * contractors, a directory listing). Rows stay here until the owner imports the ones with a phone as
 * leads; the rest wait for a phone (the enrich step comes later).
 */
@Injectable()
export class CaptureDatasetsService {
  constructor(
    private readonly dbService: DatabaseService,
    private readonly moduleRef: ModuleRef,
    /** AI Employees v2 outbox; a no-op unless aiEmployeesV2 is on. */
    @Optional() private readonly domainEvents?: DomainEventsService,
  ) {}

  private get db() {
    return this.dbService.db;
  }

  private leads(): LeadsService {
    return this.moduleRef.get(LeadsService, { strict: false });
  }

  private assertManager(role: string) {
    if (!MANAGER_ROLES.has(role))
      throw new ForbiddenException(
        'Only an owner, admin or manager can do this with a data set.',
      );
  }

  private async find(organizationId: string, key: string) {
    const [row] = await this.db
      .select()
      .from(captureDatasets)
      .where(
        and(
          eq(captureDatasets.organizationId, organizationId),
          eq(captureDatasets.key, clean(key, 40).toLowerCase()),
        ),
      )
      .limit(1);
    if (!row) throw new NotFoundException('That data set was not found.');
    return row;
  }

  /** Saves rows read from a list page. The same row (same key columns) is never saved twice. */
  async saveRows(
    organizationId: string,
    userId: string | null,
    input: SaveRowsInput,
  ) {
    const key = clean(input.key, 40).toLowerCase();
    if (!KEY_RE.test(key))
      throw new BadRequestException(
        'key: use 2 to 40 letters, numbers or dashes',
      );
    if (!Array.isArray(input.rows) || !input.rows.length)
      throw new BadRequestException('rows: give at least one row');
    if (input.rows.length > MAX_ROWS_PER_SAVE)
      throw new BadRequestException(
        `rows: at most ${MAX_ROWS_PER_SAVE} in one call`,
      );

    if (input.detailUrls !== undefined && input.detailUrls !== null) {
      if (
        !Array.isArray(input.detailUrls) ||
        input.detailUrls.length !== input.rows.length
      )
        throw new BadRequestException(
          'detailUrls: give one address per row, in the same order as rows (null for a row without one)',
        );
    }
    const rows: Array<Record<string, string>> = [];
    const rowUrls: Array<string | null> = [];
    const columns = new Set<string>();
    for (const [i, raw] of input.rows.entries()) {
      if (!raw || typeof raw !== 'object') continue;
      const row: Record<string, string> = {};
      for (const [k, v] of Object.entries(raw as Record<string, unknown>).slice(
        0,
        30,
      )) {
        if (!COLUMN_RE.test(k)) continue;
        const val = clean(v, 1000);
        if (val) {
          row[k] = val;
          columns.add(k);
        }
      }
      if (Object.keys(row).length) {
        rows.push(row);
        rowUrls.push(cleanDetailUrl(input.detailUrls?.[i]));
      }
    }
    if (!rows.length)
      throw new BadRequestException('rows: every row was empty');

    const keyColumns = (input.keyColumns ?? [])
      .map((c) => clean(c, 40))
      .filter((c) => COLUMN_RE.test(c));
    // A key column that no row has (a typo) would make every row look the same and collapse them.
    const unknownKeys = keyColumns.filter((c) => !columns.has(c));
    if (unknownKeys.length) {
      throw new BadRequestException(
        `keyColumns: ${unknownKeys.join(', ')} not found in the rows (columns: ${[...columns].join(', ')})`,
      );
    }
    // A row with every key column empty (a header, a pager row) cannot be told apart: skip it.
    const keyedIdx = rows
      .map((_, i) => i)
      .filter((i) => !keyColumns.length || keyColumns.some((c) => rows[i][c]));
    const keyed = keyedIdx.map((i) => rows[i]);
    const skippedNoKey = rows.length - keyed.length;
    if (!keyed.length)
      throw new BadRequestException(
        `rows: every row has the key columns (${keyColumns.join(', ')}) empty`,
      );
    const rowKey = (row: Record<string, string>) => {
      const parts = keyColumns.length
        ? keyColumns.map((c) => (row[c] ?? '').toLowerCase())
        : Object.keys(row)
            .sort()
            .map((c) => `${c}=${row[c].toLowerCase()}`);
      return createHash('sha256')
        .update(parts.join('\u0001'))
        .digest('hex')
        .slice(0, 64);
    };

    const site = clean(input.site, 120).toLowerCase() || null;
    const url = clean(input.url, 500) || null;
    let [dataset] = await this.db
      .select()
      .from(captureDatasets)
      .where(
        and(
          eq(captureDatasets.organizationId, organizationId),
          eq(captureDatasets.key, key),
        ),
      )
      .limit(1);
    if (!dataset) {
      [dataset] = await this.db
        .insert(captureDatasets)
        .values({
          organizationId,
          key,
          label: clean(input.label, 80) || key,
          site,
          columns: [...columns],
          lastUrl: url,
          createdBy: userId,
        })
        .onConflictDoNothing()
        .returning();
      if (!dataset) dataset = await this.find(organizationId, key);
    }

    const values = new Map<string, Record<string, string>>();
    const urls = new Map<string, string>();
    for (const i of keyedIdx) {
      const k = rowKey(rows[i]);
      values.set(k, rows[i]);
      if (rowUrls[i]) urls.set(k, rowUrls[i]!);
    }
    const inserted = await this.db
      .insert(captureDatasetRows)
      .values(
        [...values].map(([k, data]) => ({
          datasetId: dataset.id,
          organizationId,
          rowKey: k,
          data,
          detailUrl: urls.get(k) ?? null,
        })),
      )
      .onConflictDoNothing()
      .returning({
        id: captureDatasetRows.id,
        rowKey: captureDatasetRows.rowKey,
      });
    // A row saved before the recipe had a detail block gets its detail address now (never replaced).
    const insertedKeys = new Set(inserted.map((r) => r.rowKey));
    const late = [...urls].filter(([k]) => !insertedKeys.has(k));
    if (late.length) {
      await this.db.execute(sql`
        update capture_dataset_rows r
           set detail_url = v.url, updated_at = now()
          from (values ${sql.join(
            late.map(([k, u]) => sql`(${k}, ${u})`),
            sql`, `,
          )}) as v(row_key, url)
         where r.dataset_id = ${dataset.id}
           and r.row_key = v.row_key
           and r.detail_url is null`);
    }

    const allColumns = [...new Set([...(dataset.columns ?? []), ...columns])];
    const [{ n }] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(captureDatasetRows)
      .where(eq(captureDatasetRows.datasetId, dataset.id));
    await this.db
      .update(captureDatasets)
      .set({
        columns: allColumns,
        rowCount: Number(n),
        lastUrl: url ?? dataset.lastUrl,
        site: dataset.site ?? site,
        updatedAt: new Date(),
      })
      .where(eq(captureDatasets.id, dataset.id));

    void this.domainEvents?.captureRowsSaved({ organizationId, datasetKey: key, kind: 'rows', count: inserted.length, site: dataset.site ?? site ?? null, userId });
    return {
      key,
      added: inserted.length,
      alreadySaved: values.size - inserted.length,
      /** Rows of this call with the same key columns as another row of this call (kept once). */
      sameInPage: keyed.length - values.size,
      /** Rows skipped because every key column was empty. */
      skippedNoKey,
      total: Number(n),
      /** Rows of this data set whose detail page is not read yet (oldest first, at most 100). */
      needDetail: await this.needDetail(dataset.id),
    };
  }

  private needDetailWhere(datasetId: string) {
    return and(
      eq(captureDatasetRows.datasetId, datasetId),
      isNull(captureDatasetRows.detailAt),
      isNotNull(captureDatasetRows.detailUrl),
    );
  }

  private async needDetail(datasetId: string) {
    const rows = await this.db
      .select({
        rowKey: captureDatasetRows.rowKey,
        url: captureDatasetRows.detailUrl,
      })
      .from(captureDatasetRows)
      .where(this.needDetailWhere(datasetId))
      .orderBy(asc(captureDatasetRows.seq))
      .limit(NEED_DETAIL_LIST);
    return rows.map((r) => ({ rowKey: r.rowKey, url: r.url as string }));
  }

  private async waitingForDetail(datasetId: string) {
    const [{ n }] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(captureDatasetRows)
      .where(this.needDetailWhere(datasetId));
    return Number(n);
  }

  /**
   * Saves what the extension read on rows' detail pages: the values are merged into the row (a value
   * read on the detail page replaces the old one, empty values are ignored), or the error is kept.
   * Either way the row is marked done, so it is not opened again. Any member may save (like saveRows).
   */
  async saveDetail(organizationId: string, input: SaveDetailInput) {
    const dataset = await this.find(organizationId, input.key);
    if (!Array.isArray(input.items) || !input.items.length)
      throw new BadRequestException('items: give at least one detail result');
    if (input.items.length > MAX_DETAIL_PER_SAVE)
      throw new BadRequestException(
        `items: at most ${MAX_DETAIL_PER_SAVE} in one call`,
      );
    const items = input.items
      .filter((x): x is Record<string, unknown> => !!x && typeof x === 'object')
      .map((x) => ({
        rowKey: clean(x.rowKey, 64),
        url: cleanDetailUrl(x.url),
        values: x.values,
        error: clean(x.error, 120),
      }))
      .filter((x) => x.rowKey);
    const found = items.length
      ? await this.db
          .select({
            id: captureDatasetRows.id,
            rowKey: captureDatasetRows.rowKey,
            data: captureDatasetRows.data,
            detailUrl: captureDatasetRows.detailUrl,
          })
          .from(captureDatasetRows)
          .where(
            and(
              eq(captureDatasetRows.datasetId, dataset.id),
              inArray(
                captureDatasetRows.rowKey,
                items.map((x) => x.rowKey),
              ),
            ),
          )
      : [];
    const byKey = new Map(found.map((r) => [r.rowKey, r]));
    let merged = 0;
    let failed = 0;
    let notFound = input.items.length - items.length;
    const newColumns = new Set<string>();
    for (const item of items) {
      const row = byKey.get(item.rowKey);
      if (!row) {
        notFound++;
        continue;
      }
      const m = mergeDetail(row.data, item.values);
      // Values that are the same as the row's (a second read) still count as read.
      const hasValues = mergeDetail({}, item.values).added.length > 0;
      if (hasValues) merged++;
      else failed++;
      for (const c of m.added) newColumns.add(c);
      await this.db
        .update(captureDatasetRows)
        .set({
          ...(m.changed ? { data: m.data } : {}),
          detailAt: new Date(),
          detailError: hasValues
            ? null
            : item.error || 'Nothing was found on the detail page',
          ...(!row.detailUrl && item.url ? { detailUrl: item.url } : {}),
          updatedAt: new Date(),
        })
        .where(eq(captureDatasetRows.id, row.id));
    }
    const columns = [...new Set([...(dataset.columns ?? []), ...newColumns])];
    await this.db
      .update(captureDatasets)
      .set({ columns, updatedAt: new Date() })
      .where(eq(captureDatasets.id, dataset.id));
    void this.domainEvents?.captureRowsSaved({ organizationId, datasetKey: dataset.key, kind: 'detail', count: merged, site: dataset.site ?? null });
    return {
      key: dataset.key,
      merged,
      failed,
      /** Items whose rowKey is not a row of this data set. */
      notFound,
      /** Rows of this data set still waiting for their detail page. */
      stillNeeded: await this.waitingForDetail(dataset.id),
      columns,
    };
  }

  /**
   * Merges values into rows by row id (the browser phone lookup, WS8): `data = data || values`, new
   * columns are added to the data set. Never touches detail_at / detail_error (the detail step is
   * separate). Values are cleaned strings; keys must be valid column names. Returns rows changed.
   */
  async mergeValues(
    organizationId: string,
    datasetId: string,
    items: { rowId: string; values: Record<string, unknown> }[],
  ): Promise<{ merged: number; columns: string[] }> {
    const [dataset] = await this.db
      .select({ id: captureDatasets.id, columns: captureDatasets.columns })
      .from(captureDatasets)
      .where(
        and(
          eq(captureDatasets.organizationId, organizationId),
          eq(captureDatasets.id, datasetId),
        ),
      )
      .limit(1);
    if (!dataset) throw new NotFoundException('That data set was not found.');
    let merged = 0;
    const newColumns = new Set<string>();
    for (const item of (items ?? []).slice(0, MAX_DETAIL_PER_SAVE)) {
      const values: Record<string, string> = {};
      for (const [k, v] of Object.entries(item?.values ?? {})) {
        if (!COLUMN_RE.test(k)) continue;
        values[k] = clean(v, 2000);
        newColumns.add(k);
      }
      if (!item?.rowId || !Object.keys(values).length) continue;
      const rows = await this.db
        .update(captureDatasetRows)
        .set({
          data: sql`${captureDatasetRows.data} || ${JSON.stringify(values)}::jsonb`,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(captureDatasetRows.id, item.rowId),
            eq(captureDatasetRows.datasetId, dataset.id),
            eq(captureDatasetRows.organizationId, organizationId),
          ),
        )
        .returning({ id: captureDatasetRows.id });
      merged += rows.length;
    }
    const columns = [...new Set([...(dataset.columns ?? []), ...newColumns])];
    if (columns.length !== (dataset.columns ?? []).length)
      await this.db
        .update(captureDatasets)
        .set({ columns, updatedAt: new Date() })
        .where(eq(captureDatasets.id, dataset.id));
    return { merged, columns };
  }

  async list(organizationId: string) {
    const items = await this.db
      .select({
        key: captureDatasets.key,
        label: captureDatasets.label,
        site: captureDatasets.site,
        columns: captureDatasets.columns,
        rowCount: captureDatasets.rowCount,
        lastUrl: captureDatasets.lastUrl,
        updatedAt: captureDatasets.updatedAt,
        createdAt: captureDatasets.createdAt,
        imported: sql<number>`(select count(*)::int from capture_dataset_rows r where r.dataset_id = ${sql.raw('"capture_datasets"."id"')} and r.lead_id is not null)`,
        id: captureDatasets.id,
      })
      .from(captureDatasets)
      .where(eq(captureDatasets.organizationId, organizationId))
      .orderBy(desc(captureDatasets.updatedAt));
    const withStats = await Promise.all(
      items.map(async ({ id, ...d }, i) => {
        const suggest = suggestColumns(d.columns);
        // The newest 50 data sets get their counts; older ones only the suggestion.
        return { ...d, suggest, ...(i < 50 ? { phoneStats: await this.phoneStats(id, suggest.phoneColumn) } : {}) };
      }),
    );
    return { items: withStats };
  }

  /** Phone counts of a whole data set: the phone column (the suggested one and the lookup's "phone"), lookups tried, rows imported. */
  private async phoneStats(datasetId: string, phoneColumn: string | null): Promise<DatasetPhoneStats> {
    const d = captureDatasetRows.data;
    const digits =
      phoneColumn && phoneColumn !== 'phone'
        ? sql`greatest(length(regexp_replace(coalesce(${d}->>${phoneColumn}, ''), '[^0-9]', '', 'g')), length(regexp_replace(coalesce(${d}->>'phone', ''), '[^0-9]', '', 'g')))`
        : sql`length(regexp_replace(coalesce(${d}->>'phone', ''), '[^0-9]', '', 'g'))`;
    const [r] = await this.db
      .select({
        rows: sql<number>`count(*)::int`,
        withPhone: sql<number>`(count(*) filter (where ${digits} >= 7))::int`,
        lookedUp: sql<number>`(count(*) filter (where ${d}->>'phone_lookup' is not null))::int`,
        notFound: sql<number>`(count(*) filter (where ${d}->>'phone_lookup' in ('not_found', 'failed')))::int`,
        imported: sql<number>`(count(*) filter (where ${captureDatasetRows.leadId} is not null))::int`,
      })
      .from(captureDatasetRows)
      .where(eq(captureDatasetRows.datasetId, datasetId));
    const rows = Number(r?.rows ?? 0);
    const withPhone = Number(r?.withPhone ?? 0);
    return {
      rows,
      withPhone,
      withoutPhone: rows - withPhone,
      lookedUp: Number(r?.lookedUp ?? 0),
      notFound: Number(r?.notFound ?? 0),
      imported: Number(r?.imported ?? 0),
    };
  }

  /** Rows of one data set, newest first, with an optional search over every column. */
  async get(
    organizationId: string,
    key: string,
    opts: {
      search?: string;
      offset?: number;
      limit?: number;
      all?: boolean;
    } = {},
  ) {
    const dataset = await this.find(organizationId, key);
    const limit = opts.all
      ? 100_000
      : Math.min(Math.max(Number(opts.limit) || 50, 1), 200);
    const offset = Math.max(Number(opts.offset) || 0, 0);
    const search = clean(opts.search, 100);
    const where = and(
      eq(captureDatasetRows.datasetId, dataset.id),
      search
        ? // Values only: a term that is also a column name must not match every row.
          sql`exists (select 1 from jsonb_each_text(${captureDatasetRows.data}) kv where kv.value ilike ${`%${search.replace(/[%_\\]/g, '\\$&')}%`})`
        : undefined,
    );
    const suggest = suggestColumns(dataset.columns);
    const [rows, [{ n }], waitingForDetail, phoneStats] = await Promise.all([
      this.db
        .select({
          data: captureDatasetRows.data,
          leadId: captureDatasetRows.leadId,
          detailAt: captureDatasetRows.detailAt,
          detailError: captureDatasetRows.detailError,
          createdAt: captureDatasetRows.createdAt,
        })
        .from(captureDatasetRows)
        .where(where)
        .orderBy(asc(captureDatasetRows.seq))
        .limit(limit)
        .offset(offset),
      this.db
        .select({ n: sql<number>`count(*)::int` })
        .from(captureDatasetRows)
        .where(where),
      this.waitingForDetail(dataset.id),
      this.phoneStats(dataset.id, suggest.phoneColumn),
    ]);
    return {
      key: dataset.key,
      label: dataset.label,
      site: dataset.site,
      columns: dataset.columns,
      total: Number(n),
      offset,
      /** Rows of the whole data set whose detail page is not read yet. */
      waitingForDetail,
      /** Phone counts of the whole data set (not only this page or search). */
      phoneStats,
      /** The columns that look like the name, city and phone (null when none fits). */
      suggest,
      rows: rows.map((r) => ({
        ...r.data,
        _leadId: r.leadId ?? undefined,
        _detailAt: r.detailAt ?? undefined,
        _detailError: r.detailError ?? undefined,
      })),
    };
  }

  /** The whole data set as CSV text (columns in saved order). */
  async csv(organizationId: string, key: string) {
    const d = await this.get(organizationId, key, { all: true });
    const esc = (v: string | undefined) => {
      const s = v ?? '';
      return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const lines = [d.columns.map(esc).join(',')];
    for (const r of d.rows)
      lines.push(
        d.columns
          .map((c) => esc((r as Record<string, string | undefined>)[c]))
          .join(','),
      );
    return { fileName: `${d.key}.csv`, csv: lines.join('\n') };
  }

  async remove(organizationId: string, role: string, key: string) {
    this.assertManager(role);
    const d = await this.find(organizationId, key);
    await this.db.delete(captureDatasets).where(eq(captureDatasets.id, d.id));
    return this.list(organizationId);
  }

  /**
   * Turns rows that have a phone into leads (normal lead import: dedupe by phone, routing, tags).
   * dryRun shows what would happen without saving. Rows already imported are skipped.
   */
  async importToLeads(
    organizationId: string,
    userId: string,
    role: string,
    input: ImportInput,
  ) {
    this.assertManager(role);
    const d = await this.find(organizationId, input.key);
    const mapping: Partial<Record<LeadField, string>> = {};
    for (const f of DATASET_LEAD_FIELDS) {
      const col = clean(input.mapping?.[f], 40);
      if (!col) continue;
      if (!d.columns.includes(col))
        throw new BadRequestException(
          `mapping.${f}: "${col}" is not a column of this data set (${d.columns.join(', ')})`,
        );
      mapping[f] = col;
    }
    if (!mapping.phone) {
      throw new BadRequestException(
        'mapping.phone is required: a lead needs a phone. Rows without a phone stay in the data set.',
      );
    }
    const extra = (input.extraColumns ?? [])
      .map((c) => clean(c, 40))
      .filter((c) => d.columns.includes(c));
    const limit = Math.min(
      Math.max(Number(input.limit) || MAX_IMPORT, 1),
      MAX_IMPORT,
    );

    const candidates = await this.db
      .select({ id: captureDatasetRows.id, data: captureDatasetRows.data })
      .from(captureDatasetRows)
      .where(
        and(
          eq(captureDatasetRows.datasetId, d.id),
          isNull(captureDatasetRows.leadId),
        ),
      )
      .orderBy(asc(captureDatasetRows.seq))
      .limit(20_000);
    const withPhone = candidates
      .filter(
        (r) => (r.data[mapping.phone!] ?? '').replace(/\D/g, '').length >= 7,
      )
      .slice(0, limit);
    const noPhone =
      candidates.length -
      candidates.filter(
        (r) => (r.data[mapping.phone!] ?? '').replace(/\D/g, '').length >= 7,
      ).length;
    if (!withPhone.length) {
      return {
        dryRun: !!input.dryRun,
        toImport: 0,
        withoutPhone: noPhone,
        message:
          'No row of this data set that is not imported yet has a phone.',
      };
    }

    const tags = [
      ...new Set([
        `Source: ${d.label}`,
        ...(input.tags ?? []).map((t) => clean(t, 60)).filter(Boolean),
      ]),
    ].slice(0, 10);
    const leadRows = withPhone.map((r) => {
      const row: Record<string, unknown> = {};
      for (const [f, col] of Object.entries(mapping)) {
        const v = clean(r.data[col], f === 'product' ? 2000 : 255);
        if (v) row[f] = v;
      }
      if (extra.length) {
        const extraFields: Record<string, string> = {};
        for (const c of extra)
          if (r.data[c]) extraFields[c] = clean(r.data[c], 500);
        if (Object.keys(extraFields).length) row.extraFields = extraFields;
      }
      return row;
    });

    const result = (await this.leads().importLeads(
      organizationId,
      userId,
      {
        rows: leadRows,
        source: 'web_capture',
        tags,
        dryRun: !!input.dryRun,
        skipDuplicates: true,
      } as never,
      { userId, role }, // RequestScope: the importer's own reach
    )) as Record<string, unknown>;

    if (!input.dryRun) {
      // Leads this import created came from a listed / scraped page: not opted in (WS2 send guard:
      // one approved intro template, nothing else until they write). Existing leads keep their value.
      const created = (
        Array.isArray((result as { createdLeadIds?: unknown }).createdLeadIds)
          ? ((result as { createdLeadIds: unknown[] })
              .createdLeadIds as string[])
          : []
      ).filter((id) => typeof id === 'string');
      if (created.length)
        await this.db
          .update(leads)
          .set({ optinStatus: 'none' })
          .where(
            and(
              eq(leads.organizationId, organizationId),
              inArray(leads.id, created),
              isNull(leads.optinStatus),
            ),
          );
    }
    if (!input.dryRun) {
      // Link each row to its lead using the importer's own answer: a duplicate names its lead, a new
      // row's phone is the importer's normalised phone (so "0141-…" or two numbers in one cell do
      // not match an unrelated lead). Invalid rows stay unlinked.
      const preview = (
        Array.isArray(result.preview) ? result.preview : []
      ) as Array<{
        index: number;
        phone?: string;
        status?: string;
        existingLeadId?: string;
      }>;
      const linkTo = new Map<number, string>();
      const byPhone = new Map<string, number[]>();
      for (const p of preview) {
        if (!withPhone[p.index]) continue;
        if (p.existingLeadId) linkTo.set(p.index, p.existingLeadId);
        else if (
          p.phone &&
          p.status !== 'invalid' &&
          p.status !== 'duplicate_in_file'
        ) {
          const digits = p.phone.replace(/\D/g, '');
          byPhone.set(digits, [...(byPhone.get(digits) ?? []), p.index]);
        }
      }
      if (byPhone.size) {
        const digitsExpr = sql<string>`regexp_replace(${leads.phone}, '\\D', '', 'g')`;
        const found = await this.db
          .select({ id: leads.id, digits: digitsExpr })
          .from(leads)
          .where(
            and(
              eq(leads.organizationId, organizationId),
              isNull(leads.deletedAt),
              inArray(digitsExpr, [...byPhone.keys()]),
            ),
          );
        for (const l of found)
          for (const idx of byPhone.get(l.digits) ?? []) linkTo.set(idx, l.id);
      }
      for (const [idx, leadId] of linkTo)
        await this.db
          .update(captureDatasetRows)
          .set({ leadId, updatedAt: new Date() })
          .where(eq(captureDatasetRows.id, withPhone[idx].id));
    }
    if (!input.dryRun)
      void this.domainEvents?.captureRowsSaved({ organizationId, datasetKey: d.key, kind: 'import', count: withPhone.length, site: d.site ?? null, userId });
    return {
      dryRun: !!input.dryRun,
      toImport: withPhone.length,
      withoutPhone: noPhone,
      tags,
      result,
    };
  }
}
