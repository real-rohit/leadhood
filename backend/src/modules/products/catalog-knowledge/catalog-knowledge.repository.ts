import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  catalogFitRules,
  catalogKnowledgeAliases,
  catalogKnowledgeAudit,
  catalogKnowledgeEntries,
  type CatalogFitRuleRow,
  type CatalogKnowledgeAliasRow,
  type CatalogKnowledgeEntryRow,
  type CatalogKnowledgeStatus,
} from '../../../core/database/schema/catalog_knowledge.js';
import { productCategories } from '../../../core/database/schema/products.js';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type ItemKind = 'entry' | 'alias' | 'fit_rule';

export const TABLES = {
  entry: catalogKnowledgeEntries,
  alias: catalogKnowledgeAliases,
  fit_rule: catalogFitRules,
} as const;

export type RowOf<K extends ItemKind> = K extends 'entry'
  ? CatalogKnowledgeEntryRow
  : K extends 'alias'
    ? CatalogKnowledgeAliasRow
    : CatalogFitRuleRow;

export interface AuditInput {
  itemKind: ItemKind;
  itemId: string;
  action: string;
  actorId: string | null;
  via: string;
  before?: unknown;
  after?: unknown;
}

export interface LiveProduct {
  id: string;
  name: string;
  varietyKey: string | null;
}

export interface MissGroup {
  nameKey: string;
  name: string;
  asks: number;
  customers: number;
  lastAsked: string;
  queries: string[];
}

export const isUuid = (v: unknown): v is string =>
  typeof v === 'string' && UUID_RE.test(v);

/**
 * All reads and writes of the catalog knowledge tables. Every call runs in a transaction that first
 * sets `app.current_org_id` (the row-level security policy of migration 0455), and every query also
 * filters by organization_id, so isolation holds twice: in the query and in the database.
 */
@Injectable()
export class CatalogKnowledgeRepository {
  constructor(private readonly database: DatabaseService) {}

  /** Runs fn with the org set for RLS. Exposed for the tenant-isolation test. */
  async withOrg<T>(
    organizationId: string,
    fn: (tx: any) => Promise<T>,
  ): Promise<T> {
    if (!isUuid(organizationId))
      throw new Error('organizationId must be a uuid');
    return this.database.db.transaction(async (tx: any) => {
      await tx.execute(
        sql`select set_config('app.current_org_id', ${organizationId}, true)`,
      );
      return fn(tx);
    });
  }

  list<K extends ItemKind>(
    organizationId: string,
    kind: K,
    status?: CatalogKnowledgeStatus,
  ): Promise<RowOf<K>[]> {
    const t: any = TABLES[kind];
    return this.withOrg(organizationId, (tx) =>
      tx
        .select()
        .from(t)
        .where(
          and(
            eq(t.organizationId, organizationId),
            status ? eq(t.status, status) : undefined,
          ),
        )
        .orderBy(asc(t.status), desc(t.updatedAt)),
    );
  }

  get<K extends ItemKind>(
    organizationId: string,
    kind: K,
    id: string,
  ): Promise<RowOf<K> | null> {
    if (!isUuid(id)) return Promise.resolve(null);
    const t: any = TABLES[kind];
    return this.withOrg(organizationId, async (tx) => {
      const [row] = await tx
        .select()
        .from(t)
        .where(and(eq(t.id, id), eq(t.organizationId, organizationId)))
        .limit(1);
      return row ?? null;
    });
  }

  /** Insert + audit in one transaction. */
  insert<K extends ItemKind>(
    organizationId: string,
    kind: K,
    values: Record<string, unknown>,
    audit: Omit<AuditInput, 'itemKind' | 'itemId' | 'action'>,
  ): Promise<RowOf<K>> {
    const t: any = TABLES[kind];
    return this.withOrg(organizationId, async (tx) => {
      const [row] = await tx
        .insert(t)
        .values({ ...values, organizationId })
        .returning();
      await this.audit(tx, organizationId, {
        ...audit,
        itemKind: kind,
        itemId: row.id,
        action: 'create',
        after: row,
      });
      return row;
    });
  }

  /** Update + audit (with before and after) in one transaction. Null when not found in this org. */
  update<K extends ItemKind>(
    organizationId: string,
    kind: K,
    id: string,
    patch: Record<string, unknown>,
    audit: Omit<AuditInput, 'itemKind' | 'itemId' | 'before' | 'after'>,
  ): Promise<RowOf<K> | null> {
    if (!isUuid(id)) return Promise.resolve(null);
    const t: any = TABLES[kind];
    return this.withOrg(organizationId, async (tx) => {
      const where = and(eq(t.id, id), eq(t.organizationId, organizationId));
      const [before] = await tx.select().from(t).where(where).limit(1);
      if (!before) return null;
      const [row] = await tx
        .update(t)
        .set({ ...patch, updatedAt: new Date() })
        .where(where)
        .returning();
      await this.audit(tx, organizationId, {
        ...audit,
        itemKind: kind,
        itemId: id,
        before,
        after: row,
      });
      return row;
    });
  }

  remove(
    organizationId: string,
    kind: ItemKind,
    id: string,
    audit: Omit<AuditInput, 'itemKind' | 'itemId' | 'action'>,
  ): Promise<boolean> {
    if (!isUuid(id)) return Promise.resolve(false);
    const t: any = TABLES[kind];
    return this.withOrg(organizationId, async (tx) => {
      const where = and(eq(t.id, id), eq(t.organizationId, organizationId));
      const [before] = await tx.select().from(t).where(where).limit(1);
      if (!before) return false;
      await tx.delete(t).where(where);
      await this.audit(tx, organizationId, {
        ...audit,
        itemKind: kind,
        itemId: id,
        action: 'delete',
        before,
      });
      return true;
    });
  }

  private async audit(tx: any, organizationId: string, a: AuditInput) {
    await tx.insert(catalogKnowledgeAudit).values({
      organizationId,
      itemKind: a.itemKind,
      itemId: a.itemId,
      action: a.action,
      actorId: a.actorId,
      via: a.via,
      before: a.before ?? null,
      after: a.after ?? null,
    });
  }

  history(organizationId: string, kind: ItemKind, id: string) {
    if (!isUuid(id)) return Promise.resolve([]);
    return this.withOrg(organizationId, (tx) =>
      tx
        .select()
        .from(catalogKnowledgeAudit)
        .where(
          and(
            eq(catalogKnowledgeAudit.organizationId, organizationId),
            eq(catalogKnowledgeAudit.itemKind, kind),
            eq(catalogKnowledgeAudit.itemId, id),
          ),
        )
        .orderBy(desc(catalogKnowledgeAudit.createdAt))
        .limit(50),
    );
  }

  /** Approved entries and aliases only: the only rows the AI lookup ever sees. */
  approvedIndex(organizationId: string): Promise<{
    entries: CatalogKnowledgeEntryRow[];
    aliases: CatalogKnowledgeAliasRow[];
  }> {
    return this.withOrg(organizationId, async (tx) => {
      const entries = await tx
        .select()
        .from(catalogKnowledgeEntries)
        .where(
          and(
            eq(catalogKnowledgeEntries.organizationId, organizationId),
            eq(catalogKnowledgeEntries.status, 'approved'),
          ),
        );
      const aliases = await tx
        .select()
        .from(catalogKnowledgeAliases)
        .where(
          and(
            eq(catalogKnowledgeAliases.organizationId, organizationId),
            eq(catalogKnowledgeAliases.status, 'approved'),
          ),
        );
      return { entries, aliases };
    });
  }

  /** Same shape, every standing except rejected (the owner's "test with drafts" preview). */
  previewIndex(organizationId: string) {
    return this.withOrg(organizationId, async (tx) => {
      const entries = await tx
        .select()
        .from(catalogKnowledgeEntries)
        .where(
          and(
            eq(catalogKnowledgeEntries.organizationId, organizationId),
            inArray(catalogKnowledgeEntries.status, ['approved', 'draft']),
          ),
        );
      const aliases = await tx
        .select()
        .from(catalogKnowledgeAliases)
        .where(
          and(
            eq(catalogKnowledgeAliases.organizationId, organizationId),
            inArray(catalogKnowledgeAliases.status, ['approved', 'draft']),
          ),
        );
      return {
        entries: entries as CatalogKnowledgeEntryRow[],
        aliases: aliases as CatalogKnowledgeAliasRow[],
      };
    });
  }

  /** Live (not deleted, active) products of this org among the ids. */
  liveProducts(organizationId: string, ids: string[]): Promise<LiveProduct[]> {
    const clean = [...new Set(ids.filter(isUuid))];
    if (!clean.length) return Promise.resolve([]);
    return this.withOrg(organizationId, async (tx) => {
      const rows = await tx.execute(sql`
        SELECT id, name, variety_key FROM products
        WHERE organization_id = ${organizationId} AND deleted_at IS NULL AND is_active
          AND id = ANY(${`{${clean.join(',')}}`}::uuid[])`);
      return (rows as any[]).map((r) => ({
        id: r.id,
        name: r.name,
        varietyKey: r.variety_key ?? null,
      }));
    });
  }

  /** Live products of one variety (products.variety_key, generated column). */
  varietyProducts(
    organizationId: string,
    varietyKey: string,
    limit = 10,
  ): Promise<LiveProduct[]> {
    return this.withOrg(organizationId, async (tx) => {
      const rows = await tx.execute(sql`
        SELECT id, name, variety_key FROM products
        WHERE organization_id = ${organizationId} AND deleted_at IS NULL AND is_active
          AND variety_key = ${varietyKey}
        ORDER BY name LIMIT ${limit}`);
      return (rows as any[]).map((r) => ({
        id: r.id,
        name: r.name,
        varietyKey: r.variety_key ?? null,
      }));
    });
  }

  /** Products for the owner's picker: name search over live products. */
  searchProducts(
    organizationId: string,
    q: string,
    limit = 20,
  ): Promise<LiveProduct[]> {
    const like = `%${q.replace(/[%_\\]/g, '')}%`;
    return this.withOrg(organizationId, async (tx) => {
      const rows = await tx.execute(sql`
        SELECT id, name, variety_key FROM products
        WHERE organization_id = ${organizationId} AND deleted_at IS NULL AND is_active
          AND (${q} = '' OR name ILIKE ${like})
        ORDER BY name LIMIT ${limit}`);
      return (rows as any[]).map((r) => ({
        id: r.id,
        name: r.name,
        varietyKey: r.variety_key ?? null,
      }));
    });
  }

  category(organizationId: string, id: string) {
    if (!isUuid(id)) return Promise.resolve(null);
    return this.withOrg(organizationId, async (tx) => {
      const [row] = await tx
        .select({ id: productCategories.id, name: productCategories.name })
        .from(productCategories)
        .where(
          and(
            eq(productCategories.id, id),
            eq(productCategories.organizationId, organizationId),
            isNull(productCategories.deletedAt),
          ),
        )
        .limit(1);
      return (row as { id: string; name: string } | undefined) ?? null;
    });
  }

  /** Does this product belong to the org (and is it live)? */
  async productInOrg(organizationId: string, id: string): Promise<boolean> {
    return (await this.liveProducts(organizationId, [id])).length > 0;
  }

  /** Names customers asked for that the catalog lacks, grouped, last `days` days, not ignored. */
  missGroups(organizationId: string, days: number): Promise<MissGroup[]> {
    return this.withOrg(organizationId, async (tx) => {
      const rows = await tx.execute(sql`
        SELECT m.name_key,
          (array_agg(m.name ORDER BY m.created_at DESC))[1] AS name,
          count(*)::int AS asks,
          count(DISTINCT m.conversation_id)::int AS customers,
          max(m.created_at) AS last_asked,
          (array_agg(DISTINCT m.query))[1:5] AS queries
        FROM product_demand_misses m
        WHERE m.organization_id = ${organizationId}
          AND m.created_at > now() - make_interval(days => ${days})
          AND NOT EXISTS (SELECT 1 FROM product_demand_ignores i
            WHERE i.organization_id = m.organization_id AND i.name_key = m.name_key)
        GROUP BY m.name_key
        ORDER BY count(DISTINCT m.conversation_id) DESC, count(*) DESC`);
      return (rows as any[]).map((r) => ({
        nameKey: r.name_key,
        name: r.name,
        asks: r.asks,
        customers: r.customers,
        lastAsked: new Date(r.last_asked).toISOString(),
        queries: r.queries || [],
      }));
    });
  }

  /** Orgs with logged misses in the window (for the refresh job). */
  async orgsWithMisses(days: number): Promise<string[]> {
    const rows = (await this.database.db.execute(sql`
      SELECT DISTINCT organization_id FROM product_demand_misses
      WHERE created_at > now() - make_interval(days => ${days})`)) as any[];
    return rows.map((r) => r.organization_id);
  }

  counts(
    organizationId: string,
  ): Promise<
    Array<{ kind: ItemKind; status: CatalogKnowledgeStatus; n: number }>
  > {
    return this.withOrg(organizationId, async (tx) => {
      const rows = await tx.execute(sql`
        SELECT 'entry' AS kind, status, count(*)::int AS n FROM catalog_knowledge_entries
          WHERE organization_id = ${organizationId} GROUP BY status
        UNION ALL
        SELECT 'alias', status, count(*)::int FROM catalog_knowledge_aliases
          WHERE organization_id = ${organizationId} GROUP BY status
        UNION ALL
        SELECT 'fit_rule', status, count(*)::int FROM catalog_fit_rules
          WHERE organization_id = ${organizationId} GROUP BY status`);
      return rows;
    });
  }
}
