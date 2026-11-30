import { definedOnly } from '../../shared/utils/defined-only.util.js';
import { normalizeCategoryKey } from './category-alias.util.js';
import { externalProductDescription } from './external-product-description.util.js';
import { Injectable, Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { organizations } from '../../core/database/schema/organizations.js';
import {
  productCategories,
  products,
} from '../../core/database/schema/products.js';
import { mapExternalHitMedia } from './external-product-media.util.js';
import { timedFetch } from '../../core/latency/timed-fetch.util.js';
import { ProductEmbeddingService } from './product-embedding.service.js';
import { ProductMediaMirrorService } from './product-media-mirror.service.js';
import {
  applyColourMap,
  readColourMap,
} from './discovery/discovery-repair.util.js';
import {
  applyMirrorMap,
  sourceMediaOfProduct,
  urlSetKey,
} from './product-media-mirror.util.js';
import {
  CATALOG_SYNC_JOB,
  CATALOG_SYNC_QUEUE,
  CATALOG_SYNC_SCHEDULER_JOB,
  clampSyncIntervalMinutes,
  DEFAULT_SYNC_INTERVAL_MINUTES,
  type CatalogSyncJobData,
} from './product-embed.constants.js';

type ProductApiSettings = {
  enabled?: boolean;
  searchUrl?: string;
  apiKey?: string;
  categoriesUrl?: string;
  syncIntervalMinutes?: number;
  lastCatalogSyncedAt?: string | null;
  lastCatalogSyncStatus?: string | null;
  lastCatalogSyncError?: string | null;
  lastCatalogSyncCounts?: {
    upserted?: number;
    deactivated?: number;
    embedQueued?: number;
  } | null;
};

@Injectable()
export class CatalogSyncService {
  private readonly logger = new Logger(CatalogSyncService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly embeddingService: ProductEmbeddingService,
    private readonly mediaMirror: ProductMediaMirrorService,
    @InjectQueue(CATALOG_SYNC_QUEUE)
    private readonly syncQueue: Queue<CatalogSyncJobData>,
  ) {}

  async ensureScheduler(): Promise<void> {
    await this.syncQueue.add(
      CATALOG_SYNC_SCHEDULER_JOB,
      { organizationId: '__scheduler__' },
      {
        jobId: 'catalog-sync-scheduler',
        repeat: { every: 60_000 },
        removeOnComplete: true,
        removeOnFail: { age: 3600 },
      },
    );
  }

  async scheduleOrgSyncsTick(): Promise<void> {
    const orgs = await this.db.db
      .select({ id: organizations.id, settings: organizations.settings })
      .from(organizations);

    const now = Date.now();
    for (const org of orgs) {
      const api = org.settings?.externalIntegrations?.productApi as
        ProductApiSettings | undefined;
      if (!api?.enabled || !api.searchUrl || !api.apiKey) continue;

      const intervalMs =
        clampSyncIntervalMinutes(api.syncIntervalMinutes) * 60_000;
      const last = api.lastCatalogSyncedAt
        ? Date.parse(api.lastCatalogSyncedAt)
        : 0;
      if (last && now - last < intervalMs - 5_000) continue;

      await this.enqueueOrgSync(org.id, false);
    }
  }

  async enqueueOrgSync(
    organizationId: string,
    manual = false,
  ): Promise<{ queued: boolean }> {
    // BullMQ rejects custom jobIds that contain ':'.
    const jobId = `catalog-sync-${organizationId}`;
    const existing = await this.syncQueue.getJob(jobId);
    if (existing) {
      const state = await existing.getState();
      // Dedup only while a run is still in-flight.
      if (state === 'active' || state === 'waiting' || state === 'delayed') {
        return { queued: false };
      }
      // Completed/failed jobs keep the same jobId in Redis. Without removing
      // them, queue.add() no-ops forever and lastCatalogSyncedAt never moves
      // (removeOnComplete age cleanup only runs when newer jobs finish).
      try {
        await existing.remove();
      } catch (err: any) {
        this.logger.warn(
          `Could not remove stale catalog-sync job ${jobId} (${state}): ${err?.message || err}`,
        );
        return { queued: false };
      }
    }

    await this.syncQueue.add(
      CATALOG_SYNC_JOB,
      { organizationId, manual },
      {
        jobId,
        removeOnComplete: { count: 10, age: 3600 },
        removeOnFail: { count: 50, age: 86400 },
        attempts: 2,
        backoff: { type: 'fixed', delay: 15_000 },
      },
    );
    return { queued: true };
  }

  async syncOrganization(organizationId: string): Promise<{
    upserted: number;
    deactivated: number;
    embedQueued: number;
  }> {
    const [org] = await this.db.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);

    const api = org?.settings?.externalIntegrations?.productApi as
      ProductApiSettings | undefined;
    if (!api?.enabled || !api.searchUrl || !api.apiKey) {
      throw new Error('External product API is not enabled for this org');
    }

    try {
      const result = await this.reconcileFromMeili(
        organizationId,
        api.searchUrl,
        api.apiKey,
      );
      await this.patchProductApiSettings(organizationId, {
        lastCatalogSyncedAt: new Date().toISOString(),
        lastCatalogSyncStatus: 'ok',
        lastCatalogSyncError: null,
        lastCatalogSyncCounts: result,
      });
      return result;
    } catch (err: any) {
      const message = err?.message || String(err);
      await this.patchProductApiSettings(organizationId, {
        lastCatalogSyncedAt: new Date().toISOString(),
        lastCatalogSyncStatus: 'error',
        lastCatalogSyncError: message.slice(0, 500),
      });
      throw err;
    }
  }

  private categorySlug(name: string): string {
    return (
      name
        .toLowerCase()
        .trim()
        .replace(/[^\w\s-]/g, '')
        .replace(/[\s_-]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'category'
    );
  }

  /** Find or create a local category for an external catalog category_name. */
  private async resolveCategoryId(
    organizationId: string,
    categoryName: string | null | undefined,
    cache: Map<string, string>,
  ): Promise<string | null> {
    const name = (categoryName || '').replace(/\s+/g, ' ').trim();
    if (!name) return null;
    // product-discovery #7: match by name ignoring case/spaces, or by one of the category's aliases.
    const key = normalizeCategoryKey(name);
    const cached = cache.get(key);
    if (cached) return cached;

    const existing = await this.db.db
      .select({ id: productCategories.id, name: productCategories.name })
      .from(productCategories)
      .where(
        and(
          eq(productCategories.organizationId, organizationId),
          isNull(productCategories.deletedAt),
          sql`(lower(regexp_replace(trim(${productCategories.name}), '[[:space:]]+', ' ', 'g')) = ${key} OR ${productCategories.aliases} ? ${key})`,
        ),
      )
      .limit(1);

    if (existing[0]) {
      cache.set(key, existing[0].id);
      return existing[0].id;
    }

    const [created] = await this.db.db
      .insert(productCategories)
      .values({
        organizationId,
        name: name.slice(0, 255),
        slug: `${this.categorySlug(name)}-${Math.random().toString(36).slice(2, 7)}`,
        description: 'Synced from external catalog',
      })
      .returning({ id: productCategories.id });

    if (!created) return null;
    cache.set(key, created.id);
    return created.id;
  }

  private async reconcileFromMeili(
    organizationId: string,
    searchUrl: string,
    apiKey: string,
  ): Promise<{
    upserted: number;
    deactivated: number;
    embedQueued: number;
  }> {
    const pageSize = 100;
    let offset = 0;
    let upserted = 0;
    let embedQueued = 0;
    const seenExternalIds = new Set<string>();
    const categoryCache = new Map<string, string>();
    // Products keep pointing at our copies of already-mirrored media.
    const mirroredUrls =
      await this.mediaMirror.loadMirroredUrlMap(organizationId);
    // Owner-confirmed colour spellings (D0 tidy): applied to the feed's colour so a fix survives.
    const [orgRow] = await this.db.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    const colourMap = readColourMap(orgRow?.settings);

    for (;;) {
      const response = await timedFetch(
        searchUrl,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({ q: '', limit: pageSize, offset }),
          signal: AbortSignal.timeout(60_000),
        },
        'product-api',
      );
      if (!response.ok) {
        throw new Error(
          `Meili sync failed (${response.status}): ${(await response.text()).slice(0, 300)}`,
        );
      }
      const data = await response.json();
      const hits: any[] = Array.isArray(data.hits) ? data.hits : [];
      if (hits.length === 0) break;

      for (const rawHit of hits) {
        const hit =
          rawHit &&
          typeof rawHit === 'object' &&
          typeof rawHit.color === 'string'
            ? { ...rawHit, color: applyColourMap(rawHit.color, colourMap) }
            : rawHit;
        const externalId = String(hit.id ?? '');
        if (!externalId) continue;
        seenExternalIds.add(externalId);

        const media = mapExternalHitMedia(hit.image);
        const name = hit.product_name
          ? `${hit.product_name} (${hit.category_name || ''} - Block ${hit.block_name || ''})`
          : hit.block_name || `Block ${externalId}`;
        const description = externalProductDescription(hit);
        const slug = `ext-${externalId}`;
        const basePrice = hit.price ? String(hit.price) : '0';
        const now = new Date();
        const categoryId = await this.resolveCategoryId(
          organizationId,
          hit.category_name,
          categoryCache,
        );

        const [existing] = await this.db.db
          .select({
            id: products.id,
            name: products.name,
            description: products.description,
            categoryId: products.categoryId,
            metadata: products.metadata,
            isActive: products.isActive,
            deletedAt: products.deletedAt,
          })
          .from(products)
          .where(
            and(
              eq(products.organizationId, organizationId),
              eq(products.externalId, externalId),
            ),
          )
          .limit(1);

        if (existing) {
          // Compare catalog source URLs, not stored ones — stored URLs point at our mirror.
          const previous = sourceMediaOfProduct(existing);
          const imagesChanged =
            urlSetKey(previous.images) !== urlSetKey(media.images);
          const mirrorMap = mirroredUrls.get(existing.id) || new Map();
          const reactivated = !existing.isActive || !!existing.deletedAt;

          await this.db.db
            .update(products)
            .set({
              name: name.slice(0, 255),
              description,
              categoryId,
              basePrice,
              images: applyMirrorMap(media.images, mirrorMap),
              videos: applyMirrorMap(media.videos, mirrorMap),
              metadata: hit,
              isActive: true,
              deletedAt: null,
              ...(reactivated
                ? { deactivatedAt: null, mediaPurgedAt: null }
                : {}),
              source: 'external_mirror',
              syncedAt: now,
              updatedAt: now,
              ...(imagesChanged
                ? { embedStatus: 'pending' as const, embedError: null }
                : {}),
            })
            .where(eq(products.id, existing.id));

          if (imagesChanged) {
            await this.embeddingService.enqueueEmbed(
              organizationId,
              existing.id,
              { force: true },
            );
            embedQueued++;
          } else if (reactivated) {
            // Its vectors were purged while it was gone: build them again.
            await this.embeddingService.enqueueVectorsForRevivedProduct(
              organizationId,
              existing.id,
            );
            embedQueued++;
          } else if (
            // D0: name / description / category / colour from the feed changed → text vector again
            // (debounced; skipped by content hash when the built text is the same).
            await this.embeddingService.enqueueTextReembedIfChanged(
              organizationId,
              existing.id,
              existing,
              {
                name: name.slice(0, 255),
                description,
                categoryId,
                metadata: hit,
              },
            )
          ) {
            embedQueued++;
          }
        } else {
          const [created] = await this.db.db
            .insert(products)
            .values({
              organizationId,
              type: 'product',
              name: name.slice(0, 255),
              slug: `${slug}-${Math.random().toString(36).slice(2, 6)}`,
              description,
              categoryId,
              basePrice,
              pricingType: 'unit',
              unit: 'sqft',
              currency: 'INR',
              images: media.images,
              videos: media.videos,
              metadata: hit,
              isActive: true,
              source: 'external_mirror',
              externalId,
              syncedAt: now,
              embedStatus: media.images.length ? 'pending' : 'skipped',
            })
            .returning({ id: products.id });

          if (created && media.images.length) {
            await this.embeddingService.enqueueEmbed(
              organizationId,
              created.id,
            );
            embedQueued++;
          } else if (created) {
            // No photo: still give it a text vector so words can find it.
            await this.embeddingService.enqueueTextReembed(
              organizationId,
              created.id,
            );
            embedQueued++;
          }
        }
        upserted++;
      }

      offset += hits.length;
      const total = data.estimatedTotalHits;
      if (typeof total === 'number' && offset >= total) break;
      if (hits.length < pageSize) break;
    }

    // Lots no longer in the external catalog (sold / deleted there) are removed from the CRM too
    // (soft delete — a lot that comes back is restored by the upsert above). Guard: if the catalog
    // suddenly returns far fewer lots than we have (outage / partial index), nothing is removed.
    let deactivated = 0;
    if (seenExternalIds.size > 0) {
      const mirrored = await this.db.db
        .select({
          id: products.id,
          externalId: products.externalId,
          isActive: products.isActive,
        })
        .from(products)
        .where(
          and(
            eq(products.organizationId, organizationId),
            eq(products.source, 'external_mirror'),
            isNull(products.deletedAt),
          ),
        );
      const activeBefore = mirrored.filter((r) => r.isActive).length;
      const toRemove = mirrored
        .filter((r) => r.externalId && !seenExternalIds.has(r.externalId))
        .map((r) => r.id);

      if (toRemove.length > 0 && seenExternalIds.size < activeBefore * 0.5) {
        this.logger.warn(
          `Catalog sync org=${organizationId}: catalog returned ${seenExternalIds.size} lots vs ${activeBefore} active — not removing ${toRemove.length} (looks like a partial catalog)`,
        );
      } else if (toRemove.length > 0) {
        const now = new Date();
        await this.db.db
          .update(products)
          .set({
            isActive: false,
            // Already-inactive lots keep their date (their media clean-up clock keeps running).
            deactivatedAt: sql`coalesce(${products.deactivatedAt}, now())`,
            deletedAt: now,
            updatedAt: now,
            syncedAt: now,
          })
          .where(inArray(products.id, toRemove));
        deactivated = toRemove.length;
        // D0: their vectors go too (search already skips dead lots; labels are kept).
        await this.embeddingService
          .deleteVectorsOfProducts(organizationId, toRemove)
          .catch((err: any) =>
            this.logger.warn(
              `dead vector purge failed: ${err?.message || err}`,
            ),
          );
      }
    }

    await this.mediaMirror.enqueueOrgMirror(organizationId);

    this.logger.log(
      `Catalog sync org=${organizationId} upserted=${upserted} deactivated=${deactivated} embedQueued=${embedQueued}`,
    );
    return { upserted, deactivated, embedQueued };
  }

  private async patchProductApiSettings(
    organizationId: string,
    patch: Partial<ProductApiSettings>,
  ): Promise<void> {
    const [org] = await this.db.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    if (!org) return;

    const settings = { ...(org.settings || {}) } as Record<string, any>;
    const external = { ...(settings.externalIntegrations || {}) };
    const productApi = {
      ...(external.productApi || {}),
      ...definedOnly(patch),
      syncIntervalMinutes: clampSyncIntervalMinutes(
        patch.syncIntervalMinutes ??
          external.productApi?.syncIntervalMinutes ??
          DEFAULT_SYNC_INTERVAL_MINUTES,
      ),
    };
    external.productApi = productApi;
    settings.externalIntegrations = external;

    await this.db.db
      .update(organizations)
      .set({
        settings,
        updatedAt: new Date(),
      })
      .where(eq(organizations.id, organizationId));
  }

  async countMirrorProducts(organizationId: string): Promise<number> {
    const [row] = await this.db.db
      .select({ count: sql<number>`count(*)::int` })
      .from(products)
      .where(
        and(
          eq(products.organizationId, organizationId),
          eq(products.source, 'external_mirror'),
          isNull(products.deletedAt),
        ),
      );
    return row?.count || 0;
  }
}
