import { Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, isNull, sql, type SQL } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  conversations,
  messages,
} from '../../../core/database/schema/conversations.js';
import { organizations } from '../../../core/database/schema/organizations.js';
import {
  productCategories,
  products,
} from '../../../core/database/schema/products.js';
import {
  productAttributeDefs,
  productTruthCards,
} from '../../../core/database/schema/product_truth.js';
import { varietyKey, varietyName } from '../product-share.util.js';
import type { Constraint, LotRow } from './discovery-v2.types.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string =>
  typeof v === 'string' && UUID.test(v);
const KEY = /^[a-z0-9_]{1,60}$/;

export type LotFilterOptions = {
  inStockOnly: boolean;
  /** A budget was stated and the owner allows price-on-request lots with a budget. */
  priceOnRequestWithBudget: boolean;
  /** Keep lots with no value for a must-have attribute (marked unknown). */
  allowUnknown: boolean;
  hiddenCategoryIds: string[];
};

/**
 * The SQL side of discovery engine v2: hard filters on the truth-card columns (facets, measures,
 * price, stock), the catalog rows the requirement needs, and the chat lines. Every call runs in a
 * transaction that sets `app.current_org_id` (row-level security on the truth-card tables, forced
 * since D1's migration 0457) and every query also filters by organization_id.
 */
@Injectable()
export class DiscoveryV2Repository {
  constructor(private readonly database: DatabaseService) {}

  private withOrg<T>(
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

  /** One SQL condition per must-have (null = not a SQL filter: terms are judged by the reranker). */
  conditionFor(c: Constraint, o: LotFilterOptions): SQL | null {
    const f = productTruthCards.facets;
    const m = productTruthCards.measures;
    switch (c.kind) {
      case 'facet': {
        if (!KEY.test(c.key) || !c.values.length) return null;
        const any = sql.join(
          c.values.map(
            (v) =>
              sql`(${f} @> ${JSON.stringify({ [c.key]: v })}::jsonb or ${f} @> ${JSON.stringify({ [c.key]: [v] })}::jsonb)`,
          ),
          sql` or `,
        );
        const unknown = sql`(${f} is null or not (${f} ? ${c.key}))`;
        if (c.negate) return sql`(${unknown} or not (${any}))`;
        return o.allowUnknown ? sql`((${any}) or ${unknown})` : sql`(${any})`;
      }
      case 'measure': {
        if (!KEY.test(c.key)) return null;
        const v = sql`(${m}->>${c.key})::numeric`;
        const range = and(
          c.min !== undefined ? sql`${v} >= ${c.min}` : undefined,
          c.max !== undefined ? sql`${v} <= ${c.max}` : undefined,
        );
        if (!range) return null;
        return o.allowUnknown
          ? sql`((${range}) or ${m} is null or not (${m} ? ${c.key}))`
          : sql`(${range})`;
      }
      case 'price': {
        if (c.min === undefined && c.max === undefined) return null;
        const p = productTruthCards.priceAmount;
        const range = and(
          c.max !== undefined ? sql`${p} <= ${c.max}` : undefined,
          c.min !== undefined ? sql`${p} >= ${c.min}` : undefined,
        );
        return o.priceOnRequestWithBudget
          ? sql`((${range}) or ${productTruthCards.priceOnRequest} = true)`
          : sql`(${range})`;
      }
      case 'category':
        return c.categoryIds.length
          ? inArray(products.categoryId, c.categoryIds)
          : null;
      case 'name':
        return c.productIds.length
          ? inArray(products.id, c.productIds)
          : sql`false`;
      case 'exclude':
        return null; // by variety key, in loadLots
      case 'term':
        return null;
    }
  }

  private baseConds(organizationId: string, o: LotFilterOptions): SQL[] {
    const conds: SQL[] = [
      eq(products.organizationId, organizationId),
      eq(products.isActive, true),
      isNull(products.deletedAt),
    ];
    if (o.inStockOnly)
      conds.push(
        sql`(${productTruthCards.inStock} is null or ${productTruthCards.inStock} = true)`,
      );
    if (o.hiddenCategoryIds.length)
      conds.push(
        sql`(${products.categoryId} is null or not (${inArray(products.categoryId, o.hiddenCategoryIds)}))`,
      );
    return conds;
  }

  /** Lots passing every must-have in SQL (at most 500), with their card columns. */
  async loadLots(
    organizationId: string,
    musts: Constraint[],
    o: LotFilterOptions,
  ): Promise<LotRow[]> {
    const exclude = musts.flatMap((c) =>
      c.kind === 'exclude' ? c.varietyKeys : [],
    );
    const conds = [
      ...this.baseConds(organizationId, o),
      ...musts.map((c) => this.conditionFor(c, o)).filter((x): x is SQL => !!x),
    ];
    const rows = await this.withOrg(organizationId, (tx) =>
      tx
        .select({
          productId: products.id,
          name: products.name,
          categoryId: products.categoryId,
          categoryName: productCategories.name,
          cardId: productTruthCards.id,
          facets: productTruthCards.facets,
          measures: productTruthCards.measures,
          priceAmount: productTruthCards.priceAmount,
          priceOnRequest: productTruthCards.priceOnRequest,
          inStock: productTruthCards.inStock,
          stockQty: productTruthCards.stockQty,
          indexLine: productTruthCards.indexLine,
          basePrice: products.basePrice,
        })
        .from(products)
        .leftJoin(
          productTruthCards,
          and(
            eq(productTruthCards.productId, products.id),
            eq(productTruthCards.organizationId, organizationId),
          ),
        )
        .leftJoin(
          productCategories,
          eq(productCategories.id, products.categoryId),
        )
        .where(and(...conds))
        .orderBy(asc(products.name))
        .limit(500),
    );
    const mustKeys = musts.flatMap((c) =>
      (c.kind === 'facet' && !c.negate) || c.kind === 'measure' ? [c.key] : [],
    );
    return (rows as any[])
      .map((r): LotRow => {
        const facets = (r.facets as Record<string, any>) || {};
        const measures = (r.measures as Record<string, number>) || {};
        const price =
          r.priceAmount !== null && r.priceAmount !== undefined
            ? Number(r.priceAmount)
            : null;
        return {
          productId: r.productId,
          name: r.name,
          varietyKey: varietyKey(r.name),
          categoryId: r.categoryId,
          categoryName: r.categoryName,
          hasCard: !!r.cardId,
          facets,
          measures,
          priceAmount: Number.isFinite(price) ? price : null,
          priceOnRequest: !!r.priceOnRequest,
          inStock: r.inStock ?? null,
          stockQty:
            r.stockQty !== null && r.stockQty !== undefined
              ? Number(r.stockQty)
              : null,
          indexLine: r.indexLine,
          unknownKeys: mustKeys.filter(
            (k) => facets[k] === undefined && measures[k] === undefined,
          ),
        };
      })
      .filter((l) => !exclude.includes(l.varietyKey));
  }

  /** How many lots would pass with one must-have dropped, and (for a budget) the lowest price above it. */
  async countWithout(
    organizationId: string,
    musts: Constraint[],
    dropId: string,
    o: LotFilterOptions,
  ): Promise<{ lots: number; minPriceAbove: number | null }> {
    const dropped = musts.find((c) => c.id === dropId);
    const rest = musts.filter((c) => c.id !== dropId);
    const conds = [
      ...this.baseConds(organizationId, { ...o, allowUnknown: false }),
      ...rest
        .map((c) => this.conditionFor(c, { ...o, allowUnknown: false }))
        .filter((x): x is SQL => !!x),
    ];
    const above =
      dropped?.kind === 'price' && dropped.max !== undefined
        ? sql`min(${productTruthCards.priceAmount}) filter (where ${productTruthCards.priceAmount} > ${dropped.max})`
        : sql`null::numeric`;
    const [row] = await this.withOrg<any[]>(organizationId, (tx) =>
      tx
        .select({ lots: sql<number>`count(*)::int`, minAbove: above })
        .from(products)
        .leftJoin(
          productTruthCards,
          and(
            eq(productTruthCards.productId, products.id),
            eq(productTruthCards.organizationId, organizationId),
          ),
        )
        .where(and(...conds)),
    );
    return {
      lots: Number(row?.lots || 0),
      minPriceAbove:
        row?.minAbove !== null && row?.minAbove !== undefined
          ? Number(row.minAbove)
          : null,
    };
  }

  /** Attribute definitions of the org (active), as the requirement builder needs them. */
  async attributeDefs(organizationId: string) {
    return this.withOrg(organizationId, (tx) =>
      tx
        .select()
        .from(productAttributeDefs)
        .where(
          and(
            eq(productAttributeDefs.organizationId, organizationId),
            eq(productAttributeDefs.isActive, true),
          ),
        )
        .orderBy(asc(productAttributeDefs.sortOrder)),
    );
  }

  /** Categories and product varieties (name without the lot part) of the live catalog. */
  async catalogNames(organizationId: string) {
    if (!isUuid(organizationId))
      throw new Error('organizationId must be a uuid');
    const db = this.database.db;
    const [cats, prods] = await Promise.all([
      db
        .select({ id: productCategories.id, name: productCategories.name })
        .from(productCategories)
        .where(eq(productCategories.organizationId, organizationId)),
      db
        .select({ id: products.id, name: products.name })
        .from(products)
        .where(
          and(
            eq(products.organizationId, organizationId),
            eq(products.isActive, true),
            isNull(products.deletedAt),
          ),
        ),
    ]);
    const byKey = new Map<
      string,
      { key: string; name: string; productIds: string[] }
    >();
    for (const p of prods as Array<{ id: string; name: string }>) {
      const key = varietyKey(p.name);
      if (!key) continue;
      const v = byKey.get(key) ?? {
        key,
        name: varietyName(p.name),
        productIds: [],
      };
      v.productIds.push(p.id);
      byKey.set(key, v);
    }
    return {
      categories: cats as Array<{ id: string; name: string }>,
      varieties: [...byKey.values()],
    };
  }

  /** Customer and business lines of the chat, oldest first (last `limit`). */
  async chatLines(organizationId: string, conversationId: string, limit = 24) {
    if (!isUuid(organizationId) || !isUuid(conversationId))
      return { lines: [], leadId: null as string | null };
    const db = this.database.db;
    const [conv] = await db
      .select({ leadId: conversations.activeLeadId })
      .from(conversations)
      .where(
        and(
          eq(conversations.id, conversationId),
          eq(conversations.organizationId, organizationId),
        ),
      )
      .limit(1);
    if (!conv) return { lines: [], leadId: null };
    const rows = await db
      .select({ senderType: messages.senderType, content: messages.content })
      .from(messages)
      .where(
        and(
          eq(messages.organizationId, organizationId),
          eq(messages.conversationId, conversationId),
          eq(messages.isInternal, false),
          isNull(messages.deletedAt),
        ),
      )
      .orderBy(sql`${messages.createdAt} desc`)
      .limit(limit);
    const lines = (rows as Array<{ senderType: string; content: string }>)
      .reverse()
      .filter(
        (r) =>
          r.senderType === 'customer' ||
          r.senderType === 'user' ||
          r.senderType === 'ai',
      )
      .map((r) => ({
        who:
          r.senderType === 'customer'
            ? ('customer' as const)
            : ('business' as const),
        text: String(r.content || '').slice(0, 600),
      }));
    return { lines, leadId: conv.leadId ?? null };
  }

  async orgSettings(organizationId: string): Promise<Record<string, unknown>> {
    if (!isUuid(organizationId)) return {};
    const [row] = await this.database.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    return (row?.settings as Record<string, unknown>) || {};
  }

  /** Writes organizations.settings.discoveryV2 (the whole resolved object). */
  async saveSettings(organizationId: string, value: Record<string, unknown>) {
    await this.database.db
      .update(organizations)
      .set({
        settings: sql`jsonb_set(coalesce(${organizations.settings}, '{}'::jsonb), '{discoveryV2}', ${JSON.stringify(value)}::jsonb, true)`,
      })
      .where(eq(organizations.id, organizationId));
  }

  /** Catalog index source rows: every live lot, with its card line when it has one. */
  async indexSource(organizationId: string) {
    return this.withOrg(organizationId, (tx) =>
      tx
        .select({
          productId: products.id,
          name: products.name,
          categoryName: productCategories.name,
          basePrice: products.basePrice,
          indexLine: productTruthCards.indexLine,
          updatedAt: sql<string>`greatest(${products.updatedAt}, coalesce(${productTruthCards.updatedAt}, ${products.updatedAt}))::text`,
        })
        .from(products)
        .leftJoin(
          productTruthCards,
          and(
            eq(productTruthCards.productId, products.id),
            eq(productTruthCards.organizationId, organizationId),
          ),
        )
        .leftJoin(
          productCategories,
          eq(productCategories.id, products.categoryId),
        )
        .where(
          and(
            eq(products.organizationId, organizationId),
            eq(products.isActive, true),
            isNull(products.deletedAt),
          ),
        )
        .orderBy(asc(products.name)),
    );
  }
}
