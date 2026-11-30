import { externalProductDescription } from './external-product-description.util.js';
import {
  Injectable,
  Logger,
  NotFoundException,
  Inject,
  forwardRef,
} from '@nestjs/common';
import { DatabaseService } from '../../core/database/database.service';
import {
  products,
  productCategories,
  organizations,
  productVarietyProfiles,
  productMedia,
  productChangeLog,
  users,
} from '../../core/database/schema';
import { eq, and, ilike, or, isNull, sql, inArray, asc } from 'drizzle-orm';
import { CreateProductDto, UpdateProductDto } from './dto/product.dto';
import { ProductQueryDto } from './dto/query.dto';
import { RedisService } from '../../core/redis/redis.service';
import {
  ProductDiscoveryService,
  type DiscoverySearchResult,
} from './discovery/product-discovery.service.js';
import {
  IMAGE_REACHABLE_TTL_BAD_SECONDS,
  IMAGE_REACHABLE_TTL_OK_SECONDS,
  imageReachabilityCacheKey,
  probeImageUrl,
} from './product-image-reachability.util.js';
import { mergePreferredProducts } from './preferred-product-merge.util.js';
import { timedFetch } from '../../core/latency/timed-fetch.util.js';
import {
  askedNameQueries,
  buildCatalogQueryCandidates,
  isChattyCatalogQuery,
  type AiProductMatchMode,
} from './similar-product-query.util.js';
import { isProductRelevantToSearch } from './preferred-product-merge.util.js';
import { mapExternalHitMedia, isProductVideoUrl } from './external-product-media.util.js';
import { ProductEmbeddingService } from './product-embedding.service.js';
import { CatalogSyncService } from './catalog-sync.service.js';
import type { InboundCustomerImageRef } from './customer-inbound-media.util.js';
import {
  resolveProductSharingSettings,
  type ProductSharingSettings,
} from './product-sharing-settings.util.js';
import { mediaMatchKey, varietyKey, varietyMatchesQuery } from './product-share.util.js';
import {
  applyPriceFilter,
  excludeRejectedProducts,
  hasExactNameMatch,
  mergeDistinctProducts,
  type PriceFilter,
  normalizePriceFilter,
} from './product-search-filter.util.js';
import {
  categoryDefinition,
  categoryPriceRange,
  normalizeCategoryKey,
} from './category-alias.util.js';
import { missingDemandName, wordsToCheck } from './missing-demand.util.js';
import { loadDemandVocabulary } from './demand-vocabulary.query.js';
import { productSearchPrefilter } from './product-list-search.sql.js';
import { resolveProductFieldSettings } from './product-fields-settings.util.js';
import {
  FIXED_PRODUCT_NEEDS,
  MISSING_KIND_PREFIX,
  parseProductNeeds,
  productNeedCondition,
} from './product-needs.util.js';
import {
  PRIMARY_MEDIA_KIND,
  resolveProductMediaSettings,
  type ProductMediaSettings,
} from './product-media-settings.util.js';
import { resolveExportPricing, type ExportPricingSettings } from './export-price.util.js';

import { taxFieldValues } from './product-tax.util.js';
/** Photos per product checked for a dead link before a reply sends them. */
const LIVE_PROBE_PHOTOS = 3;

@Injectable()
export class ProductsService {
  private readonly logger = new Logger(ProductsService.name);

  constructor(
    private readonly databaseService: DatabaseService,
    private readonly redisService: RedisService,
    @Inject(forwardRef(() => ProductEmbeddingService))
    private readonly embeddingService: ProductEmbeddingService,
    @Inject(forwardRef(() => CatalogSyncService))
    private readonly catalogSyncService: CatalogSyncService,
    private readonly discovery: ProductDiscoveryService,
  ) {}

  /** How the AI shares products in chat (Settings → Product sharing). */
  async getProductSharingSettings(
    organizationId: string,
  ): Promise<ProductSharingSettings> {
    const [org] = await this.databaseService.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    return resolveProductSharingSettings(
      (org?.settings as Record<string, unknown> | undefined)?.productSharing,
    );
  }

  /**
   * Export pricing with the org's home country (defaultCountryCode, AI Orchestration → Business
   * Identity) filled in — the one place the home country is set.
   */
  async getExportPricing(organizationId: string): Promise<ExportPricingSettings> {
    const [org] = await this.databaseService.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    const settings = org?.settings as Record<string, unknown> | undefined;
    return resolveExportPricing(
      settings?.productSharing,
      settings?.defaultCountryCode as string | undefined,
    );
  }

  /** Photo types + AI rules for photos (AI Orchestration → Product photos). */
  async getProductMediaSettings(organizationId: string): Promise<ProductMediaSettings> {
    const [org] = await this.databaseService.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    return resolveProductMediaSettings(
      (org?.settings as Record<string, unknown> | undefined)?.productMedia,
    );
  }

  /**
   * Photos of the org's own types (application, on model…) that the AI may send, per product.
   * Types with aiCanSend=false are left out.
   */
  async getSendableKindPhotos(
    organizationId: string,
    productIds: string[],
  ): Promise<{
    settings: ProductMediaSettings;
    byProduct: Map<
      string,
      Array<{ url: string; kind: string; kindLabel: string; tags: string[]; caption: string | null; aiGenerated: boolean }>
    >;
  }> {
    const settings = await this.getProductMediaSettings(organizationId);
    const byProduct = new Map<string, any[]>();
    const kinds = new Map(settings.kinds.filter((k) => k.aiCanSend).map((k) => [k.key, k.label]));
    const ids = [...new Set(productIds.filter(Boolean))];
    if (!ids.length || !kinds.size) return { settings, byProduct };
    const rows = await this.databaseService.db
      .select({
        productId: productMedia.productId,
        url: productMedia.url,
        kind: productMedia.kind,
        tags: productMedia.tags,
        caption: productMedia.caption,
        aiGenerated: productMedia.aiGenerated,
        mimeType: productMedia.mimeType,
      })
      .from(productMedia)
      .where(
        and(
          eq(productMedia.organizationId, organizationId),
          inArray(productMedia.productId, ids),
          inArray(productMedia.kind, [...kinds.keys()]),
        ),
      )
      .orderBy(asc(productMedia.kind), asc(productMedia.position), asc(productMedia.createdAt));
    for (const r of rows) {
      if (r.kind === PRIMARY_MEDIA_KIND) continue;
      if ((r.mimeType || '').startsWith('video/') || isProductVideoUrl(r.url)) continue;
      const list = byProduct.get(r.productId) || [];
      list.push({
        url: r.url,
        kind: r.kind,
        kindLabel: kinds.get(r.kind)!,
        tags: r.tags || [],
        caption: r.caption,
        aiGenerated: r.aiGenerated,
      });
      byProduct.set(r.productId, list);
    }
    return { settings, byProduct };
  }

  /** Media this chat already received from us in the last `days` days, as mediaMatchKey() values. */
  async recentlySentMediaUrls(
    conversationId: string,
    days: number,
  ): Promise<Set<string>> {
    const sent = new Set<string>();
    if (!conversationId) return sent;
    const rows = await this.databaseService.db.execute(sql`
      select content, metadata->>'mediaUrl' as media_url
      from messages
      where conversation_id = ${conversationId}
        and sender_type = 'user'
        and created_at > now() - make_interval(days => ${days})
      order by created_at desc
      limit 500`);
    for (const row of rows as unknown as Array<{ content: string | null; media_url: string | null }>) {
      if (row.media_url) sent.add(mediaMatchKey(row.media_url));
      const content = row.content || '';
      if (!content.startsWith('{')) continue;
      try {
        const parsed = JSON.parse(content) as { images?: unknown };
        if (!Array.isArray(parsed.images)) continue;
        for (const img of parsed.images) {
          const o = (img && typeof img === 'object' ? img : {}) as { url?: unknown; key?: unknown };
          const ref =
            typeof img === 'string'
              ? img
              : typeof o.key === 'string'
                ? o.key
                : typeof o.url === 'string'
                  ? o.url
                  : '';
          if (ref.trim()) sent.add(mediaMatchKey(ref));
        }
      } catch {
        // not a JSON reply
      }
    }
    return sent;
  }

  /**
   * product-discovery #7: a category filter given as an alias ("Indian") → the category's real name
   * ("Indian Marble"). Unknown names are returned unchanged.
   */
  async resolveCategoryName(organizationId: string, name: string | null | undefined): Promise<string> {
    const raw = (name || '').trim();
    const key = normalizeCategoryKey(raw);
    if (!key) return raw;
    const [row] = await this.databaseService.db
      .select({ name: productCategories.name })
      .from(productCategories)
      .where(
        and(
          eq(productCategories.organizationId, organizationId),
          isNull(productCategories.deletedAt),
          sql`(lower(regexp_replace(trim(${productCategories.name}), '[[:space:]]+', ' ', 'g')) = ${key} OR ${productCategories.aliases} ? ${key})`,
        ),
      )
      .limit(1);
    return row?.name || raw;
  }

  /**
   * product-discovery #8: remember a product name the customer asked for that we do not have.
   * Only when the search was not an exact hit AND the name has a word found nowhere in the catalog
   * (names, descriptions, stone profiles, categories) — so "kitchen top" or "white with gold veins"
   * are never logged as missing products. Once per name per chat per day.
   */
  async recordMissingDemand(
    organizationId: string,
    conversationId: string | null,
    query: string,
    matchMode: string,
  ): Promise<boolean> {
    if (matchMode === 'exact') return false;
    const settings = await this.getProductSharingSettings(organizationId);
    if (!settings.trackMissingDemand) return false;
    // The org's own categories + aliases decide which words describe the catalog vs. name the
    // product — nothing industry-specific in code (demand-vocabulary.query.ts).
    const vocab = await loadDemandVocabulary(this.databaseService, organizationId);
    const n = missingDemandName(query, vocab);
    if (!n) return false;
    const check = wordsToCheck(n, vocab);
    if (check.length === 0) return false;

    const [known] = (await this.databaseService.db.execute(sql`
      SELECT count(*)::int AS n FROM unnest(${`{${check.join(',')}}`}::text[]) w
      WHERE EXISTS (
        SELECT 1 FROM products p
        WHERE p.organization_id = ${organizationId} AND p.deleted_at IS NULL
          AND (p.search_vector @@ plainto_tsquery('english', w) OR p.name ~* ('[[:<:]]' || w || '[[:>:]]'))
      ) OR EXISTS (
        SELECT 1 FROM product_variety_profiles vp
        WHERE vp.organization_id = ${organizationId}
          AND (vp.description ~* ('[[:<:]]' || w || '[[:>:]]') OR vp.tags::text ~* ('[[:<:]]' || w || '[[:>:]]'))
      ) OR EXISTS (
        SELECT 1 FROM product_categories pc
        WHERE pc.organization_id = ${organizationId} AND pc.deleted_at IS NULL
          AND (pc.name ~* ('[[:<:]]' || w || '[[:>:]]') OR pc.aliases::text ~* ('[[:<:]]' || w || '[[:>:]]'))
      )`)) as unknown as Array<{ n: number }>;
    // Whole words only — "dyna" must not count as known because a description says "dynamic".
    if ((known?.n ?? 0) >= check.length) return false;

    await this.databaseService.db.execute(sql`
      INSERT INTO product_demand_misses (organization_id, name_key, name, query, conversation_id, match_mode)
      VALUES (${organizationId}, ${n.key}, ${n.name}, ${query.slice(0, 200)}, ${conversationId || null}, ${matchMode})
      ON CONFLICT DO NOTHING`);
    this.logger.log(`[missing-demand] "${n.name}" (org=${organizationId}, mode=${matchMode})`);
    return true;
  }

  /** Report: names asked for but not in the catalog, last `days` days, most asked first. */
  async getMissingDemandReport(organizationId: string, days = 30) {
    const d = Math.min(365, Math.max(1, Math.round(days) || 30));
    const rows = (await this.databaseService.db.execute(sql`
      SELECT m.name_key,
        (array_agg(m.name ORDER BY m.created_at DESC))[1] AS name,
        count(*)::int AS asks,
        count(DISTINCT m.conversation_id)::int AS customers,
        max(m.created_at) AS last_asked,
        (array_agg(DISTINCT m.query))[1:5] AS queries,
        (array_agg(DISTINCT m.conversation_id) FILTER (WHERE m.conversation_id IS NOT NULL))[1:10] AS conversation_ids,
        (i.name_key IS NOT NULL) AS ignored
      FROM product_demand_misses m
      LEFT JOIN product_demand_ignores i
        ON i.organization_id = m.organization_id AND i.name_key = m.name_key
      WHERE m.organization_id = ${organizationId}
        AND m.created_at > now() - make_interval(days => ${d})
      GROUP BY m.name_key, i.name_key
      ORDER BY (i.name_key IS NOT NULL), count(DISTINCT m.conversation_id) DESC, count(*) DESC, max(m.created_at) DESC
      LIMIT 200`)) as unknown as Array<Record<string, any>>;
    return {
      days: d,
      items: rows.map((r) => ({
        nameKey: r.name_key,
        name: r.name,
        asks: r.asks,
        customers: r.customers,
        lastAsked: r.last_asked,
        queries: r.queries || [],
        conversationIds: r.conversation_ids || [],
        ignored: !!r.ignored,
      })),
    };
  }

  async setMissingDemandIgnored(organizationId: string, nameKey: string, ignored: boolean) {
    const key = (nameKey || '').trim().toLowerCase().slice(0, 200);
    if (!key) return { nameKey: key, ignored: false };
    if (ignored) {
      await this.databaseService.db.execute(sql`
        INSERT INTO product_demand_ignores (organization_id, name_key) VALUES (${organizationId}, ${key})
        ON CONFLICT DO NOTHING`);
    } else {
      await this.databaseService.db.execute(sql`
        DELETE FROM product_demand_ignores WHERE organization_id = ${organizationId} AND name_key = ${key}`);
    }
    return { nameKey: key, ignored };
  }

  /** Category definitions (owner/AI written) by category name, for the AI's search results. */
  async getCategoryDefinitions(
    organizationId: string,
    names: string[],
  ): Promise<Array<{ name: string; definition: string; priceRange?: string }>> {
    const wanted = [...new Set(names.map((n) => normalizeCategoryKey(n)).filter(Boolean))];
    if (wanted.length === 0) return [];
    const rows = await this.databaseService.db
      .select({ name: productCategories.name, description: productCategories.description })
      .from(productCategories)
      .where(
        and(eq(productCategories.organizationId, organizationId), isNull(productCategories.deletedAt)),
      );
    return rows
      .filter(
        (r) =>
          wanted.includes(normalizeCategoryKey(r.name)) &&
          (categoryDefinition(r.description) || categoryPriceRange(r.description)),
      )
      .map((r) => {
        const priceRange = categoryPriceRange(r.description);
        return {
          name: r.name,
          definition: categoryDefinition(r.description),
          // Owner's indicative range for the category — the stone's own price comes first.
          ...(priceRange ? { priceRange: `${priceRange} (indicative category range)` } : {}),
        };
      });
  }

  /** Variety profiles (AI/owner description + tags) for these product names, by varietyKey. */
  async getVarietyProfiles(
    organizationId: string,
    productNames: string[],
  ): Promise<Map<string, { description: string; tags: string[] }>> {
    const keys = [...new Set(productNames.map((n) => varietyKey(n)).filter(Boolean))];
    const out = new Map<string, { description: string; tags: string[] }>();
    if (keys.length === 0) return out;
    const rows = await this.databaseService.db
      .select({
        varietyKey: productVarietyProfiles.varietyKey,
        description: productVarietyProfiles.description,
        tags: productVarietyProfiles.tags,
      })
      .from(productVarietyProfiles)
      .where(
        and(
          eq(productVarietyProfiles.organizationId, organizationId),
          inArray(productVarietyProfiles.varietyKey, keys),
        ),
      );
    for (const r of rows) {
      out.set(r.varietyKey, { description: r.description, tags: Array.isArray(r.tags) ? r.tags : [] });
    }
    return out;
  }

  /** Active lots per variety ("Statuario" → 11), for "Statuario — 11 lots" in replies. */
  async countActiveLotsByVariety(
    organizationId: string,
    productNames: string[],
  ): Promise<Map<string, number>> {
    const keys = [...new Set(productNames.map((n) => varietyKey(n)).filter(Boolean))];
    const counts = new Map<string, number>();
    if (keys.length === 0) return counts;
    const rows = await this.databaseService.db
      .select({ name: products.name })
      .from(products)
      .where(
        and(
          eq(products.organizationId, organizationId),
          eq(products.isActive, true),
          isNull(products.deletedAt),
        ),
      );
    for (const r of rows) {
      const key = varietyKey(r.name);
      if (keys.includes(key)) counts.set(key, (counts.get(key) || 0) + 1);
    }
    return counts;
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

  /** Prefer local mirror when productApi is on and mirror has rows. */
  private async shouldUseLocalMirror(organizationId: string): Promise<boolean> {
    const ext = await this.getExternalApiConfig(organizationId);
    if (!ext) return true; // pure local orgs always use DB
    const [row] = await this.databaseService.db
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
    if (row) return true;
    // Kick a sync in background so next request is local
    void this.catalogSyncService.enqueueOrgSync(organizationId, false);
    return false;
  }

  async getCatalogSyncStatus(organizationId: string) {
    const api = await this.getExternalApiConfig(organizationId);
    const mirrorCount =
      await this.catalogSyncService.countMirrorProducts(organizationId);
    const embedding = await this.getEmbeddingProgress(organizationId);
    const multimodalEmbeddingEnabled =
      await this.embeddingService.isMultimodalEmbeddingEnabled(organizationId);
    return {
      enabled: !!api,
      syncIntervalMinutes: api?.syncIntervalMinutes ?? 30,
      lastCatalogSyncedAt: api?.lastCatalogSyncedAt ?? null,
      lastCatalogSyncStatus: api?.lastCatalogSyncStatus ?? null,
      lastCatalogSyncError: api?.lastCatalogSyncError ?? null,
      lastCatalogSyncCounts: api?.lastCatalogSyncCounts ?? null,
      mirrorCount,
      embedding,
      multimodalEmbeddingEnabled,
    };
  }

  /**
   * Live embed pipeline progress for owner UI (active, non-deleted products).
   * embeddable = ready + pending + failed (products with image embeds in flight / done).
   */
  async getEmbeddingProgress(organizationId: string) {
    const rows = await this.databaseService.db
      .select({
        status: products.embedStatus,
        count: sql<number>`count(*)::int`,
      })
      .from(products)
      .where(
        and(
          eq(products.organizationId, organizationId),
          isNull(products.deletedAt),
          eq(products.isActive, true),
        ),
      )
      .groupBy(products.embedStatus);

    type StatusRow = { status: string | null; count: number };
    const typed = rows as StatusRow[];

    const ready = typed
      .filter((r) => r.status === 'ready')
      .reduce((s, r) => s + (Number(r.count) || 0), 0);
    const pending = typed
      .filter((r) => r.status === 'pending' || !r.status)
      .reduce((s, r) => s + (Number(r.count) || 0), 0);
    const failed = typed
      .filter((r) => r.status === 'failed')
      .reduce((s, r) => s + (Number(r.count) || 0), 0);
    const skipped = typed
      .filter((r) => r.status === 'skipped')
      .reduce((s, r) => s + (Number(r.count) || 0), 0);
    const total = typed.reduce((s, r) => s + (Number(r.count) || 0), 0);
    const embeddable = ready + pending + failed;
    const percent =
      embeddable === 0 ? 0 : Math.min(100, Math.round((ready / embeddable) * 100));
    const inProgress = pending > 0;

    const skippedRows =
      skipped > 0
        ? await this.databaseService.db
            .select({
              id: products.id,
              name: products.name,
              images: products.images,
              videos: products.videos,
              embedError: products.embedError,
              externalId: products.externalId,
            })
            .from(products)
            .where(
              and(
                eq(products.organizationId, organizationId),
                isNull(products.deletedAt),
                eq(products.isActive, true),
                eq(products.embedStatus, 'skipped'),
              ),
            )
            .orderBy(asc(products.name))
            .limit(50)
        : [];

    const skippedProducts = skippedRows.map((row) => {
      const imageCount = (row.images || []).filter(
        (u) => typeof u === 'string' && u.trim(),
      ).length;
      const videoCount = (row.videos || []).filter(
        (u) => typeof u === 'string' && u.trim(),
      ).length;
      let reason = row.embedError?.trim() || 'No product image to embed';
      if (!row.embedError?.trim()) {
        if (imageCount === 0 && videoCount > 0) {
          reason = 'Video only — no photo to embed for AI search';
        } else if (imageCount === 0) {
          reason = 'No product image to embed';
        }
      }
      return {
        id: row.id,
        name: row.name,
        reason,
        imageCount,
        videoCount,
        externalId: row.externalId,
      };
    });

    return {
      ready,
      pending,
      failed,
      skipped,
      total,
      embeddable,
      percent,
      inProgress,
      skippedProducts,
    };
  }

  /**
   * List distinct facet values from the external product search API (Meilisearch-style).
   * Returns [] when facets are unsupported or the API is local-DB only.
   */
  async listFacetValues(
    organizationId: string,
    facetAttribute: string,
    limit = 40,
  ): Promise<string[]> {
    const extApi = await this.getExternalApiConfig(organizationId);
    if (!extApi?.searchUrl || !extApi?.apiKey) return [];

    try {
      const response = await timedFetch(extApi.searchUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${extApi.apiKey}`,
        },
        body: JSON.stringify({
          q: '',
          limit: 0,
          facets: [facetAttribute],
        }),
      }, 'product-api');
      if (!response.ok) return [];
      const data = await response.json();
      const dist =
        data?.facetDistribution?.[facetAttribute] ||
        data?.facetDistribution?.[facetAttribute.replace(/_/g, '')] ||
        {};
      if (!dist || typeof dist !== 'object') return [];
      return Object.keys(dist)
        .map((k) => k.trim())
        .filter(Boolean)
        .slice(0, limit);
    } catch (err) {
      this.logger.warn(
        `listFacetValues(${facetAttribute}) failed: ${(err as Error)?.message || err}`,
      );
      return [];
    }
  }

  private generateSlug(name: string): string {
    return (
      name
        .toLowerCase()
        .trim()
        .replace(/[^\w\s-]/g, '')
        .replace(/[\s_-]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'product'
    );
  }

  async create(organizationId: string, dto: CreateProductDto, actor?: ProductActor) {
    const baseSlug = this.generateSlug(dto.name);
    // Add small random suffix for uniqueness
    const slug = `${baseSlug}-${Math.random().toString(36).substring(2, 7)}`;
    const images = dto.images || [];

    const [product] = await this.databaseService.db
      .insert(products)
      .values({
        organizationId,
        type: dto.type,
        name: dto.name,
        slug,
        description: dto.description || '',
        categoryId: dto.categoryId || null,
        basePrice: dto.basePrice.toString(),
        pricingType: dto.pricingType,
        unit: dto.unit || 'pcs',
        currency: dto.currency || 'INR',
        images,
        videos: [],
        metadata: dto.metadata || {},
        ...taxFieldValues(dto),
        isActive: true,
        source: 'local',
        embedStatus: images.length > 0 ? 'pending' : 'skipped',
      })
      .returning();

    if (images.length > 0) {
      await this.embeddingService.enqueueEmbed(organizationId, product.id);
    }

    await this.recordChange(organizationId, product.id, actor, 'created', { name: product.name });
    return product;
  }

  async findAll(organizationId: string, query: ProductQueryDto) {
    const lite = query.lite === true;
    const page = Math.max(1, query.page || 1);
    const limit = Math.max(1, Math.min(query.limit || 40, 80));
    const offset = (page - 1) * limit;

    const useLocal = await this.shouldUseLocalMirror(organizationId);
    const extApi = useLocal
      ? null
      : await this.getExternalApiConfig(organizationId);

    if (extApi && extApi.searchUrl && extApi.apiKey) {
      try {
        const ac = new AbortController();
        const timer = setTimeout(() => ac.abort(), 8_000);
        try {
        let filterStr = query.categoryId
          ? `category_name = "${query.categoryId}"`
          : '';
        if (query.categoryName) {
          filterStr = filterStr
            ? `${filterStr} AND category_name = "${query.categoryName}"`
            : `category_name = "${query.categoryName}"`;
        }
        if (query.color) {
          filterStr = filterStr
            ? `${filterStr} AND color = "${query.color}"`
            : `color = "${query.color}"`;
        }

        const isExactFilter = !!query.categoryName || !!query.color;

        let response = await timedFetch(extApi.searchUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${extApi.apiKey}`,
          },
          body: JSON.stringify({
            q: isExactFilter ? '' : query.search || '',
            limit,
            offset,
            ...(filterStr ? { filter: filterStr } : {}),
          }),
          signal: ac.signal,
        }, 'product-api');

        if (response.ok) {
          let data = await response.json();

          // Smarter Fallback: If strict filters yielded 0 results, retry with a combined fuzzy query
          if ((!data.hits || data.hits.length === 0) && isExactFilter) {
            const combinedQuery =
              `${query.search || ''} ${query.categoryName || ''} ${query.color || ''}`.trim();
            response = await timedFetch(extApi.searchUrl, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${extApi.apiKey}`,
              },
              body: JSON.stringify({
                q: combinedQuery,
                limit,
                offset,
              }),
              signal: ac.signal,
            }, 'product-api');
            data = await response.json();
          }

          const items = (data.hits || []).map((hit: any) => {
            const media = mapExternalHitMedia(hit.image);
            const images = lite ? (media.images || []).slice(0, 3) : media.images;
            return {
              id: String(hit.id),
              organizationId,
              type: 'product',
              name: hit.product_name
                ? `${hit.product_name} (${hit.category_name || ''} - Block ${hit.block_name || ''})`
                : hit.block_name || 'Unknown Block',
              slug: `ext-${hit.id}`,
              description: externalProductDescription(hit),
              categoryId: null,
              categoryName: hit.category_name || null,
              basePrice: hit.price ? String(hit.price) : '0',
              pricingType: 'unit',
              unit: 'sqft',
              currency: 'INR',
              images,
              videos: lite ? [] : media.videos,
              metadata: lite ? {} : hit,
              isActive: true,
              createdAt: hit.created_at ? new Date(hit.created_at) : new Date(),
              updatedAt: hit.updated_at ? new Date(hit.updated_at) : new Date(),
            };
          });

          return {
            items,
            total: data.estimatedTotalHits || data.hits?.length || 0,
            page,
            limit,
          };
        }
        } finally {
          clearTimeout(timer);
        }
      } catch (err) {
        console.error('Failed to fetch from external product API', err);
      }
    }

    const conditions = [
      eq(products.organizationId, organizationId),
      query.trash ? sql`${products.deletedAt} IS NOT NULL` : isNull(products.deletedAt),
    ];
    // "What is missing" filters (product management) — every given need must hold.
    const needs = query.needs ? await this.parseNeedsFor(organizationId, query.needs) : null;
    if (needs) {
      for (const need of needs.list) conditions.push(productNeedCondition(need, needs.fields));
    }

    const uuidRe =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    if (query.categoryId) {
      if (uuidRe.test(query.categoryId)) {
        conditions.push(eq(products.categoryId, query.categoryId));
      } else {
        const name = query.categoryId.trim().toLowerCase();
        conditions.push(
          sql`lower(coalesce(${productCategories.name}, ${products.metadata}->>'category_name', '')) = ${name}`,
        );
      }
    }

    if (query.categoryName) {
      const name = (await this.resolveCategoryName(organizationId, query.categoryName))
        .trim()
        .toLowerCase();
      if (name === 'uncategorized') {
        conditions.push(
          sql`${products.categoryId} is null and coalesce(${products.metadata}->>'category_name','') = ''`,
        );
      } else {
        conditions.push(
          sql`lower(coalesce(${productCategories.name}, ${products.metadata}->>'category_name', '')) = ${name}`,
        );
      }
    }

    if (query.isActive !== undefined) {
      conditions.push(eq(products.isActive, query.isActive));
    } else if (!query.includeInactive && !query.trash && !needs?.list.includes('inactive')) {
      conditions.push(eq(products.isActive, true));
    }

    if (query.type) {
      conditions.push(eq(products.type, query.type));
    }

    if (query.search) {
      const q = `%${query.search.trim()}%`;
      // The ILIKE OR below reads every product row (and its metadata JSON) per search, twice
      // (count + page). This prefilter lets products_search_text_trgm_idx find the candidates;
      // the OR stays as the exact check. The category arm uses the same join key (id), so the
      // matching categories are looked up once instead of being joined per product.
      const matchingCategories = await this.databaseService.db
        .select({ id: productCategories.id })
        .from(productCategories)
        .where(ilike(productCategories.name, q));
      conditions.push(
        productSearchPrefilter(
          q,
          matchingCategories.map((c) => c.id),
        ),
      );
      conditions.push(
        or(
          ilike(products.name, q),
          ilike(products.description, q),
          ilike(products.slug, q),
          ilike(productCategories.name, q),
          sql`${products.metadata}->>'product_name' ilike ${q}`,
          sql`${products.metadata}->>'block_name' ilike ${q}`,
          sql`${products.metadata}->>'color' ilike ${q}`,
          sql`${products.metadata}->>'category_name' ilike ${q}`,
        )!,
      );
    }

    const whereClause = and(...conditions);

    // Count and page are independent reads of the same filter: run them together.
    const countQuery = this.databaseService.db
      .select({ count: sql<number>`count(*)::int` })
      .from(products)
      .leftJoin(
        productCategories,
        eq(products.categoryId, productCategories.id),
      )
      .where(whereClause);

    const itemsQuery = this.databaseService.db
      .select({
        id: products.id,
        organizationId: products.organizationId,
        type: products.type,
        name: products.name,
        slug: products.slug,
        description: products.description,
        categoryId: products.categoryId,
        categoryName: productCategories.name,
        basePrice: products.basePrice,
        pricingType: products.pricingType,
        unit: products.unit,
        currency: products.currency,
        hsnCode: products.hsnCode,
        taxRatePct: products.taxRatePct,
        images: products.images,
        videos: products.videos,
        metadata: products.metadata,
        isActive: products.isActive,
        source: products.source,
        externalId: products.externalId,
        embedStatus: products.embedStatus,
        syncedAt: products.syncedAt,
        createdAt: products.createdAt,
        updatedAt: products.updatedAt,
      })
      .from(products)
      .leftJoin(
        productCategories,
        eq(products.categoryId, productCategories.id),
      )
      .where(whereClause)
      .limit(limit)
      .offset(offset);
    const [[countResult], items] = await Promise.all([countQuery, itemsQuery]);

    // Mirrored products may still have category only in Meili metadata until
    // the next catalog sync assigns categoryId.
    const enriched = items.map((item) => {
      const meta = (item.metadata || {}) as Record<string, any>;
      const fromMeta =
        typeof meta.category_name === 'string'
          ? meta.category_name.trim()
          : '';
      return {
        ...item,
        categoryName: item.categoryName || fromMeta || null,
      };
    });

    const payload = lite
      ? enriched.map((item) => ({
          ...item,
          images: Array.isArray(item.images) ? item.images.slice(0, 3) : [],
          videos: [],
          // Only the "made from a vendor product" flag (list badge); never the vendor link itself.
          metadata:
            (item.metadata as Record<string, unknown> | null)?.source === 'vendor_offering'
              ? { source: 'vendor_offering' }
              : {},
        }))
      : enriched;

    return {
      items: payload,
      total: countResult?.count || 0,
      page,
      limit,
    };
  }

  async findOne(organizationId: string, id: string) {
    const useLocal = await this.shouldUseLocalMirror(organizationId);
    const extApi = useLocal
      ? null
      : await this.getExternalApiConfig(organizationId);

    if (extApi && extApi.searchUrl && extApi.apiKey) {
      // For external APIs, we query by id using the Meilisearch documents endpoint
      try {
        const docUrl = extApi.searchUrl.replace(
          /\/search$/,
          `/documents/${id}`,
        );
        const response = await timedFetch(docUrl, {
          method: 'GET',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${extApi.apiKey}`,
          },
        }, 'product-api');
        if (response.ok) {
          const hit = await response.json();
          if (hit && hit.id) {
            const media = mapExternalHitMedia(hit.image);
            return {
              id: String(hit.id),
              organizationId,
              type: 'product',
              name: hit.product_name
                ? `${hit.product_name} (${hit.category_name || ''} - Block ${hit.block_name || ''})`
                : hit.block_name || 'Unknown Block',
              slug: `ext-${hit.id}`,
              description: externalProductDescription(hit),
              categoryId: null,
              categoryName: hit.category_name || null,
              basePrice: hit.price ? String(hit.price) : '0',
              pricingType: 'unit',
              unit: 'sqft',
              currency: 'INR',
              images: media.images,
              videos: media.videos,
              metadata: hit,
              isActive: true,
              createdAt: hit.created_at ? new Date(hit.created_at) : new Date(),
              updatedAt: hit.updated_at ? new Date(hit.updated_at) : new Date(),
            };
          }
        }
      } catch (err) {
        console.error('Failed to fetch single product from external API', err);
      }
    }

    const isUuid =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        id,
      );

    const selectShape = {
      id: products.id,
      organizationId: products.organizationId,
      type: products.type,
      name: products.name,
      slug: products.slug,
      description: products.description,
      categoryId: products.categoryId,
      categoryName: productCategories.name,
      basePrice: products.basePrice,
      pricingType: products.pricingType,
      unit: products.unit,
      currency: products.currency,
      hsnCode: products.hsnCode,
      taxRatePct: products.taxRatePct,
      categoryHsnCode: productCategories.hsnCode,
      categoryTaxRatePct: productCategories.taxRatePct,
      images: products.images,
      videos: products.videos,
      metadata: products.metadata,
      isActive: products.isActive,
      source: products.source,
      externalId: products.externalId,
      embedStatus: products.embedStatus,
      embedError: products.embedError,
      syncedAt: products.syncedAt,
      createdAt: products.createdAt,
      updatedAt: products.updatedAt,
    };

    const [product] = await this.databaseService.db
      .select(selectShape)
      .from(products)
      .leftJoin(
        productCategories,
        eq(products.categoryId, productCategories.id),
      )
      .where(
        and(
          eq(products.organizationId, organizationId),
          isNull(products.deletedAt),
          isUuid ? eq(products.id, id) : eq(products.externalId, id),
        ),
      )
      .limit(1);

    if (!product) {
      throw new NotFoundException(`Product with ID ${id} not found`);
    }

    const meta = (product.metadata || {}) as Record<string, any>;
    const fromMeta =
      typeof meta.category_name === 'string' ? meta.category_name.trim() : '';
    return {
      ...product,
      categoryName: product.categoryName || fromMeta || null,
    };
  }

  async update(organizationId: string, id: string, dto: UpdateProductDto, actor?: ProductActor) {
    // Check existence
    const existing = await this.findOne(organizationId, id);
    const productId = existing.id;
    if (dto.metadataPatch && typeof dto.metadataPatch === 'object') {
      const merged: Record<string, any> = { ...((dto.metadata ?? existing.metadata) || {}) };
      for (const [k, v] of Object.entries(dto.metadataPatch)) {
        if (v === null) delete merged[k];
        else merged[k] = v;
      }
      dto = { ...dto, metadata: merged };
    }

    const updateValues: Partial<typeof products.$inferInsert> = {};

    if (dto.type !== undefined) updateValues.type = dto.type;
    if (dto.name !== undefined) {
      updateValues.name = dto.name;
      const baseSlug = this.generateSlug(dto.name);
      updateValues.slug = `${baseSlug}-${Math.random().toString(36).substring(2, 7)}`;
    }
    if (dto.description !== undefined)
      updateValues.description = dto.description;
    if (dto.categoryId !== undefined)
      updateValues.categoryId = dto.categoryId || null;
    if (dto.basePrice !== undefined)
      updateValues.basePrice = dto.basePrice.toString();
    if (dto.pricingType !== undefined)
      updateValues.pricingType = dto.pricingType;
    if (dto.unit !== undefined) updateValues.unit = dto.unit;
    if (dto.currency !== undefined) updateValues.currency = dto.currency;
    if (dto.images !== undefined) updateValues.images = dto.images;
    if (dto.metadata !== undefined) updateValues.metadata = dto.metadata;
    Object.assign(updateValues, taxFieldValues(dto));
    if (dto.isActive !== undefined) {
      updateValues.isActive = dto.isActive;
      if (dto.isActive !== existing.isActive) {
        // Starts (or cancels) the inactive-product media purge clock.
        updateValues.deactivatedAt = dto.isActive ? null : new Date();
        if (dto.isActive) updateValues.mediaPurgedAt = null;
      }
    }

    updateValues.updatedAt = new Date();

    const imagesChanged =
      dto.images !== undefined &&
      [...(existing.images || [])].sort().join('|') !==
        [...(dto.images || [])].sort().join('|');
    if (imagesChanged) {
      updateValues.embedStatus = (dto.images || []).length
        ? 'pending'
        : 'skipped';
      updateValues.embedError = null;
    }

    const [updatedProduct] = await this.databaseService.db
      .update(products)
      .set(updateValues)
      .where(
        and(
          eq(products.organizationId, organizationId),
          eq(products.id, productId),
        ),
      )
      .returning();

    const changes = productChanges(existing as Record<string, any>, dto as Record<string, any>);
    if (Object.keys(changes).length) {
      await this.recordChange(organizationId, productId, actor, 'updated', { changes });
    }

    const revived = dto.isActive === true && existing.isActive === false;
    if (imagesChanged) {
      await this.embeddingService.enqueueEmbed(organizationId, productId, {
        force: true,
      });
    } else if (revived && updatedProduct) {
      // D0: vectors of inactive lots are purged, so a lot switched back on is embedded again.
      await this.embeddingService
        .enqueueVectorsForRevivedProduct(organizationId, productId)
        .catch((err: any) => this.logger.warn(`revive embed queue failed ${productId}: ${err?.message || err}`));
    } else if (updatedProduct) {
      // D0: any change to a searchable field (name, description, category, colour, catalog
      // category name) re-queues the text vector; debounced, and skipped by content hash.
      await this.embeddingService
        .enqueueTextReembedIfChanged(organizationId, productId, existing as any, updatedProduct as any)
        .catch((err: any) => this.logger.warn(`text re-embed queue failed ${productId}: ${err?.message || err}`));
    }

    return updatedProduct;
  }

  async remove(organizationId: string, id: string, actor?: ProductActor) {
    const existing = await this.findOne(organizationId, id);

    const [deletedProduct] = await this.databaseService.db
      .update(products)
      .set({
        deletedAt: new Date(),
        isActive: false,
        deactivatedAt: new Date(),
      })
      .where(
        and(eq(products.organizationId, organizationId), eq(products.id, id)),
      )
      .returning();

    await this.recordChange(organizationId, id, actor, 'deleted', { name: existing.name });
    return { id: deletedProduct.id, success: true };
  }

  /** Bring a deleted product back (active again). */
  async restore(organizationId: string, id: string, actor?: ProductActor) {
    const [row] = await this.databaseService.db
      .update(products)
      .set({ deletedAt: null, isActive: true, deactivatedAt: null, updatedAt: new Date() })
      .where(
        and(
          eq(products.organizationId, organizationId),
          eq(products.id, id),
          sql`${products.deletedAt} IS NOT NULL`,
        ),
      )
      .returning({ id: products.id, name: products.name });
    if (!row) throw new NotFoundException('No deleted product with this id');
    await this.recordChange(organizationId, id, actor, 'restored', { name: row.name });
    // D0: its vectors were purged while it was deleted.
    await this.embeddingService
      .enqueueVectorsForRevivedProduct(organizationId, id)
      .catch((err: any) => this.logger.warn(`restore embed queue failed ${id}: ${err?.message || err}`));
    return { id: row.id, success: true };
  }

  /** Needs filter for this org: known needs + its photo types and product fields. */
  private async parseNeedsFor(organizationId: string, raw: unknown) {
    const [org] = await this.databaseService.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    const settings = (org?.settings || {}) as Record<string, unknown>;
    const media = resolveProductMediaSettings(settings.productMedia);
    const list = parseProductNeeds(raw, media.kinds.map((k) => k.key));
    return list.length
      ? { list, fields: resolveProductFieldSettings(settings.productFields), kinds: media.kinds }
      : null;
  }

  /**
   * Counts for the "what is missing" chips: active products with no photo, no video, no photo of
   * each photo type, no category, no price, empty required details; plus inactive and deleted.
   */
  async getNeedsCounts(organizationId: string, productId?: string) {
    const [org] = await this.databaseService.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    const settings = (org?.settings || {}) as Record<string, unknown>;
    const media = resolveProductMediaSettings(settings.productMedia);
    const fields = resolveProductFieldSettings(settings.productFields);
    const needs = [
      ...FIXED_PRODUCT_NEEDS.filter((n) => n !== 'inactive'),
      ...media.kinds.map((k) => `${MISSING_KIND_PREFIX}${k.key}`),
    ];
    const live = and(
      eq(products.organizationId, organizationId),
      isNull(products.deletedAt),
      productId ? eq(products.id, productId) : undefined,
    );
    const [row] = (await this.databaseService.db
      .select({
        active: sql<number>`count(*) FILTER (WHERE ${products.isActive} = true)::int`,
        inactive: sql<number>`count(*) FILTER (WHERE ${products.isActive} = false)::int`,
        ...Object.fromEntries(
          needs.map((n, i) => [
            `n${i}`,
            productId
              ? sql<number>`count(*) FILTER (WHERE ${productNeedCondition(n, fields)})::int`
              : sql<number>`count(*) FILTER (WHERE ${products.isActive} = true AND ${productNeedCondition(n, fields)})::int`,
          ]),
        ),
      })
      .from(products)
      .where(live)) as Array<Record<string, number>>;
    const [trash] = await this.databaseService.db
      .select({ n: sql<number>`count(*)::int` })
      .from(products)
      .where(and(eq(products.organizationId, organizationId), sql`${products.deletedAt} IS NOT NULL`));
    const label = (n: string) => {
      if (n.startsWith(MISSING_KIND_PREFIX)) {
        const k = media.kinds.find((x) => `${MISSING_KIND_PREFIX}${x.key}` === n);
        return `No ${k?.label ?? n.slice(MISSING_KIND_PREFIX.length)} photo`;
      }
      return {
        no_photo: 'No photo',
        no_video: 'No video',
        no_category: 'No category',
        no_price: 'No price',
        missing_details: 'Details missing',
      }[n] as string;
    };
    return {
      activeProducts: row?.active ?? 0,
      needs: [
        ...needs.map((n, i) => ({ need: n, label: label(n), count: row?.[`n${i}`] ?? 0 })),
        { need: 'inactive', label: 'Inactive', count: row?.inactive ?? 0 },
      ],
      deleted: trash?.n ?? 0,
    };
  }

  /** What one product is missing (badges on the product page). */
  async getProductNeeds(organizationId: string, productId: string) {
    const counts = await this.getNeedsCounts(organizationId, productId);
    return counts.needs.filter((n) => n.count > 0).map(({ need, label }) => ({ need, label }));
  }

  /** Who changed what on a product (newest first). */
  async getHistory(organizationId: string, productId: string, limit = 50) {
    const rows = await this.databaseService.db
      .select({
        id: productChangeLog.id,
        action: productChangeLog.action,
        details: productChangeLog.details,
        via: productChangeLog.via,
        createdAt: productChangeLog.createdAt,
        userId: productChangeLog.userId,
        userName: users.name,
      })
      .from(productChangeLog)
      .leftJoin(users, eq(users.id, productChangeLog.userId))
      .where(and(eq(productChangeLog.organizationId, organizationId), eq(productChangeLog.productId, productId)))
      .orderBy(sql`${productChangeLog.createdAt} desc`)
      .limit(Math.min(200, Math.max(1, limit)));
    return rows;
  }

  /** Add a line to a product's history; never fails the change itself. */
  async recordChange(
    organizationId: string,
    productId: string,
    actor: ProductActor | undefined,
    action: string,
    details: Record<string, unknown> = {},
  ) {
    try {
      await this.databaseService.db.insert(productChangeLog).values({
        organizationId,
        productId,
        userId: actor?.userId || null,
        via: actor?.via || 'web',
        action,
        details,
      });
    } catch (err: any) {
      this.logger.warn(`product history write failed ${productId}: ${err?.message || err}`);
    }
  }

  /**
   * AI Extraction: Matches product name or slug inside conversations/messages
   */
  async aiExtract(organizationId: string, text: string) {
    const allProducts = await this.databaseService.db
      .select({
        id: products.id,
        name: products.name,
        slug: products.slug,
        type: products.type,
        basePrice: products.basePrice,
        currency: products.currency,
        unit: products.unit,
      })
      .from(products)
      .where(
        and(
          eq(products.organizationId, organizationId),
          eq(products.isActive, true),
          isNull(products.deletedAt),
        ),
      );

    const extracted: Array<{
      product: (typeof allProducts)[0];
      quantity: number;
      matchedKeyword: string;
    }> = [];

    const lowerText = text.toLowerCase();

    for (const item of allProducts) {
      const nameKey = item.name.toLowerCase();
      const slugKey = item.slug.split('-')[0].toLowerCase(); // Match base slug name

      let matchedIndex = lowerText.indexOf(nameKey);
      let matchedKeyword = item.name;

      if (matchedIndex === -1 && slugKey.length > 3) {
        matchedIndex = lowerText.indexOf(slugKey);
        matchedKeyword = slugKey;
      }

      if (matchedIndex !== -1) {
        // Attempt to parse number/quantity preceding the keyword
        const precedingText = lowerText
          .substring(Math.max(0, matchedIndex - 15), matchedIndex)
          .trim();
        const numberMatches = precedingText.match(/(\d+)\s*$/);
        const quantity = numberMatches ? parseInt(numberMatches[1], 10) : 1;

        extracted.push({
          product: item,
          quantity,
          matchedKeyword,
        });
      }
    }

    return {
      extracted,
      rawText: text,
      extractedAt: new Date(),
    };
  }

  private async readImageReachabilityCache(
    cacheKey: string,
  ): Promise<'ok' | 'bad' | null> {
    try {
      const cached = await this.redisService.get(cacheKey);
      if (cached === 'ok' || cached === 'bad') return cached;
      return null;
    } catch (err: any) {
      this.logger.warn(
        `Image reachability cache read failed: ${err?.message || err}`,
      );
      return null;
    }
  }

  private async writeImageReachabilityCache(
    cacheKey: string,
    value: 'ok' | 'bad',
  ): Promise<void> {
    try {
      await this.redisService.set(
        cacheKey,
        value,
        value === 'ok'
          ? IMAGE_REACHABLE_TTL_OK_SECONDS
          : IMAGE_REACHABLE_TTL_BAD_SECONDS,
      );
    } catch (err: any) {
      this.logger.warn(
        `Image reachability cache write failed: ${err?.message || err}`,
      );
    }
  }

  /**
   * Keep reachable image URLs (probe + Redis cache).
   * Fail-open on probe `unknown` / Redis errors so transient issues don't
   * stop all WhatsApp photo sends.
   */
  private async filterReachableImageUrls(urls: string[]): Promise<string[]> {
    const unique = [...new Set(urls.map((u) => u?.trim()).filter(Boolean))];
    if (unique.length === 0) return [];

    const checked = await Promise.all(
      unique.map(async (url) => {
        const cacheKey = imageReachabilityCacheKey(url);
        const cached = await this.readImageReachabilityCache(cacheKey);
        if (cached === 'ok') return url;
        if (cached === 'bad') return null;

        const reachability = await probeImageUrl(url);
        if (reachability === 'ok') {
          await this.writeImageReachabilityCache(cacheKey, 'ok');
          return url;
        }
        if (reachability === 'bad') {
          await this.writeImageReachabilityCache(cacheKey, 'bad');
          return null;
        }
        // unknown (timeout/5xx/blocked HEAD): keep URL, do not poison cache
        this.logger.warn(
          `Image probe inconclusive; keeping URL for AI send: ${url.slice(0, 120)}`,
        );
        return url;
      }),
    );

    return checked.filter((url): url is string => !!url);
  }

  /**
   * AI catalog replies must have a real photo to send on WhatsApp.
   * - Drop products with no photo URLs (video-only / empty)
   * - Drop products whose listed photos are all confirmed 404/410
   * - Keep products with ≥1 live (or inconclusive) photo URL
   */
  private async filterProductsWithLiveImages<
    T extends {
      id?: string;
      name?: string;
      images?: string[] | null;
      videos?: string[] | null;
    },
  >(items: T[]): Promise<T[]> {
    // Only the photos a reply can send are probed, and all products at once: probing every photo of
    // 20 products one by one took 10-20 s per search.
    const checked = await Promise.all(
      items.map(async (item) => {
        const images = Array.isArray(item.images)
          ? item.images.filter(
              (url): url is string =>
                typeof url === 'string' && url.trim().length > 0 && !isProductVideoUrl(url),
            )
          : [];
        // Video-only / no-photo products are never useful for photo search replies.
        if (images.length === 0) return null;
        const first = images.slice(0, LIVE_PROBE_PHOTOS);
        const live = await this.filterReachableImageUrls(first);
        if (live.length === 0) return null;
        return { ...item, images: [...live, ...images.slice(LIVE_PROBE_PHOTOS)] };
      }),
    );
    const kept = checked.filter((x): x is NonNullable<typeof x> => !!x) as T[];

    const dropped = items.length - kept.length;
    if (dropped > 0) {
      this.logger.debug(
        `Dropped ${dropped}/${items.length} AI product hit(s) without usable photos`,
      );
    }
    return kept;
  }

  /**
   * Load products by id (local DB first, then external API for missing ids).
   * Preserves the request order of `ids`.
   */
  async findManyByIds(organizationId: string, ids: string[]) {
    const uniqueIds = [...new Set(ids.map(String).filter(Boolean))];
    if (uniqueIds.length === 0) return [];

    const uuidRe =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    const localIds = uniqueIds.filter((id) => uuidRe.test(id));

    let localItems: any[] = [];
    if (localIds.length > 0) {
      localItems = await this.databaseService.db
        .select({
          id: products.id,
          organizationId: products.organizationId,
          type: products.type,
          name: products.name,
          slug: products.slug,
          description: products.description,
          categoryId: products.categoryId,
          categoryName: productCategories.name,
          basePrice: products.basePrice,
          pricingType: products.pricingType,
          unit: products.unit,
          currency: products.currency,
          images: products.images,
          videos: products.videos,
          metadata: products.metadata,
          isActive: products.isActive,
          source: products.source,
          externalId: products.externalId,
          embedStatus: products.embedStatus,
          createdAt: products.createdAt,
          updatedAt: products.updatedAt,
        })
        .from(products)
        .leftJoin(
          productCategories,
          eq(products.categoryId, productCategories.id),
        )
        .where(
          and(
            eq(products.organizationId, organizationId),
            inArray(products.id, localIds),
            isNull(products.deletedAt),
            eq(products.isActive, true),
          ),
        );
    }

    const byId = new Map(localItems.map((p) => [String(p.id), p as any]));
    const missing = uniqueIds.filter((id) => !byId.has(id));

    for (const id of missing) {
      try {
        const item = await this.findOne(organizationId, id);
        if (item && (item as any).isActive !== false) {
          byId.set(String(item.id), item);
        }
      } catch {
        // skip missing / deleted
      }
    }

    return uniqueIds.map((id) => byId.get(id)).filter(Boolean);
  }

  /**
   * The unit most of the org's priced active products are sold in (e.g. "sqft") — the unit a budget
   * ask is read in. Null when the catalog has no priced product.
   */
  async mainPriceUnit(organizationId: string): Promise<string | null> {
    const rows = await this.databaseService.db
      .select({ unit: sql<string>`lower(coalesce(${products.unit}, 'pcs'))` })
      .from(products)
      .where(
        and(
          eq(products.organizationId, organizationId),
          eq(products.isActive, true),
          isNull(products.deletedAt),
          sql`${products.basePrice} > 0`,
        ),
      )
      .groupBy(sql`1`)
      .orderBy(sql`count(*) DESC`)
      .limit(1);
    return rows[0]?.unit ? String(rows[0].unit) : null;
  }

  /**
   * Active products priced inside a budget (Price on Request excluded), for a budget ask whose
   * search found nothing in range. Cheapest first when asked; otherwise nearest the top of the
   * budget first (a ₹100–150 budget sees ₹150 stones before ₹60 ones). Local catalog only.
   */
  async findInPriceRange(
    organizationId: string,
    price: PriceFilter,
    opts: { categoryName?: string; color?: string; limit?: number } = {},
  ): Promise<any[]> {
    const conds = [
      eq(products.organizationId, organizationId),
      eq(products.isActive, true),
      isNull(products.deletedAt),
      sql`${products.basePrice} > 0`,
    ];
    if (price.minPrice !== undefined) conds.push(sql`${products.basePrice} >= ${price.minPrice}`);
    if (price.maxPrice !== undefined) conds.push(sql`${products.basePrice} <= ${price.maxPrice}`);
    if (price.unit?.trim()) {
      conds.push(
        sql`lower(coalesce(${products.unit}, 'pcs')) = ${price.unit.trim().toLowerCase()}`,
      );
    }
    if (opts.categoryName?.trim()) {
      conds.push(
        sql`lower(coalesce(${productCategories.name}, ${products.metadata}->>'category_name', '')) = ${opts.categoryName.trim().toLowerCase()}`,
      );
    }
    if (opts.color?.trim()) {
      conds.push(sql`lower(coalesce(${products.metadata}->>'color', '')) = ${opts.color.trim().toLowerCase()}`);
    }
    const rows = await this.databaseService.db
      .select({ id: products.id })
      .from(products)
      .leftJoin(productCategories, eq(products.categoryId, productCategories.id))
      .where(and(...conds))
      .orderBy(price.cheapest ? asc(products.basePrice) : sql`${products.basePrice} DESC`)
      .limit(Math.max(1, Math.min(opts.limit ?? 30, 60)));
    if (rows.length === 0) return [];
    return this.findManyByIds(
      organizationId,
      rows.map((r) => String(r.id)),
    );
  }

  async aiLookup(
    organizationId: string,
    conversationId: string,
    query: string,
    categoryName?: string,
    color?: string,
    preferredProductIds?: string[],
    memoryHints?: string[],
    customerImages?: InboundCustomerImageRef[],
    opts?: {
      limit?: number;
      /** Budget ask: only products priced inside it (cheapest first when asked). */
      price?: PriceFilter | null;
      /** Varieties the customer turned down — never returned. */
      exclude?: string[];
      /** Where the search came from, for the search log. */
      source?: 'ai_chat' | 'test';
    },
  ): Promise<{
    items: any[];
    total: number;
    page: number;
    limit?: number;
    matchMode: AiProductMatchMode;
    resolvedQuery: string;
    /** The result holds the product the AI asked for by name this turn (not a memory hint). */
    namedMatch: boolean;
    /** Smart engine only: what the sales AI should say about this result. */
    discoveryHint?: string;
    /** Smart engine only: how the search read the request and why it chose these. */
    explain?: DiscoverySearchResult['explain'];
  }> {
    const preferredIds = [
      ...new Set((preferredProductIds || []).map(String).filter(Boolean)),
    ];
    if (categoryName?.trim()) {
      categoryName = await this.resolveCategoryName(organizationId, categoryName);
    }

    // Smart engine (AI Orchestration → Product Discovery). External-API catalogs keep the path below.
    if (
      (await this.shouldUseLocalMirror(organizationId)) &&
      (await this.discovery.getSettings(organizationId)).engine === 'smart'
    ) {
      return this.discovery.search({
        organizationId,
        conversationId,
        query: query || '',
        category: categoryName || '',
        color: color || '',
        preferredProductIds: preferredIds,
        memoryHints: memoryHints || [],
        customerImages: customerImages || [],
        limit: opts?.limit,
        price: opts?.price,
        exclude: opts?.exclude,
        source: opts?.source,
        loadByIds: (org, ids) => this.findManyByIds(org, ids),
        filterLiveImages: (items) => this.filterProductsWithLiveImages(items),
      });
    }

    // Language-agnostic: try memory hints + short query + sliding windows.
    // Never send a full chat sentence as the only Meili `q`.
    const candidates = buildCatalogQueryCandidates({
      query,
      categoryName,
      color,
      memoryHints,
    });
    const catalogQuery = candidates[0] || '';
    if ((query || '').trim() && catalogQuery !== (query || '').trim()) {
      this.logger.log(
        `[aiLookup] Chatty/long query "${query}" → candidates [${candidates.join(' | ')}]`,
      );
    }

    const querySignature = JSON.stringify({
      query: catalogQuery || '',
      candidates,
      categoryName: categoryName || '',
      color: color || '',
      preferredProductIds: preferredIds,
      customerImageCount: customerImages?.length || 0,
      price: opts?.price || null,
      exclude: opts?.exclude || [],
    });

    let page = 1;
    if (conversationId) {
      const cacheKey = `ai_search:${conversationId}`;
      const lastStateStr = await this.redisService.get(cacheKey);
      if (lastStateStr) {
        try {
          const lastState = JSON.parse(lastStateStr);
          if (lastState.signature === querySignature) {
            page = lastState.page + 1;
          }
        } catch (e) {
          // ignore parse error
        }
      }
      await this.redisService.set(
        cacheKey,
        JSON.stringify({ signature: querySignature, page }),
        3600,
      );
    }

    // Fetch extra candidates so 404 image filtering still leaves enough results.
    const candidateLimit = 10;
    // WhatsApp: lead with best matches — at most 3 products in the reply. The chat AI asks for the
    // whole candidate pool and picks varieties / unseen lots itself (product-share.util.ts).
    const aiLimit = Math.min(candidateLimit, Math.max(1, opts?.limit ?? 3));
    let matchMode: AiProductMatchMode = 'exact';
    let result = { items: [] as any[], total: 0, page, limit: candidateLimit };
    let matchedQuery = catalogQuery;
    let photoPassItems: any[] = [];
    let photoPassCaption = '';

    // Pass 0 — customer photo → vision caption → vector match
    const inboundImages = (customerImages || []).slice(0, 2);
    if (inboundImages.length > 0) {
      for (const img of inboundImages) {
        try {
          const similar = await this.embeddingService.searchSimilarByImage(
            organizationId,
            img,
            candidateLimit,
          );
          if (similar.length > 0) {
            const ids = similar.map((s) => s.productId);
            const distanceById = new Map(
              similar.map((s) => [String(s.productId), Number(s.distance)]),
            );
            const vectorItems = await this.findManyByIds(organizationId, ids);
            if (vectorItems.length > 0) {
              // Keep vector distance order (best match first) + expose rank to AI.
              photoPassItems = vectorItems.map((p: any, idx: number) => ({
                ...p,
                matchDistance: distanceById.get(String(p.id)),
                matchRank: idx + 1,
              }));
              photoPassCaption =
                similar[0]?.visualCaption?.slice(0, 120) ||
                (typeof similar[0]?.distance === 'number'
                  ? `CLIP dist=${similar[0].distance.toFixed(3)}`
                  : 'customer photo match');
              this.logger.log(
                `[aiLookup] Photo-pass hit (${vectorItems.length}) ${photoPassCaption} order=${photoPassItems
                  .slice(0, 3)
                  .map(
                    (p: any) =>
                      `${p.name}:{d=${p.matchDistance?.toFixed?.(3) ?? '?'}}`,
                  )
                  .join(' > ')}`,
              );
              break;
            }
          }
        } catch (err: any) {
          this.logger.warn(
            `[aiLookup] Photo-pass failed: ${err?.message || err}`,
          );
        }
      }
    }

    // AI orchestration redesign — real hybrid search (see
    // ai-orchestration-redesign/04-market-research-and-best-practices.md §9). Only meaningful for
    // local-mirror orgs — external-API (Meilisearch-backed) orgs keep using findAll unchanged.
    const useLocalMirror = await this.shouldUseLocalMirror(organizationId);

    const tryHybridSearch = async (
      q: string,
      opts: { categoryName?: string; color?: string; usePage: number },
    ): Promise<{ items: any[]; total: number; page: number; limit: number } | null> => {
      if (!useLocalMirror || !q.trim()) return null;
      try {
        const hits = await this.embeddingService.hybridSearchByText(
          organizationId,
          q,
          { categoryName: opts.categoryName, color: opts.color, limit: candidateLimit },
        );
        if (hits.length === 0) return null;
        const scoreById = new Map(
          hits.map((h) => [String(h.productId), h.rrfScore]),
        );
        const items = await this.findManyByIds(
          organizationId,
          hits.map((h) => h.productId),
        );
        if (items.length === 0) return null;
        // Keep RRF fusion order (best-fused-match first), not findManyByIds' own order.
        const ranked = items
          .map((p: any) => ({ ...p, matchScore: scoreById.get(String(p.id)) }))
          .sort((a, b) => (b.matchScore ?? 0) - (a.matchScore ?? 0));
        return { items: ranked, total: ranked.length, page: opts.usePage, limit: candidateLimit };
      } catch (err: any) {
        this.logger.warn(`[aiLookup] Hybrid search failed, falling back: ${err?.message || err}`);
        return null;
      }
    };

    const trySearch = async (
      q: string,
      opts: {
        categoryName?: string;
        color?: string;
        usePage: number;
        asSimilar?: boolean;
      },
    ) => {
      let attempt = await tryHybridSearch(q, opts);
      let hybridHit = !!attempt;
      if (!attempt) {
        attempt = await this.findAll(organizationId, {
          search: q,
          categoryName: opts.categoryName,
          color: opts.color,
          isActive: true,
          limit: candidateLimit,
          page: opts.usePage,
        });
      }
      if (
        attempt.items.length === 0 &&
        (opts.categoryName || opts.color)
      ) {
        attempt = await this.findAll(organizationId, {
          search: q || `${opts.categoryName || ''} ${opts.color || ''}`.trim(),
          isActive: true,
          limit: candidateLimit,
          page: opts.usePage,
        });
        hybridHit = false;
        if (attempt.items.length > 0) opts.asSimilar = true;
      }
      if (attempt.items.length > 0) {
        result = attempt;
        matchedQuery = q;
        // A hybrid hit already fuses keyword + semantic signal, so it's a "similar" match in the
        // same sense the old vector-fallback pass was — not a guaranteed exact substring hit.
        if (opts.asSimilar || hybridHit) matchMode = 'similar';
        else matchMode = 'exact';
        return true;
      }
      return false;
    };

    // Never Meili-search with empty `q` — that dumps the catalog (blind pitch).
    const tryQueries = candidates.filter((q) => q && q.trim());

    // Pass 1 — exact-ish: candidates with caller's category/color filters
    for (let i = 0; i < tryQueries.length; i++) {
      const hit = await trySearch(tryQueries[i], {
        categoryName,
        color,
        usePage: i === 0 ? page : 1,
        asSimilar: i > 0,
      });
      if (hit) {
        if (i > 0) {
          this.logger.log(
            `[aiLookup] Exact-pass hit via candidate "${tryQueries[i]}"`,
          );
        }
        break;
      }
    }

    // Pass 2 — similar: same candidates, drop category/color filters
    if (result.items.length === 0 && (categoryName || color)) {
      for (const q of tryQueries) {
        const hit = await trySearch(q, {
          usePage: 1,
          asSimilar: true,
        });
        if (hit) {
          matchMode = 'similar';
          this.logger.log(
            `[aiLookup] Similar-pass hit via "${q}" (filters dropped)`,
          );
          break;
        }
      }
    }

    let preferredItems: any[] = [];
    if (preferredIds.length > 0) {
      preferredItems = await this.findManyByIds(organizationId, preferredIds);
    }

    let mergedItems = mergePreferredProducts(
      preferredItems,
      result.items,
      matchedQuery,
      categoryName,
      color,
    );

    // Prefer photo-pass when keyword found nothing, OR when this lookup is
    // photo-led (empty text query), OR when the customer actually sent a photo
    // this turn — vague keyword hits like "marble" must not replace visual matches.
    // …but never over the product the customer NAMED: an "absolute black" search that found Absolute
    // Black keeps it, even with a red-granite photo earlier in the chat (prod 2026-11-03: the reply
    // said Absolute Black and attached K RED GRANITE photos). Named = the AI's own query this turn
    // only: a memory hint or the category ("Alaska White" on an Alaska ad lead) must not beat the
    // Statuario photo the customer just sent.
    const askedNames = askedNameQueries(query);
    if (photoPassItems.length > 0) {
      const photoLed = tryQueries.length === 0 && !catalogQuery;
      const hasCustomerPhotos = inboundImages.length > 0;
      const namedHit = hasExactNameMatch(mergedItems, askedNames);
      if (mergedItems.length === 0 || photoLed || (hasCustomerPhotos && !namedHit)) {
        mergedItems = photoPassItems;
        matchMode = 'similar';
        matchedQuery = photoPassCaption || matchedQuery;
        this.logger.log(
          `[aiLookup] Using photo-pass results (${mergedItems.length})${
            photoLed ? ' [photo-led]' : hasCustomerPhotos ? ' [customer-photo]' : ''
          }`,
        );
      }
    }

    // Pass 3 — soft similar: only preferred products that match the resolved query
    if (mergedItems.length === 0) {
      const relevantPreferred = preferredItems.filter((p) =>
        isProductRelevantToSearch(
          p,
          matchedQuery || catalogQuery,
          categoryName,
          color,
        ),
      );
      if (relevantPreferred.length > 0) {
        mergedItems = relevantPreferred;
        matchMode = 'similar';
        this.logger.log(
          `[aiLookup] Soft-similar via ${relevantPreferred.length} relevant preferred`,
        );
      }
    }

    // Pass 3b — text vector similarity (when no photo / keyword miss)
    if (mergedItems.length === 0) {
      const vectorQuery =
        catalogQuery ||
        tryQueries[0] ||
        [categoryName, color, query].filter(Boolean).join(' ').trim();
      if (vectorQuery) {
        try {
          const similar = await this.embeddingService.searchSimilarByText(
            organizationId,
            vectorQuery,
            candidateLimit,
          );
          if (similar.length > 0) {
            const ids = similar.map((s) => s.productId);
            const distanceById = new Map(
              similar.map((s) => [String(s.productId), Number(s.distance)]),
            );
            const vectorItems = await this.findManyByIds(organizationId, ids);
            if (vectorItems.length > 0) {
              mergedItems = vectorItems.map((p: any, idx: number) => ({
                ...p,
                matchDistance: distanceById.get(String(p.id)),
                matchRank: idx + 1,
              }));
              matchMode = 'similar';
              matchedQuery = vectorQuery;
              this.logger.log(
                `[aiLookup] Vector-pass hit via "${vectorQuery}" (${vectorItems.length})`,
              );
            }
          }
        } catch (err: any) {
          this.logger.warn(
            `[aiLookup] Vector pass failed: ${err?.message || err}`,
          );
        }
      }
    }

    // Budget + rejected names apply to every pass above (preferred and photo hits included). A
    // budget ask also lists the catalog by price ACROSS categories: the category is a preference,
    // not a lock — "usse kam range" on an Alaska ad lead must reach ₹80–150 Normal Granite, which
    // a category-locked search never saw (prod 2026-11-03).
    // The budget is in the catalog's main unit: a per-piece or per-slab price is not "under 150".
    let priceFilter = opts?.price || null;
    if (priceFilter && !priceFilter.unit) {
      const unit = await this.mainPriceUnit(organizationId).catch(() => null);
      if (unit) priceFilter = { ...priceFilter, unit };
    }
    const exclude = opts?.exclude || [];
    if (priceFilter || exclude.length > 0) {
      mergedItems = applyPriceFilter(excludeRejectedProducts(mergedItems, exclude), priceFilter);
      if (priceFilter) {
        let listing = excludeRejectedProducts(
          await this.findInPriceRange(organizationId, priceFilter, {
            color,
            limit: candidateLimit * 3,
          }),
          exclude,
        );
        // Still honour the words the AI asked ("white granite under 150"): matching stones first.
        // Its own query only — not a memory hint or the category, which would pull the ad's
        // category back to the top.
        const askedWords = (query || '').trim();
        if (askedWords && !isChattyCatalogQuery(askedWords)) {
          const fits = (p: any) => isProductRelevantToSearch(p, askedWords);
          listing = [...listing.filter(fits), ...listing.filter((p) => !fits(p))];
        }
        const foundInBudget = mergedItems.length;
        mergedItems = applyPriceFilter(
          mergeDistinctProducts(mergedItems, listing, priceFilter.cheapest ? undefined : categoryName),
          priceFilter,
        );
        if (foundInBudget === 0 && mergedItems.length > 0) matchMode = 'similar';
        this.logger.log(
          `[aiLookup] Price pass ${JSON.stringify(priceFilter)}: ${foundInBudget} found in budget, ${mergedItems.length} with the price list`,
        );
      }
    }

    // Pass 4 — honest empty (do NOT pitch unrelated catalog)
    if (mergedItems.length === 0) {
      matchMode = 'empty';
    }

    // product-discovery #3: a text search whose result IS the asked product (variety name match,
    // typo-tolerant) is exact — the hybrid search alone always says "similar". Exact hits go first.
    // Photo-led results stay "similar" (a look-alike, not the named product).
    const classify = (items: any[]): { items: any[]; mode: AiProductMatchMode } => {
      if (items.length === 0) return { items, mode: 'empty' };
      const usedPhoto = mergedItems === photoPassItems && photoPassItems.length > 0;
      const names = [catalogQuery, ...tryQueries].filter((q) => q && q.trim());
      if (usedPhoto || names.length === 0) return { items, mode: matchMode };
      const isExact = (p: any) => names.some((q) => varietyMatchesQuery(p.name, q));
      const exact = items.filter(isExact);
      if (exact.length === 0) return { items, mode: matchMode };
      return { items: [...exact, ...items.filter((p) => !isExact(p))], mode: 'exact' };
    };

    const finalize = (raw: any[]) => {
      const { items, mode } = classify(raw);
      const shown = items.slice(0, aiLimit);
      const usedPhoto = mergedItems === photoPassItems && photoPassItems.length > 0;
      return {
        ...result,
        items: shown,
        total: items.length,
        matchMode: mode,
        resolvedQuery: matchedQuery || catalogQuery || '',
        namedMatch: !usedPhoto && hasExactNameMatch(shown, askedNames),
      };
    };

    try {
      const liveItems = await this.filterProductsWithLiveImages(mergedItems);
      if (liveItems.length > 0) {
        return finalize(liveItems);
      }
      if (mergedItems.length > 0) {
        return finalize(mergedItems);
      }
      return finalize([]);
    } catch (err: any) {
      this.logger.error(
        `AI image reachability filter failed; returning unfiltered hits: ${err?.message || err}`,
      );
      return finalize(mergedItems);
    }
  }

  /** Runs one search exactly as the chat AI would, with the explanation (nothing is sent). */
  async testDiscoverySearch(
    organizationId: string,
    args: {
      query?: string;
      category?: string;
      color?: string;
      maxPrice?: unknown;
      minPrice?: unknown;
      cheapest?: unknown;
      imageUrl?: string;
    },
  ) {
    const price = normalizePriceFilter(args);
    const image = (args.imageUrl || '').trim();
    const res = await this.aiLookup(
      organizationId,
      '',
      (args.query || '').slice(0, 200),
      (args.category || '').slice(0, 120),
      (args.color || '').slice(0, 60),
      [],
      [],
      image ? [{ url: image }] : [],
      { limit: 12, ...(price ? { price } : {}), source: 'test' },
    );
    return {
      matchMode: res.matchMode,
      resolvedQuery: res.resolvedQuery,
      hint: res.discoveryHint ?? null,
      explain: res.explain ?? null,
      items: res.items.map((p: any) => ({
        id: p.id,
        name: p.name,
        categoryName: p.categoryName,
        basePrice: p.basePrice,
        unit: p.unit,
        image: p.images?.[0] ?? null,
        score: p.matchScore ?? null,
        visualScore: p.visualScore ?? null,
        distance: p.matchDistance ?? null,
        overBudget: !!p.overBudget,
        why: p.whyMatched ?? [],
      })),
    };
  }

  async discoveryOptions(organizationId: string) {
    const [categories, photos, health, fieldKeys, vectors] = await Promise.all([
      this.discovery.listCategoryNames(organizationId),
      this.embeddingService.photoIndexCoverage(organizationId),
      this.discovery.searchHealth(organizationId),
      this.discovery.listFieldKeys(organizationId),
      this.embeddingService.vectorModelCoverage(organizationId),
    ]);
    return { categories, photos, health, fieldKeys, vectors };
  }

  /** Every photo searchable; with patch embeddings on, their close-up crops too. */
  async indexAllProductPhotos(organizationId: string) {
    const photos = await this.embeddingService.enqueueMorePhotos(organizationId);
    const settings = await this.discovery.getSettings(organizationId);
    if (!settings.patchEmbeddings) return photos;
    const patches = await this.embeddingService.enqueuePatches(organizationId);
    return { ...photos, patchProducts: patches.products };
  }

  recentDiscoverySearches(organizationId: string) {
    return this.discovery.recentSearches(organizationId);
  }

  /**
   * AI Catalog/Quote Suggestions based on transcripts or notes
   */
  async aiSuggest(organizationId: string, transcript: string) {
    const extractionResult = await this.aiExtract(organizationId, transcript);
    const suggestedProducts = extractionResult.extracted.map((item) => ({
      ...item.product,
      quantity: item.quantity,
      confidenceScore: 0.95,
      reason: `Mentioned keyword "${item.matchedKeyword}" detected in the transcript.`,
    }));

    // If no direct keywords matched, fetch featured products or top items as general suggestion
    if (suggestedProducts.length === 0) {
      const defaultItems = await this.databaseService.db
        .select({
          id: products.id,
          name: products.name,
          type: products.type,
          basePrice: products.basePrice,
          currency: products.currency,
          unit: products.unit,
        })
        .from(products)
        .where(
          and(
            eq(products.organizationId, organizationId),
            eq(products.isActive, true),
            isNull(products.deletedAt),
          ),
        )
        .limit(3);

      return {
        suggestions: defaultItems.map((item) => ({
          ...item,
          quantity: 1,
          confidenceScore: 0.5,
          reason:
            'General popular item recommendation (no explicit keywords matched).',
        })),
        sourceTranscript: transcript,
      };
    }

    return {
      suggestions: suggestedProducts,
      sourceTranscript: transcript,
    };
  }
}

/** Who made a product change and from where (product history). */
export type ProductActor = { userId?: string | null; via?: 'web' | 'mobile' | 'mcp' | 'system' };

/** Actor from a request: the user, and web or the mobile app (X-Client: mobile). */
export function productActor(userId: string | undefined, client: string | undefined): ProductActor {
  return { userId: userId || null, via: String(client || '').toLowerCase() === 'mobile' ? 'mobile' : 'web' };
}

const TRACKED_FIELDS = [
  'name',
  'description',
  'type',
  'categoryId',
  'basePrice',
  'pricingType',
  'unit',
  'currency',
  'hsnCode',
  'taxRatePct',
  'isActive',
] as const;

/** Field → { from, to } for what an update really changed (metadata keys listed one by one). */
export function productChanges(
  before: Record<string, any>,
  dto: Record<string, any>,
): Record<string, { from: unknown; to: unknown }> {
  const out: Record<string, { from: unknown; to: unknown }> = {};
  const norm = (v: unknown) => (v === undefined || v === '' ? null : v);
  for (const f of TRACKED_FIELDS) {
    if (dto[f] === undefined) continue;
    const from = f === 'basePrice' ? Number(before[f] ?? 0) : norm(before[f]);
    const to = f === 'basePrice' ? Number(dto[f] ?? 0) : norm(dto[f]);
    if (from !== to) out[f] = { from, to };
  }
  if (dto.metadata && typeof dto.metadata === 'object') {
    const old = (before.metadata || {}) as Record<string, unknown>;
    const next = dto.metadata as Record<string, unknown>;
    for (const key of new Set([...Object.keys(old), ...Object.keys(next)])) {
      if (key === 'easystoneConversion') continue;
      const a = norm(old[key]);
      const b = norm(next[key]);
      if (JSON.stringify(a) !== JSON.stringify(b)) out[`details.${key}`] = { from: a, to: b };
    }
  }
  return out;
}
