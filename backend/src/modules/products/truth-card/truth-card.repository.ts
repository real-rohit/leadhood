import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  productAttributeDefs,
  productTruthCards,
  productTruthJobs,
  productTruthValues,
  type ProductAttributeDefRow,
  type ProductTruthCardRow,
  type ProductTruthJobRow,
  type ProductTruthValueRow,
} from '../../../core/database/schema/product_truth.js';
import {
  productCategories,
  products,
} from '../../../core/database/schema/products.js';
import { users } from '../../../core/database/schema/users.js';
import type { StoredFact } from './truth-card.types.js';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (s: unknown): s is string =>
  typeof s === 'string' && UUID_RE.test(s);

export type ProductLite = {
  id: string;
  name: string;
  categoryId: string | null;
  categoryName: string | null;
  images: string[];
  metadata: Record<string, unknown>;
  basePrice: string | null;
  currency: string | null;
  unit: string | null;
  description: string | null;
};

export type TruthFilter = {
  /** facet key → one value or any of several values (e.g. stone_type: ["marble", "onyx"]). */
  facets?: Record<string, string | string[] | boolean>;
  priceMax?: number;
  priceMin?: number;
  /** Include price-on-request lots when a price range is given (default false). */
  includePriceOnRequest?: boolean;
  inStock?: boolean;
  /** measure key → { min?, max? } (thickness_mm, pieces…). */
  measures?: Record<string, { min?: number; max?: number }>;
  categoryId?: string;
  limit?: number;
};

/**
 * All reads and writes of the truth-card tables. Every call runs in a transaction that first sets
 * `app.current_org_id` (row-level security of migration 0457), and every query also filters by
 * organization_id, so isolation holds twice: in the query and in the database.
 */
@Injectable()
export class TruthCardRepository {
  constructor(private readonly database: DatabaseService) {}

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

  // ── attribute definitions ────────────────────────────────────────────

  listDefs(
    organizationId: string,
    opts: { includeInactive?: boolean } = {},
  ): Promise<ProductAttributeDefRow[]> {
    return this.withOrg(organizationId, (tx) =>
      tx
        .select()
        .from(productAttributeDefs)
        .where(
          and(
            eq(productAttributeDefs.organizationId, organizationId),
            opts.includeInactive
              ? undefined
              : eq(productAttributeDefs.isActive, true),
          ),
        )
        .orderBy(asc(productAttributeDefs.sortOrder)),
    );
  }

  /** Adds missing definitions (same org, category and key = kept as is). Returns how many were added. */
  insertDefsIfMissing(
    organizationId: string,
    rows: Array<Omit<typeof productAttributeDefs.$inferInsert, 'organizationId'>>,
  ): Promise<number> {
    if (!rows.length) return Promise.resolve(0);
    return this.withOrg(organizationId, async (tx) => {
      const out = await tx
        .insert(productAttributeDefs)
        .values(rows.map((r) => ({ ...r, organizationId })))
        .onConflictDoNothing()
        .returning({ id: productAttributeDefs.id });
      return out.length;
    });
  }

  updateDef(
    organizationId: string,
    id: string,
    patch: Partial<typeof productAttributeDefs.$inferInsert>,
  ): Promise<ProductAttributeDefRow | null> {
    return this.withOrg(organizationId, async (tx) => {
      const [row] = await tx
        .update(productAttributeDefs)
        .set({ ...patch, updatedAt: new Date() })
        .where(
          and(
            eq(productAttributeDefs.id, id),
            eq(productAttributeDefs.organizationId, organizationId),
          ),
        )
        .returning();
      return row ?? null;
    });
  }

  // ── products (read-only here) ────────────────────────────────────────

  loadProducts(
    organizationId: string,
    opts: { ids?: string[]; categoryId?: string; activeOnly?: boolean } = {},
  ): Promise<ProductLite[]> {
    return this.withOrg(organizationId, async (tx) => {
      const rows = await tx
        .select({
          id: products.id,
          name: products.name,
          categoryId: products.categoryId,
          categoryName: productCategories.name,
          images: products.images,
          metadata: products.metadata,
          basePrice: products.basePrice,
          currency: products.currency,
          unit: products.unit,
          description: products.description,
        })
        .from(products)
        .leftJoin(
          productCategories,
          eq(productCategories.id, products.categoryId),
        )
        .where(
          and(
            eq(products.organizationId, organizationId),
            isNull(products.deletedAt),
            opts.activeOnly === false ? undefined : eq(products.isActive, true),
            opts.ids?.length ? inArray(products.id, opts.ids) : undefined,
            opts.categoryId ? eq(products.categoryId, opts.categoryId) : undefined,
          ),
        )
        .orderBy(asc(products.id));
      return rows.map((r: any) => ({
        ...r,
        images: Array.isArray(r.images) ? r.images.filter((u: unknown) => typeof u === 'string') : [],
        metadata: (r.metadata as Record<string, unknown>) || {},
      }));
    });
  }

  categoryNames(organizationId: string): Promise<string[]> {
    return this.withOrg(organizationId, async (tx) => {
      const rows = await tx
        .select({ name: productCategories.name })
        .from(productCategories)
        .where(eq(productCategories.organizationId, organizationId));
      return rows.map((r: any) => r.name as string);
    });
  }

  // ── cards and values ─────────────────────────────────────────────────

  getCards(
    organizationId: string,
    productIds?: string[],
  ): Promise<ProductTruthCardRow[]> {
    return this.withOrg(organizationId, (tx) =>
      tx
        .select()
        .from(productTruthCards)
        .where(
          and(
            eq(productTruthCards.organizationId, organizationId),
            productIds ? inArray(productTruthCards.productId, productIds.length ? productIds : ['00000000-0000-0000-0000-000000000000']) : undefined,
          ),
        ),
    );
  }

  getValues(
    organizationId: string,
    productIds: string[],
  ): Promise<ProductTruthValueRow[]> {
    if (!productIds.length) return Promise.resolve([]);
    return this.withOrg(organizationId, (tx) =>
      tx
        .select()
        .from(productTruthValues)
        .where(
          and(
            eq(productTruthValues.organizationId, organizationId),
            inArray(productTruthValues.productId, productIds),
          ),
        ),
    );
  }

  /** Upserts facts of one product (by product + key). */
  saveFacts(
    organizationId: string,
    productId: string,
    facts: StoredFact[],
  ): Promise<void> {
    if (!facts.length) return Promise.resolve();
    const now = new Date();
    return this.withOrg(organizationId, async (tx) => {
      for (const f of facts) {
        const row = {
          organizationId,
          productId,
          attrKey: f.attrKey,
          value: f.value ?? null,
          standing: f.standing,
          confidence: f.confidence,
          sourceDetail: f.sourceDetail ?? null,
          aiValue: f.aiValue ?? null,
          aiConfidence: f.aiConfidence ?? null,
          suggestedValue: f.suggestedValue ?? null,
          suggestedById: f.suggestedById ?? null,
          suggestionNote: f.suggestionNote ?? null,
          reviewStatus: f.reviewStatus,
          reviewReason: f.reviewReason ?? null,
          setById: f.setById ?? null,
          confirmedById: f.confirmedById ?? null,
          confirmedAt: f.confirmedAt ?? null,
          setAt: now,
          updatedAt: now,
        };
        // jsonb columns: pass JSON through sql so strings stay strings (not re-encoded).
        const json = (v: unknown) => (v === null || v === undefined ? null : sql`${JSON.stringify(v)}::jsonb`);
        const values = {
          ...row,
          value: json(row.value),
          aiValue: json(row.aiValue),
          suggestedValue: json(row.suggestedValue),
        };
        await tx
          .insert(productTruthValues)
          .values(values)
          .onConflictDoUpdate({
            target: [productTruthValues.productId, productTruthValues.attrKey],
            set: { ...values, organizationId: undefined, productId: undefined, attrKey: undefined } as any,
            where: eq(productTruthValues.organizationId, organizationId),
          });
      }
    });
  }

  upsertCard(
    organizationId: string,
    productId: string,
    patch: Partial<typeof productTruthCards.$inferInsert>,
  ): Promise<void> {
    const now = new Date();
    const json = (v: unknown) => (v === undefined ? undefined : sql`${JSON.stringify(v)}::jsonb`);
    const values: any = {
      ...patch,
      facets: json(patch.facets),
      measures: json(patch.measures),
      photoKinds: json(patch.photoKinds),
      updatedAt: now,
    };
    for (const k of Object.keys(values)) if (values[k] === undefined) delete values[k];
    return this.withOrg(organizationId, async (tx) => {
      await tx
        .insert(productTruthCards)
        .values({ ...values, organizationId, productId })
        .onConflictDoUpdate({
          target: productTruthCards.productId,
          set: values,
          where: eq(productTruthCards.organizationId, organizationId),
        });
    });
  }

  /** Values waiting for a person, newest first, with the product's name and first photo. */
  reviewQueue(
    organizationId: string,
    opts: { limit: number; offset: number; reason?: string; attrKey?: string; productId?: string },
  ): Promise<{ total: number; rows: Array<ProductTruthValueRow & { productName: string; productImage: string | null; suggestedByName: string | null }> }> {
    return this.withOrg(organizationId, async (tx) => {
      const where = and(
        eq(productTruthValues.organizationId, organizationId),
        eq(productTruthValues.reviewStatus, 'pending'),
        opts.reason ? eq(productTruthValues.reviewReason, opts.reason as any) : undefined,
        opts.attrKey ? eq(productTruthValues.attrKey, opts.attrKey) : undefined,
        opts.productId ? eq(productTruthValues.productId, opts.productId) : undefined,
        isNull(products.deletedAt),
      );
      const [{ n }] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(productTruthValues)
        .innerJoin(products, eq(products.id, productTruthValues.productId))
        .where(where);
      const rows = await tx
        .select({
          v: productTruthValues,
          productName: products.name,
          images: products.images,
          suggestedByName: users.name,
        })
        .from(productTruthValues)
        .innerJoin(products, eq(products.id, productTruthValues.productId))
        .leftJoin(users, eq(users.id, productTruthValues.suggestedById))
        .where(where)
        .orderBy(desc(productTruthValues.updatedAt), asc(productTruthValues.productId))
        .limit(opts.limit)
        .offset(opts.offset);
      return {
        total: n,
        rows: rows.map((r: any) => ({
          ...r.v,
          productName: r.productName,
          productImage: Array.isArray(r.images) && typeof r.images[0] === 'string' ? r.images[0] : null,
          suggestedByName: r.suggestedByName ?? null,
        })),
      };
    });
  }

  userNames(organizationId: string, ids: string[]): Promise<Map<string, string>> {
    const clean = [...new Set(ids.filter(isUuid))];
    if (!clean.length) return Promise.resolve(new Map());
    return this.withOrg(organizationId, async (tx) => {
      const rows = await tx
        .select({ id: users.id, name: users.name })
        .from(users)
        .where(inArray(users.id, clean));
      return new Map(rows.map((r: any) => [r.id, r.name]));
    });
  }

  /**
   * Hard filters on the card summary (plain SQL; D3 runs these before any similarity). Only
   * active, not deleted products of the org. Returns product ids with their index line.
   */
  filterProducts(
    organizationId: string,
    f: TruthFilter,
  ): Promise<Array<{ productId: string; indexLine: string | null; priceAmount: string | null }>> {
    return this.withOrg(organizationId, async (tx) => {
      const conds: any[] = [
        eq(productTruthCards.organizationId, organizationId),
        eq(products.isActive, true),
        isNull(products.deletedAt),
      ];
      for (const [key, want] of Object.entries(f.facets || {})) {
        if (!/^[a-z0-9_]{1,60}$/.test(key)) continue;
        const list = Array.isArray(want) ? want : [want];
        if (!list.length) continue;
        // Any of the wanted values: the facet equals it, or (multi facets) contains it.
        const ors = list.map((v) =>
          sql`(${productTruthCards.facets} @> ${JSON.stringify({ [key]: v })}::jsonb or ${productTruthCards.facets} @> ${JSON.stringify({ [key]: [v] })}::jsonb)`,
        );
        conds.push(sql`(${sql.join(ors, sql` or `)})`);
      }
      if (f.priceMax !== undefined || f.priceMin !== undefined) {
        const range = and(
          f.priceMax !== undefined ? sql`${productTruthCards.priceAmount} <= ${f.priceMax}` : undefined,
          f.priceMin !== undefined ? sql`${productTruthCards.priceAmount} >= ${f.priceMin}` : undefined,
        );
        conds.push(
          f.includePriceOnRequest
            ? sql`(${range} or ${productTruthCards.priceOnRequest} = true)`
            : range,
        );
      }
      if (f.inStock !== undefined) conds.push(eq(productTruthCards.inStock, f.inStock));
      for (const [key, r] of Object.entries(f.measures || {})) {
        if (!/^[a-z0-9_]{1,60}$/.test(key)) continue;
        const v = sql`(${productTruthCards.measures}->>${key})::numeric`;
        if (r.min !== undefined) conds.push(sql`${v} >= ${r.min}`);
        if (r.max !== undefined) conds.push(sql`${v} <= ${r.max}`);
      }
      if (f.categoryId) conds.push(eq(products.categoryId, f.categoryId));
      const rows = await tx
        .select({
          productId: productTruthCards.productId,
          indexLine: productTruthCards.indexLine,
          priceAmount: productTruthCards.priceAmount,
        })
        .from(productTruthCards)
        .innerJoin(products, eq(products.id, productTruthCards.productId))
        .where(and(...conds))
        .orderBy(asc(products.name))
        .limit(Math.min(500, Math.max(1, f.limit ?? 100)));
      return rows;
    });
  }

  /** Index lines of every active product of the org that has a card. */
  indexLines(organizationId: string): Promise<Array<{ productId: string; indexLine: string | null; status: string }>> {
    return this.withOrg(organizationId, (tx) =>
      tx
        .select({
          productId: productTruthCards.productId,
          indexLine: productTruthCards.indexLine,
          status: productTruthCards.status,
        })
        .from(productTruthCards)
        .innerJoin(products, eq(products.id, productTruthCards.productId))
        .where(
          and(
            eq(productTruthCards.organizationId, organizationId),
            eq(products.isActive, true),
            isNull(products.deletedAt),
          ),
        )
        .orderBy(asc(products.name)),
    );
  }

  cardCounts(organizationId: string): Promise<Record<string, number>> {
    return this.withOrg(organizationId, async (tx) => {
      const rows = await tx
        .select({ status: productTruthCards.status, n: sql<number>`count(*)::int` })
        .from(productTruthCards)
        .innerJoin(products, eq(products.id, productTruthCards.productId))
        .where(and(eq(productTruthCards.organizationId, organizationId), isNull(products.deletedAt), eq(products.isActive, true)))
        .groupBy(productTruthCards.status);
      const [{ pending }] = await tx
        .select({ pending: sql<number>`count(*)::int` })
        .from(productTruthValues)
        .where(and(eq(productTruthValues.organizationId, organizationId), eq(productTruthValues.reviewStatus, 'pending')));
      const out: Record<string, number> = { pendingValues: pending };
      for (const r of rows) out[r.status] = r.n;
      return out;
    });
  }

  // ── extraction jobs ──────────────────────────────────────────────────

  createJob(
    organizationId: string,
    values: Omit<typeof productTruthJobs.$inferInsert, 'organizationId'>,
  ): Promise<ProductTruthJobRow> {
    return this.withOrg(organizationId, async (tx) => {
      const [row] = await tx
        .insert(productTruthJobs)
        .values({
          ...values,
          organizationId,
          pending: sql`${JSON.stringify(values.pending ?? [])}::jsonb`,
          scope: sql`${JSON.stringify(values.scope ?? {})}::jsonb`,
          summary: sql`${JSON.stringify(values.summary ?? {})}::jsonb`,
        })
        .returning();
      return row;
    });
  }

  updateJob(
    organizationId: string,
    id: string,
    patch: Partial<typeof productTruthJobs.$inferInsert>,
  ): Promise<void> {
    const values: any = { ...patch, updatedAt: new Date() };
    for (const k of ['pending', 'summary', 'scope'] as const)
      if (patch[k] !== undefined) values[k] = sql`${JSON.stringify(patch[k])}::jsonb`;
    return this.withOrg(organizationId, async (tx) => {
      await tx
        .update(productTruthJobs)
        .set(values)
        .where(and(eq(productTruthJobs.id, id), eq(productTruthJobs.organizationId, organizationId)));
    });
  }

  getJob(organizationId: string, id: string): Promise<ProductTruthJobRow | null> {
    if (!isUuid(id)) return Promise.resolve(null);
    return this.withOrg(organizationId, async (tx) => {
      const [row] = await tx
        .select()
        .from(productTruthJobs)
        .where(and(eq(productTruthJobs.id, id), eq(productTruthJobs.organizationId, organizationId)))
        .limit(1);
      return row ?? null;
    });
  }

  listJobs(organizationId: string, limit = 10): Promise<ProductTruthJobRow[]> {
    return this.withOrg(organizationId, (tx) =>
      tx
        .select()
        .from(productTruthJobs)
        .where(eq(productTruthJobs.organizationId, organizationId))
        .orderBy(desc(productTruthJobs.createdAt))
        .limit(Math.min(50, Math.max(1, limit))),
    );
  }

  /** Sum of logged AI cost of the truth-card reader for the org since a time (USD). */
  spentSince(organizationId: string, since: Date, operationType: string): Promise<number> {
    return this.withOrg(organizationId, async (tx) => {
      const res: any = await tx.execute(
        sql`select coalesce(sum(nullif(cost_estimate, '')::numeric), 0)::float8 as usd from ai_usage_logs where organization_id = ${organizationId} and operation_type = ${operationType} and created_at >= ${since.toISOString()}::timestamptz`,
      );
      const row = Array.isArray(res) ? res[0] : res?.rows?.[0];
      return Number(row?.usd || 0);
    });
  }
}
