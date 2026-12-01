import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  forwardRef,
} from '@nestjs/common';
import { RedisService } from '../../core/redis/redis.service';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import { ProductEmbeddingService } from './product-embedding.service.js';
import {
  categoryDefinition,
  categoryPriceRange,
  combineCategoryDescriptions,
  mergeAliases,
  normalizeAliasList,
  suggestCategoryMerges,
} from './category-alias.util.js';
import { DatabaseService } from '../../core/database/database.service';
import {
  productCategories,
  products,
  organizations,
  productVarietyProfiles,
} from '../../core/database/schema';
import { eq, and, isNull, sql } from 'drizzle-orm';
import { CreateCategoryDto, UpdateCategoryDto } from './dto/category.dto';
import { timedFetch } from '../../core/latency/timed-fetch.util.js';

import { taxFieldValues } from './product-tax.util.js';
@Injectable()
export class CategoriesService {
  private readonly logger = new Logger(CategoriesService.name);

  constructor(
    private readonly databaseService: DatabaseService,
    private readonly redis: RedisService,
    @Inject(forwardRef(() => AiCoreService))
    private readonly aiCore: AiCoreService,
    private readonly embeddingService: ProductEmbeddingService,
  ) {}

  /** The AI caches the category list (with definitions) for 15 min — clear it after a change. */
  private async clearAiCategoryCache(organizationId: string) {
    await this.redis.del(`ai_catalog_facets:${organizationId}`).catch(() => 0);
  }

  private async getExternalApiConfig(organizationId: string) {
    const [org] = await this.databaseService.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);

    if (org?.settings?.externalIntegrations?.productApi?.enabled) {
      return org.settings.externalIntegrations.productApi;
    }
    return null;
  }

  private generateSlug(name: string): string {
    return (
      name
        .toLowerCase()
        .trim()
        .replace(/[^\w\s-]/g, '')
        .replace(/[\s_-]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'category'
    );
  }

  async create(organizationId: string, dto: CreateCategoryDto) {
    const baseSlug = this.generateSlug(dto.name);
    const slug = `${baseSlug}-${Math.random().toString(36).substring(2, 7)}`;

    const [category] = await this.databaseService.db
      .insert(productCategories)
      .values({
        organizationId,
        name: dto.name,
        slug,
        description: dto.description || '',
        ...taxFieldValues(dto),
      })
      .returning();

    return category;
  }

  async findAll(organizationId: string) {
    try {
      // EXISTS instead of COUNT(*) so a large catalog cannot 500 this endpoint.
      const [mirror] = await this.databaseService.db
        .select({ id: products.id })
        .from(products)
        .where(
          and(
            eq(products.organizationId, organizationId),
            eq(products.source, 'external_mirror'),
            isNull(products.deletedAt),
          ),
        )
        .limit(1);
      const useLocalMirror = !!mirror;

      if (!useLocalMirror) {
        const extApi = await this.getExternalApiConfig(organizationId);
        if (extApi && extApi.categoriesUrl) {
          try {
            const ac = new AbortController();
            const timer = setTimeout(() => ac.abort(), 8_000);
            try {
              const response = await timedFetch(extApi.categoriesUrl, {
                headers: { Accept: 'application/json' },
                signal: ac.signal,
              }, 'product-api');
              if (response.ok) {
                const json = await response.json();
                let dataArray = [];
                if (Array.isArray(json)) dataArray = json;
                else if (json.data && Array.isArray(json.data))
                  dataArray = json.data;

                if (dataArray.length > 0) {
                  return dataArray.map((item: any, idx: number) => {
                    if (typeof item === 'string') {
                      return { id: item, name: item, slug: item, productCount: 0 };
                    }
                    return {
                      id: item.id || item.category_name || item.name || String(idx),
                      name: item.category_name || item.name || 'Unknown Category',
                      slug: item.category_name || item.name || 'Unknown Category',
                      productCount: 0,
                    };
                  });
                }
              }
            } finally {
              clearTimeout(timer);
            }
          } catch (err) {
            console.error('Failed to fetch external categories', err);
          }
        }
      }

      // Correlated count avoids joining every product row into categories.
      return await this.databaseService.db
        .select({
          id: productCategories.id,
          name: productCategories.name,
          slug: productCategories.slug,
          description: productCategories.description,
          aliases: productCategories.aliases,
          hsnCode: productCategories.hsnCode,
          taxRatePct: productCategories.taxRatePct,
          createdAt: productCategories.createdAt,
          // Fully qualified: drizzle renders ${productCategories.id} as a bare "id" in a one-table
          // select, which inside this subquery meant p.id — every count came out 0.
          productCount: sql<number>`coalesce((
            select count(*)::int from products p
            where p.category_id = "product_categories"."id"
              and p.organization_id = "product_categories"."organization_id"
              and p.deleted_at is null
          ), 0)`,
        })
        .from(productCategories)
        .where(
          and(
            eq(productCategories.organizationId, organizationId),
            isNull(productCategories.deletedAt),
          ),
        )
        .orderBy(productCategories.name);
    } catch (err) {
      console.error('Failed to list product categories', err);
      try {
        return await this.databaseService.db
          .select({
            id: productCategories.id,
            name: productCategories.name,
            slug: productCategories.slug,
            description: productCategories.description,
            createdAt: productCategories.createdAt,
            productCount: sql<number>`0`,
          })
          .from(productCategories)
          .where(
            and(
              eq(productCategories.organizationId, organizationId),
              isNull(productCategories.deletedAt),
            ),
          )
          .orderBy(productCategories.name);
      } catch {
        return [];
      }
    }
  }

  async findOne(organizationId: string, id: string) {
    const [category] = await this.databaseService.db
      .select()
      .from(productCategories)
      .where(
        and(
          eq(productCategories.organizationId, organizationId),
          eq(productCategories.id, id),
          isNull(productCategories.deletedAt),
        ),
      )
      .limit(1);

    if (!category) {
      throw new NotFoundException(`Category with ID ${id} not found`);
    }

    return category;
  }

  async update(organizationId: string, id: string, dto: UpdateCategoryDto) {
    await this.findOne(organizationId, id);

    const updateValues: Partial<typeof productCategories.$inferInsert> = {};
    if (dto.name !== undefined) {
      updateValues.name = dto.name;
      const baseSlug = this.generateSlug(dto.name);
      updateValues.slug = `${baseSlug}-${Math.random().toString(36).substring(2, 7)}`;
    }
    const before = await this.findOne(organizationId, id);
    if (dto.description !== undefined) {
      updateValues.description = dto.description;
    }
    if (dto.aliases !== undefined) {
      updateValues.aliases = normalizeAliasList(dto.aliases, dto.name ?? before.name);
    }
    Object.assign(updateValues, taxFieldValues(dto));
    updateValues.updatedAt = new Date();

    const [updatedCategory] = await this.databaseService.db
      .update(productCategories)
      .set(updateValues)
      .where(
        and(
          eq(productCategories.organizationId, organizationId),
          eq(productCategories.id, id),
        ),
      )
      .returning();

    await this.clearAiCategoryCache(organizationId);
    const definitionChanged =
      categoryDefinition(before.description) !== categoryDefinition(updatedCategory?.description);
    if (definitionChanged || (dto.name !== undefined && dto.name !== before.name)) {
      await this.embeddingService.enqueueTextReembedForCategory(organizationId, id);
    }
    return updatedCategory;
  }

  /**
   * product-discovery #7: merge `sourceId` into `targetId` — its products move over, its name (and
   * aliases) become aliases of the target, so the next catalog sync files them under the target too.
   * The target keeps its own name and definition.
   */
  async merge(organizationId: string, sourceId: string, targetId: string) {
    if (sourceId === targetId) throw new BadRequestException('Pick two different categories');
    const source = await this.findOne(organizationId, sourceId);
    const target = await this.findOne(organizationId, targetId);
    const aliases = mergeAliases(
      { name: target.name, aliases: target.aliases },
      { name: source.name, aliases: source.aliases },
    );
    // Keep both texts (e.g. one has the definition, the other the owner's price range).
    const keepDefinition = combineCategoryDescriptions(target.description, source.description);
    let moved = 0;
    await this.databaseService.db.transaction(async (tx) => {
      const res = await tx
        .update(products)
        .set({ categoryId: targetId, updatedAt: new Date() })
        .where(and(eq(products.organizationId, organizationId), eq(products.categoryId, sourceId)))
        .returning({ id: products.id });
      moved = res.length;
      await tx
        .update(productCategories)
        .set({ aliases, description: keepDefinition, updatedAt: new Date() })
        .where(eq(productCategories.id, targetId));
      await tx
        .update(productCategories)
        .set({ deletedAt: new Date(), updatedAt: new Date() })
        .where(eq(productCategories.id, sourceId));
    });
    await this.clearAiCategoryCache(organizationId);
    await this.embeddingService.enqueueTextReembedForCategory(organizationId, targetId);
    this.logger.log(`merged category "${source.name}" into "${target.name}" (${moved} products)`);
    return { target: await this.findOne(organizationId, targetId), movedProducts: moved };
  }

  /** Likely duplicate categories, for one-click merges on the Categories page. */
  async mergeSuggestions(organizationId: string) {
    const rows = await this.databaseService.db
      .select({
        id: productCategories.id,
        name: productCategories.name,
        productCount: sql<number>`coalesce((
          select count(*)::int from products p
          where p.category_id = "product_categories"."id" and p.deleted_at is null
        ), 0)`,
      })
      .from(productCategories)
      .where(
        and(eq(productCategories.organizationId, organizationId), isNull(productCategories.deletedAt)),
      );
    return suggestCategoryMerges(rows);
  }

  /**
   * AI writes a 1–2 sentence definition of the category from its name and the stones in it (their
   * profiles). Owner can edit it afterwards like any description.
   */
  async describeWithAi(organizationId: string, id: string) {
    const category = await this.findOne(organizationId, id);
    const stones = (await this.databaseService.db.execute(sql`
      SELECT DISTINCT ON (p.variety_key) split_part(p.name, ' (', 1) AS name, vp.description
      FROM products p
      LEFT JOIN ${productVarietyProfiles} vp
        ON vp.organization_id = p.organization_id AND vp.variety_key = p.variety_key
      WHERE p.organization_id = ${organizationId} AND p.category_id = ${id}
        AND p.is_active = true AND p.deleted_at IS NULL
      ORDER BY p.variety_key
      LIMIT 25`)) as unknown as Array<{ name: string; description: string | null }>;
    const stoneLines = stones
      .map((s) => `- ${s.name}${s.description ? `: ${s.description.slice(0, 160)}` : ''}`)
      .join('\n');
    const result = await this.aiCore.generateStructured<{ definition: string }>(
      organizationId,
      'category_definition',
      `Category: ${category.name}\nOther names: ${(category.aliases || []).join(', ') || 'none'}\nStones in it:\n${stoneLines || '(none listed)'}`,
      {
        type: 'object',
        properties: {
          definition: {
            type: 'string',
            description:
              '1–2 short sentences a salesperson would use to explain what this category is: material, where it comes from if the name says so, typical look and finish, typical uses, how it differs from other stone types. No prices, no stock, no stone names.',
          },
        },
        required: ['definition'],
      },
      'You write short, factual product-category definitions for a natural stone showroom in India.',
      'low',
    );
    const definition = (result?.definition || '').replace(/\s+/g, ' ').trim().slice(0, 500);
    if (!definition) throw new BadRequestException('AI returned no definition — try again');
    // Keep the owner's price range (e.g. "₹150–2000/sqft") after the new definition.
    const price = categoryPriceRange(category.description);
    return this.update(organizationId, id, {
      description: price ? `${definition} Price range: ${price}.` : definition,
    });
  }

  /**
   * Definitions for every category that has none yet — including ones whose description is only a
   * price range (the price is kept). Used by the "describe all" backfill.
   */
  async describeMissing(organizationId: string): Promise<number> {
    const rows = await this.databaseService.db
      .select({ id: productCategories.id, description: productCategories.description })
      .from(productCategories)
      .where(
        and(eq(productCategories.organizationId, organizationId), isNull(productCategories.deletedAt)),
      );
    let written = 0;
    for (const r of rows) {
      if (categoryDefinition(r.description)) continue;
      try {
        await this.describeWithAi(organizationId, r.id);
        written++;
      } catch (err: any) {
        this.logger.warn(`category definition failed ${r.id}: ${err?.message || err}`);
      }
    }
    return written;
  }

  async remove(organizationId: string, id: string) {
    await this.findOne(organizationId, id);

    // Set matching products categoryId to null, and soft delete the category
    await this.databaseService.db.transaction(async (tx) => {
      await tx
        .update(products)
        .set({ categoryId: null })
        .where(eq(products.categoryId, id));

      await tx
        .update(productCategories)
        .set({ deletedAt: new Date() })
        .where(
          and(
            eq(productCategories.organizationId, organizationId),
            eq(productCategories.id, id),
          ),
        );
    });

    return { id, success: true };
  }
}
