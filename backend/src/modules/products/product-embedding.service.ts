import {
  BadRequestException,
  Injectable,
  Logger,
  Inject,
  Optional,
  NotFoundException,
  forwardRef,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { eq, and, isNull, sql, isNotNull, inArray } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  products,
  productEmbeddings,
  productCategories,
  productVarietyProfiles,
} from '../../core/database/schema/products.js';
import { organizations } from '../../core/database/schema/organizations.js';
import { resolveProductSharingSettings } from './product-sharing-settings.util.js';
import { resolveProductDiscoverySettings } from './discovery/product-discovery-settings.util.js';
import { categoryDefinition } from './category-alias.util.js';
import {
  mediaMatchKey,
  varietyKey,
  varietyName,
} from './product-share.util.js';
import {
  buildProductSearchText,
  buildProfileSpecs,
  normalizeProfileDescription,
  normalizeTags,
  profileNeedsGenerating,
  type VarietyProfile,
} from './product-profile.util.js';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import { StorageService } from '../../infrastructure/storage/storage.service.js';
import { isProductVideoUrl } from './external-product-media.util.js';
import {
  PRODUCT_EMBED_QUEUE,
  PRODUCT_EMBED_JOB,
  MAX_PRODUCT_VECTOR_DISTANCE,
  MAX_PRODUCT_TEXT_VECTOR_DISTANCE,
  type ProductEmbedJobData,
  isProductEmbeddingDisabled,
} from './product-embed.constants.js';
import type { InboundCustomerImageRef } from './customer-inbound-media.util.js';
import { expandKeywordQuery } from './product-search-filter.util.js';
import {
  EMBEDDING_FORMAT_VERSION,
  GEMINI_EMBEDDING_MODEL,
} from '../ai/utils/multimodal-embedding.util.js';
import {
  liveVectorFilterSql,
  searchableInputKey,
  textVectorHash,
  TEXT_REEMBED_DEBOUNCE_MS,
} from './discovery/discovery-repair.util.js';
import sharp from 'sharp';
import { ModuleRef } from '@nestjs/core';
import { TruthCardService } from './truth-card/truth-card.service.js';

/** Vector kinds photo search compares a customer photo with. */
export type PhotoVectorOpts = {
  /** Close-up crops of catalog photos (patch:*), when the org indexes them. */
  includePatches?: boolean;
  /** Labelled customer photos (label:*). Default true. */
  includeLabels?: boolean;
  /** Kinds left out, e.g. a label's own vector during its replay. */
  excludeKinds?: string[];
  /** Leave out these vectors of one product (self-retrieval proxy): exact kinds or LIKE patterns. */
  excludeProductKinds?: { productId: string; kinds: string[] };
};

/** Five close-up crops of one photo: centre and the four quarters (fractions of width / height). */
export const PATCH_CROPS: Array<{ left: number; top: number; size: number }> = [
  { left: 0.2, top: 0.2, size: 0.6 },
  { left: 0, top: 0, size: 0.55 },
  { left: 0.45, top: 0, size: 0.55 },
  { left: 0, top: 0.45, size: 0.55 },
  { left: 0.45, top: 0.45, size: 0.55 },
];
/** Photos per product that get patch vectors (the first ones carry the product best). */
export const PATCH_PHOTOS = 3;

function imageUrlSetKey(urls: string[] | null | undefined): string {
  return (
    [...(urls || [])]
      .map((u) => u.trim())
      .filter(Boolean)
      .filter((u) => !isProductVideoUrl(u))
      // By storage path, so a media host change alone does not re-embed.
      .map(mediaMatchKey)
      .sort()
      .join('|')
  );
}

/** Keyword-side weight in hybrid RRF fusion — see hybridSearchByText's header (§10ae). */
export const KEYWORD_RRF_WEIGHT = 2;
/** Query words shorter than this are ignored by keyword search (§10ag). */
export const MIN_KEYWORD_LENGTH = 3;
/** Query words at least this long also fuzzy-match product names via pg_trgm (§10ag). */
export const MIN_FUZZY_WORD_LENGTH = 4;
/**
 * pg_trgm word_similarity a query word needs against a product name to count (§10ag). 0.55, not
 * 0.5: at 0.5 "tails" (tiles) matched "Taitnium gold" and the customer got Alaska granite. Real typos
 * stay in: marbel→marble 0.57, jhuprana→Juprana 0.56, Patagonia→Petagonia 0.60 (prod, 2026-11-04).
 */
export const FUZZY_NAME_SIMILARITY = 0.55;

@Injectable()
export class ProductEmbeddingService {
  private readonly logger = new Logger(ProductEmbeddingService.name);

  constructor(
    private readonly db: DatabaseService,
    @Inject(forwardRef(() => AiCoreService))
    private readonly aiCore: AiCoreService,
    private readonly storageService: StorageService,
    @InjectQueue(PRODUCT_EMBED_QUEUE)
    private readonly embedQueue: Queue<ProductEmbedJobData>,
    // Resolved lazily (truth cards live in their own module; a constructor import would be circular).
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {}

  /** Truth-card facts for the search text (D1). Null when the org has no cards or the module is absent. */
  private async truthFactsFor(organizationId: string, productId: string) {
    try {
      const svc = this.moduleRef?.get(TruthCardService, { strict: false });
      return svc ? await svc.searchFactsFor(organizationId, productId) : null;
    } catch {
      return null;
    }
  }

  async enqueueEmbed(
    organizationId: string,
    productId: string,
    opts?: { force?: boolean },
  ): Promise<void> {
    await this.db.db
      .update(products)
      .set({
        embedStatus: 'pending',
        embedError: null,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(products.id, productId),
          eq(products.organizationId, organizationId),
        ),
      );

    if (isProductEmbeddingDisabled()) {
      // §10ah: marked pending above, deliberately not queued — see isProductEmbeddingDisabled.
      this.logger.debug(
        `Product embedding disabled (DISABLE_PRODUCT_EMBEDDING) — not queuing ${productId}`,
      );
      return;
    }

    const jobId = `product-embed-${productId}`;
    const existing = await this.embedQueue.getJob(jobId);
    if (existing) {
      const state = await existing.getState();
      if (state === 'active' || state === 'waiting' || state === 'delayed') {
        // Already queued/running — status already marked pending above.
        return;
      }
      try {
        await existing.remove();
      } catch (err: any) {
        this.logger.warn(
          `Could not remove stale embed job ${jobId} (${state}): ${err?.message || err}`,
        );
        return;
      }
    }

    await this.embedQueue.add(
      PRODUCT_EMBED_JOB,
      { organizationId, productId, force: !!opts?.force },
      {
        // BullMQ rejects custom jobIds that contain ':'.
        jobId,
        removeOnComplete: { count: 100, age: 3600 },
        removeOnFail: { count: 100, age: 86400 },
        attempts: 3,
        backoff: { type: 'exponential', delay: 5000 },
      },
    );
  }

  /** Mark pending + enqueue when image URL set changed vs previous. */
  async enqueueIfImagesChanged(
    organizationId: string,
    productId: string,
    previousImages: string[] | null | undefined,
    nextImages: string[] | null | undefined,
  ): Promise<boolean> {
    if (imageUrlSetKey(previousImages) === imageUrlSetKey(nextImages)) {
      return false;
    }
    await this.enqueueEmbed(organizationId, productId, { force: true });
    return true;
  }

  async embedProduct(organizationId: string, productId: string): Promise<void> {
    const [product] = await this.db.db
      .select()
      .from(products)
      .where(
        and(
          eq(products.id, productId),
          eq(products.organizationId, organizationId),
          isNull(products.deletedAt),
        ),
      )
      .limit(1);

    if (!product) {
      this.logger.warn(`embedProduct: product ${productId} not found`);
      return;
    }

    const images = (product.images || []).filter(
      (u) => typeof u === 'string' && u.trim() && !isProductVideoUrl(u),
    );
    const primaryImage = images[0] || null;

    // product-discovery #5/#6: variety profile (AI, once per variety) + text vector. Never blocks the
    // photo vector — failures are logged and the text vector is rebuilt on the next embed.
    try {
      const profile = await this.ensureVarietyProfile(
        organizationId,
        product,
        primaryImage,
      );
      await this.upsertTextVector(organizationId, product, profile);
    } catch (err: any) {
      this.logger.warn(
        `text vector/profile failed ${productId}: ${err?.message || err}`,
      );
    }

    if (!primaryImage) {
      await this.db.db
        .update(products)
        .set({
          embedStatus: 'skipped',
          embedError: 'No product image to embed',
          updatedAt: new Date(),
        })
        .where(eq(products.id, productId));
      await this.db.db
        .delete(productEmbeddings)
        .where(
          and(
            eq(productEmbeddings.productId, productId),
            eq(productEmbeddings.kind, 'image'),
          ),
        );
      return;
    }

    const meta = (product.metadata || {}) as Record<string, unknown>;
    const textParts = [
      product.name,
      product.description || '',
      typeof meta.color === 'string' ? `color ${meta.color}` : '',
      typeof meta.category_name === 'string'
        ? `category ${meta.category_name}`
        : '',
      typeof meta.block_name === 'string' ? `block ${meta.block_name}` : '',
      typeof meta.product_name === 'string' ? meta.product_name : '',
    ].filter(Boolean);

    try {
      const embedding = await this.buildProductEmbedding(
        organizationId,
        primaryImage,
        textParts,
      );
      if (!embedding?.length) {
        throw new Error('Empty embedding vector');
      }

      const now = new Date();
      const model = await this.currentModel(organizationId);
      await this.db.db
        .insert(productEmbeddings)
        .values({
          organizationId,
          productId,
          kind: 'image',
          imageUrl: primaryImage,
          embedding,
          model,
          modelVersion: EMBEDDING_FORMAT_VERSION,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [productEmbeddings.productId, productEmbeddings.kind],
          set: {
            imageUrl: primaryImage,
            embedding,
            model,
            modelVersion: EMBEDDING_FORMAT_VERSION,
            updatedAt: now,
          },
        });

      await this.db.db
        .update(products)
        .set({
          embedStatus: 'ready',
          embedError: null,
          updatedAt: now,
        })
        .where(eq(products.id, productId));
      await this.embedMorePhotos(organizationId, productId).catch((err: any) =>
        this.logger.warn(
          `more photos failed ${productId}: ${err?.message || err}`,
        ),
      );
    } catch (err: any) {
      const message = err?.message || String(err);
      this.logger.error(`embedProduct failed ${productId}: ${message}`);
      await this.db.db
        .update(products)
        .set({
          embedStatus: 'failed',
          embedError: message.slice(0, 500),
          updatedAt: new Date(),
        })
        .where(eq(products.id, productId));
      throw err;
    }
  }

  /**
   * Photo search matches any photo of a product, so each photo after the first gets its own vector
   * (kind image:1, image:2 …). A photo already indexed is never paid for twice.
   */
  async embedMorePhotos(
    organizationId: string,
    productId: string,
  ): Promise<number> {
    const product = await this.loadProduct(organizationId, productId);
    if (!product) return 0;
    const [org] = await this.db.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    const discovery = resolveProductDiscoverySettings(
      (org?.settings as Record<string, unknown> | undefined)?.productDiscovery,
    );
    const limit = discovery.photosPerProduct;
    const model = await this.currentModel(organizationId);
    const photos = (product.images || [])
      .filter(
        (u: unknown): u is string =>
          typeof u === 'string' && !!u.trim() && !isProductVideoUrl(u),
      )
      .slice(1, limit);

    const existing = await this.db.db
      .select({
        kind: productEmbeddings.kind,
        imageUrl: productEmbeddings.imageUrl,
        model: productEmbeddings.model,
      })
      .from(productEmbeddings)
      .where(
        and(
          eq(productEmbeddings.productId, productId),
          sql`${productEmbeddings.kind} LIKE 'image:%'`,
        ),
      );
    // A photo counts as done only on the current model: after a model change it is indexed again.
    const done = new Map(
      existing
        .filter((e) => !e.model || e.model === model)
        .map((e) => [e.kind, mediaMatchKey(String(e.imageUrl || ''))]),
    );

    let added = 0;
    const indexOne = async (i: number) => {
      const kind = `image:${i + 1}`;
      const url = photos[i];
      if (done.get(kind) === mediaMatchKey(url)) return;
      try {
        const input = await this.resolveVisionImageInput({
          url: this.resolveAbsoluteImageUrl(url),
        });
        const embedding = await this.aiCore.generateMultimodalEmbedding(
          organizationId,
          {
            image: input || this.resolveAbsoluteImageUrl(url),
          },
        );
        if (!embedding?.length) return;
        const now = new Date();
        await this.db.db
          .insert(productEmbeddings)
          .values({
            organizationId,
            productId,
            kind,
            imageUrl: url,
            embedding,
            model,
            modelVersion: EMBEDDING_FORMAT_VERSION,
            createdAt: now,
            updatedAt: now,
          })
          .onConflictDoUpdate({
            target: [productEmbeddings.productId, productEmbeddings.kind],
            set: {
              imageUrl: url,
              embedding,
              model,
              modelVersion: EMBEDDING_FORMAT_VERSION,
              updatedAt: now,
            },
          });
        added++;
      } catch (err: any) {
        this.logger.warn(
          `photo ${i + 1} of ${productId} not indexed: ${err?.message || err}`,
        );
      }
    };
    // Three photos at a time per product.
    for (let i = 0; i < photos.length; i += 3) {
      await Promise.all(
        [i, i + 1, i + 2].filter((j) => j < photos.length).map(indexOne),
      );
    }
    // A photo removed from the product must stop matching.
    await this.db.db
      .delete(productEmbeddings)
      .where(
        and(
          eq(productEmbeddings.productId, productId),
          sql`${productEmbeddings.kind} LIKE 'image:%'`,
          sql`split_part(${productEmbeddings.kind}, ':', 2)::int > ${photos.length}`,
        ),
      );
    if (discovery.patchEmbeddings) {
      added += await this.embedPatches(organizationId, productId).catch(
        (err: any) => {
          this.logger.warn(
            `patches of ${productId} not indexed: ${err?.message || err}`,
          );
          return 0;
        },
      );
    }
    return added;
  }

  /** The embedding model vectors are made with now (see AiCoreService.multimodalEmbeddingModel). */
  async currentModel(organizationId: string): Promise<string> {
    try {
      return (
        (await this.aiCore.multimodalEmbeddingModel?.(organizationId)) ||
        GEMINI_EMBEDDING_MODEL
      );
    } catch {
      return GEMINI_EMBEDDING_MODEL;
    }
  }

  /** Photo bytes for cropping: a data URL, a storage file or a public link. */
  private async photoBytes(url: string): Promise<Buffer | null> {
    const input = await this.resolveVisionImageInput({
      url: this.resolveAbsoluteImageUrl(url),
    });
    const ref = input || this.resolveAbsoluteImageUrl(url);
    const data = /^data:[^;]+;base64,(.*)$/s.exec(ref);
    if (data) return Buffer.from(data[1], 'base64');
    if (!/^https?:\/\//i.test(ref)) return null;
    const res = await fetch(ref, { signal: AbortSignal.timeout(10000) });
    if (!res.ok) return null;
    return Buffer.from(await res.arrayBuffer());
  }

  /** One crop of a photo as a JPEG data URL; box fractions of width / height. */
  async cropToDataUrl(
    bytes: Buffer,
    box: { left: number; top: number; width: number; height: number },
  ): Promise<string | null> {
    const img = sharp(bytes).rotate();
    const meta = await img.metadata();
    const W = meta.width || 0;
    const H = meta.height || 0;
    if (W < 64 || H < 64) return null;
    const left = Math.max(0, Math.floor(box.left * W));
    const top = Math.max(0, Math.floor(box.top * H));
    const width = Math.min(W - left, Math.max(32, Math.floor(box.width * W)));
    const height = Math.min(H - top, Math.max(32, Math.floor(box.height * H)));
    const out = await sharp(bytes)
      .rotate()
      .extract({ left, top, width, height })
      .resize({
        width: 768,
        height: 768,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .jpeg({ quality: 85 })
      .toBuffer();
    return `data:image/jpeg;base64,${out.toString('base64')}`;
  }

  /**
   * Patch vectors (patch:<photo>:<n>): five close-up crops of each of the first photos, so a customer
   * close-up of a slab can match the whole-slab catalog photo. Behind the patchEmbeddings setting.
   */
  async embedPatches(
    organizationId: string,
    productId: string,
  ): Promise<number> {
    const product = await this.loadProduct(organizationId, productId);
    const model = await this.currentModel(organizationId);
    const photos = (product.images || [])
      .filter(
        (u: unknown): u is string =>
          typeof u === 'string' && !!u.trim() && !isProductVideoUrl(u),
      )
      .slice(0, PATCH_PHOTOS);
    const existing = await this.db.db
      .select({
        kind: productEmbeddings.kind,
        imageUrl: productEmbeddings.imageUrl,
        model: productEmbeddings.model,
      })
      .from(productEmbeddings)
      .where(
        and(
          eq(productEmbeddings.productId, productId),
          sql`${productEmbeddings.kind} LIKE 'patch:%'`,
        ),
      );
    const done = new Set(
      existing
        .filter((e) => e.model === model)
        .map((e) => `${e.kind}|${mediaMatchKey(String(e.imageUrl || ''))}`),
    );
    let added = 0;
    for (let p = 0; p < photos.length; p++) {
      const url = photos[p];
      const todo = PATCH_CROPS.map((c, n) => ({
        c,
        kind: `patch:${p}:${n}`,
      })).filter((x) => !done.has(`${x.kind}|${mediaMatchKey(url)}`));
      if (!todo.length) continue;
      const bytes = await this.photoBytes(url).catch(() => null);
      if (!bytes) continue;
      await Promise.all(
        todo.map(async ({ c, kind }) => {
          try {
            const crop = await this.cropToDataUrl(bytes, {
              left: c.left,
              top: c.top,
              width: c.size,
              height: c.size,
            });
            if (!crop) return;
            const embedding = await this.aiCore.generateMultimodalEmbedding(
              organizationId,
              { image: crop },
            );
            if (!embedding?.length) return;
            const now = new Date();
            await this.db.db
              .insert(productEmbeddings)
              .values({
                organizationId,
                productId,
                kind,
                imageUrl: url,
                embedding,
                model,
                modelVersion: EMBEDDING_FORMAT_VERSION,
                createdAt: now,
                updatedAt: now,
              })
              .onConflictDoUpdate({
                target: [productEmbeddings.productId, productEmbeddings.kind],
                set: {
                  imageUrl: url,
                  embedding,
                  model,
                  modelVersion: EMBEDDING_FORMAT_VERSION,
                  updatedAt: now,
                },
              });
            added++;
          } catch (err: any) {
            this.logger.warn(
              `patch ${kind} of ${productId} failed: ${err?.message || err}`,
            );
          }
        }),
      );
    }
    await this.db.db
      .delete(productEmbeddings)
      .where(
        and(
          eq(productEmbeddings.productId, productId),
          sql`${productEmbeddings.kind} LIKE 'patch:%'`,
          sql`split_part(${productEmbeddings.kind}, ':', 2)::int >= ${photos.length}`,
        ),
      );
    return added;
  }

  /** Queues patch vectors for every product with a photo (already indexed crops cost nothing). */
  async enqueuePatches(organizationId: string): Promise<{ products: number }> {
    if (isProductEmbeddingDisabled()) return { products: 0 };
    const rows = await this.db.db.execute(sql`
      SELECT p.id FROM products p
      WHERE p.organization_id = ${organizationId} AND p.is_active AND p.deleted_at IS NULL
        AND jsonb_array_length(p.images) > 0
        AND (SELECT count(*) FROM product_embeddings e WHERE e.product_id = p.id AND e.kind LIKE 'patch:%')
          < least(jsonb_array_length(p.images), ${PATCH_PHOTOS}) * ${PATCH_CROPS.length}
    `);
    let queued = 0;
    for (const row of rows as any[]) {
      await this.embedQueue.add(
        PRODUCT_EMBED_JOB,
        { organizationId, productId: String(row.id), patchesOnly: true },
        {
          jobId: `product-patches-${row.id}`,
          removeOnComplete: true,
          removeOnFail: { count: 100, age: 86400 },
          attempts: 2,
          backoff: { type: 'exponential', delay: 10000 },
        },
      );
      queued++;
    }
    return { products: queued };
  }

  /** Removes every patch vector of the org (patch embeddings switched off or measured as no help). */
  async deletePatches(organizationId: string): Promise<number> {
    const rows = await this.db.db
      .delete(productEmbeddings)
      .where(
        and(
          eq(productEmbeddings.organizationId, organizationId),
          sql`${productEmbeddings.kind} LIKE 'patch:%'`,
        ),
      )
      .returning({ id: productEmbeddings.id });
    return rows.length;
  }

  /** A labelled customer photo becomes one more photo of the correct product (kind label:<labelId>). */
  async upsertLabelVector(
    organizationId: string,
    productId: string,
    labelId: string,
    embedding: number[],
    model: string,
  ): Promise<void> {
    const now = new Date();
    await this.db.db
      .insert(productEmbeddings)
      .values({
        organizationId,
        productId,
        kind: `label:${labelId}`,
        imageUrl: null,
        embedding,
        model,
        modelVersion: EMBEDDING_FORMAT_VERSION,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [productEmbeddings.productId, productEmbeddings.kind],
        set: {
          embedding,
          model,
          modelVersion: EMBEDDING_FORMAT_VERSION,
          updatedAt: now,
        },
      });
  }

  async deleteLabelVector(
    organizationId: string,
    labelId: string,
  ): Promise<void> {
    await this.db.db
      .delete(productEmbeddings)
      .where(
        and(
          eq(productEmbeddings.organizationId, organizationId),
          eq(productEmbeddings.kind, `label:${labelId}`),
        ),
      );
  }

  /** Which model the org's vectors were made with: current / unknown (before 0373) / other. */
  async vectorModelCoverage(organizationId: string): Promise<{
    model: string;
    total: number;
    current: number;
    unknown: number;
    other: number;
    byKind: Record<string, number>;
  }> {
    const model = await this.currentModel(organizationId);
    const rows = (await this.db.db.execute(sql`
      SELECT split_part(kind, ':', 1) AS kind,
        count(*) FILTER (WHERE model = ${model}) AS current,
        count(*) FILTER (WHERE model IS NULL) AS unknown,
        count(*) FILTER (WHERE model IS NOT NULL AND model <> ${model}) AS other
      FROM product_embeddings WHERE organization_id = ${organizationId}
      GROUP BY 1
    `)) as any[];
    const out = {
      model,
      total: 0,
      current: 0,
      unknown: 0,
      other: 0,
      byKind: {} as Record<string, number>,
    };
    for (const r of rows) {
      const c = Number(r.current || 0);
      const u = Number(r.unknown || 0);
      const o = Number(r.other || 0);
      out.current += c;
      out.unknown += u;
      out.other += o;
      out.total += c + u + o;
      out.byKind[String(r.kind)] = c + u + o;
    }
    return out;
  }

  /**
   * Re-index every product whose vectors are not on the current model (or not recorded). The full
   * embed rebuilds the photo, its other photos, patches and the text vector. Labels are re-embedded
   * by the label service.
   */
  async enqueueReindexForModel(
    organizationId: string,
  ): Promise<{ products: number; model: string }> {
    const model = await this.currentModel(organizationId);
    if (isProductEmbeddingDisabled()) return { products: 0, model };
    const rows = await this.db.db.execute(sql`
      SELECT DISTINCT e.product_id AS id FROM product_embeddings e
      JOIN products p ON p.id = e.product_id
      WHERE e.organization_id = ${organizationId} AND p.is_active AND p.deleted_at IS NULL
        AND e.kind NOT LIKE 'label:%'
        AND (e.model IS NULL OR e.model <> ${model})
    `);
    let queued = 0;
    for (const row of rows as any[]) {
      await this.embedQueue.add(
        PRODUCT_EMBED_JOB,
        { organizationId, productId: String(row.id), force: true },
        {
          jobId: `product-reindex-${row.id}-${model}`,
          removeOnComplete: true,
          removeOnFail: { count: 100, age: 86400 },
          attempts: 2,
          backoff: { type: 'exponential', delay: 10000 },
        },
      );
      queued++;
    }
    this.logger.log(
      `enqueueReindexForModel org=${organizationId} model=${model} products=${queued}`,
    );
    return { products: queued, model };
  }

  /** How much of the catalog's photos are searchable. */
  async photoIndexCoverage(
    organizationId: string,
  ): Promise<{ photos: number; indexed: number }> {
    const rows = await this.db.db.execute(sql`
      SELECT
        (SELECT count(*) FROM products p, jsonb_array_elements_text(p.images) u
          WHERE p.organization_id = ${organizationId} AND p.is_active AND p.deleted_at IS NULL
            AND u !~* '\.(mp4|mov|webm|m4v)') AS photos,
        (SELECT count(*) FROM product_embeddings e JOIN products p ON p.id = e.product_id
          WHERE e.organization_id = ${organizationId} AND e.kind LIKE 'image%'
            AND p.is_active AND p.deleted_at IS NULL) AS indexed
    `);
    const r = (rows as any[])[0] || {};
    return { photos: Number(r.photos || 0), indexed: Number(r.indexed || 0) };
  }

  /** Queues every product that still has unindexed photos. Already indexed photos cost nothing. */
  async enqueueMorePhotos(
    organizationId: string,
  ): Promise<{ products: number }> {
    if (isProductEmbeddingDisabled()) return { products: 0 };
    const rows = await this.db.db.execute(sql`
      SELECT p.id FROM products p
      WHERE p.organization_id = ${organizationId} AND p.is_active AND p.deleted_at IS NULL
        AND jsonb_array_length(p.images) > 1
        AND (SELECT count(*) FROM product_embeddings e WHERE e.product_id = p.id AND e.kind LIKE 'image%')
          < jsonb_array_length(p.images)
    `);
    let queued = 0;
    for (const row of rows as any[]) {
      await this.embedQueue.add(
        PRODUCT_EMBED_JOB,
        { organizationId, productId: String(row.id), morePhotosOnly: true },
        {
          jobId: `product-photos-${row.id}`,
          removeOnComplete: true,
          removeOnFail: { count: 100, age: 86400 },
          attempts: 2,
          backoff: { type: 'exponential', delay: 10000 },
        },
      );
      queued++;
    }
    this.logger.log(
      `enqueueMorePhotos org=${organizationId} products=${queued}`,
    );
    return { products: queued };
  }

  private async loadProduct(organizationId: string, productId: string) {
    const [product] = await this.db.db
      .select()
      .from(products)
      .where(
        and(
          eq(products.id, productId),
          eq(products.organizationId, organizationId),
          isNull(products.deletedAt),
        ),
      )
      .limit(1);
    if (!product) throw new NotFoundException('Product not found');
    return product;
  }

  private async countLots(
    organizationId: string,
    key: string,
  ): Promise<number> {
    const [row] = (await this.db.db.execute(sql`
      SELECT count(*)::int AS n FROM products
      WHERE organization_id = ${organizationId} AND variety_key = ${key}
        AND is_active = true AND deleted_at IS NULL`)) as unknown as Array<{
      n: number;
    }>;
    return row?.n ?? 0;
  }

  /** Product page: the variety this lot belongs to, its lot count and its profile (if any). */
  async getProfileForProduct(organizationId: string, productId: string) {
    const product = await this.loadProduct(organizationId, productId);
    const key = varietyKey(product.name);
    return {
      varietyName: varietyName(product.name),
      lots: key ? await this.countLots(organizationId, key) : 1,
      profile: await this.getVarietyProfile(organizationId, product.name),
    };
  }

  /** Owner edit — applies to every lot of the variety and is never overwritten automatically. */
  async updateProfileForProduct(
    organizationId: string,
    productId: string,
    input: { description: string; tags: string[] },
  ) {
    const product = await this.loadProduct(organizationId, productId);
    const key = varietyKey(product.name);
    if (!key) throw new BadRequestException('This product has no variety name');
    const existing = await this.getVarietyProfile(organizationId, product.name);
    await this.saveVarietyProfile(organizationId, {
      varietyKey: key,
      varietyName: varietyName(product.name),
      description: normalizeProfileDescription(input.description),
      tags: normalizeTags(input.tags),
      source: 'edited',
      sourceProductId: existing?.sourceProductId ?? null,
      sourceImageUrl: existing?.sourceImageUrl ?? null,
    });
    await this.enqueueTextReembedForVariety(organizationId, key);
    return this.getProfileForProduct(organizationId, productId);
  }

  /** "Regenerate" button — rewrites the profile from this lot's photo, even over an edit. */
  async regenerateProfileForProduct(organizationId: string, productId: string) {
    const product = await this.loadProduct(organizationId, productId);
    const photo = (product.images || []).find(
      (u) => typeof u === 'string' && u.trim() && !isProductVideoUrl(u),
    );
    if (!photo)
      throw new BadRequestException('This product has no photo to describe');
    await this.ensureVarietyProfile(organizationId, product, photo, {
      force: true,
    });
    // ensureVarietyProfile re-queues the other lots; this one too.
    await this.enqueueTextReembedForVariety(
      organizationId,
      varietyKey(product.name),
    );
    return this.getProfileForProduct(organizationId, productId);
  }

  /**
   * Rebuild only the text vector — no photo embed. Writes the variety profile first if the variety
   * has none yet (no-op when it exists), so the profile backfill uses this path too.
   */
  async embedProductText(
    organizationId: string,
    productId: string,
    opts: { force?: boolean; noProfile?: boolean } = {},
  ): Promise<'embedded' | 'unchanged' | 'missing'> {
    const [product] = await this.db.db
      .select()
      .from(products)
      .where(
        and(
          eq(products.id, productId),
          eq(products.organizationId, organizationId),
          isNull(products.deletedAt),
        ),
      )
      .limit(1);
    if (!product) return 'missing';
    // A dead lot gets no new vector (the purge removes the old ones).
    if (!product.isActive) return 'missing';
    const photo =
      (product.images || []).find(
        (u) => typeof u === 'string' && u.trim() && !isProductVideoUrl(u),
      ) || null;
    let profile: VarietyProfile | null;
    if (opts.noProfile) {
      // Re-embed job: never writes a new profile (that is an AI vision call outside its estimate).
      profile = await this.getVarietyProfile(organizationId, product.name);
      return this.upsertTextVector(organizationId, product, profile, {
        force: opts.force,
      });
    }
    try {
      // Callers of this path (backfill, edits) already queue every lot — no sibling re-queue.
      profile = await this.ensureVarietyProfile(
        organizationId,
        product,
        photo,
        {
          requeueSiblings: false,
        },
      );
    } catch (err: any) {
      this.logger.warn(
        `variety profile failed ${productId}: ${err?.message || err}`,
      );
      profile = await this.getVarietyProfile(organizationId, product.name);
    }
    return this.upsertTextVector(organizationId, product, profile, {
      force: opts.force,
    });
  }

  /**
   * One-time / on-demand: profiles for every variety without one + a text vector for every active
   * product. No photo re-embed (that is the expensive part). One AI call per variety.
   */
  async backfillProfilesForOrg(
    organizationId: string,
  ): Promise<{ products: number; varietiesWithoutProfile: number }> {
    if (isProductEmbeddingDisabled())
      return { products: 0, varietiesWithoutProfile: 0 };
    const rows = (await this.db.db.execute(sql`
      SELECT p.id, p.variety_key, (vp.id IS NULL) AS missing
      FROM products p
      LEFT JOIN product_variety_profiles vp
        ON vp.organization_id = p.organization_id AND vp.variety_key = p.variety_key
      WHERE p.organization_id = ${organizationId} AND p.is_active = true AND p.deleted_at IS NULL
      ORDER BY p.variety_key, p.created_at`)) as unknown as Array<{
      id: string;
      variety_key: string;
      missing: boolean;
    }>;
    const missing = new Set(
      rows.filter((r) => r.missing).map((r) => r.variety_key),
    );
    for (const r of rows) {
      await this.embedQueue.add(
        PRODUCT_EMBED_JOB,
        { organizationId, productId: r.id, textOnly: true },
        {
          jobId: `text-${r.id}-${Date.now()}`,
          removeOnComplete: { count: 100, age: 3600 },
          removeOnFail: { count: 100, age: 86400 },
          attempts: 3,
          backoff: { type: 'exponential', delay: 5000 },
        },
      );
    }
    this.logger.log(
      `backfillProfilesForOrg org=${organizationId} products=${rows.length} varietiesWithoutProfile=${missing.size}`,
    );
    return { products: rows.length, varietiesWithoutProfile: missing.size };
  }

  async getVarietyProfile(
    organizationId: string,
    productName: string,
  ): Promise<VarietyProfile | null> {
    const key = varietyKey(productName);
    if (!key) return null;
    const [row] = await this.db.db
      .select()
      .from(productVarietyProfiles)
      .where(
        and(
          eq(productVarietyProfiles.organizationId, organizationId),
          eq(productVarietyProfiles.varietyKey, key),
        ),
      )
      .limit(1);
    if (!row) return null;
    return {
      varietyKey: row.varietyKey,
      varietyName: row.varietyName,
      description: row.description,
      tags: normalizeTags(row.tags),
      source: row.source === 'edited' ? 'edited' : 'ai',
      sourceProductId: row.sourceProductId,
      sourceImageUrl: row.sourceImageUrl,
    };
  }

  /**
   * The variety's profile, writing it with AI from this product's photo when the variety has none
   * (or when it was written from this product's photo and the photo changed). `force` rewrites it
   * even over an edit — the owner's "Regenerate" button.
   */
  async ensureVarietyProfile(
    organizationId: string,
    product: typeof products.$inferSelect,
    primaryImage: string | null,
    opts: { force?: boolean; requeueSiblings?: boolean } = {},
  ): Promise<VarietyProfile | null> {
    const existing = await this.getVarietyProfile(organizationId, product.name);
    const key = varietyKey(product.name);
    if (!key || !primaryImage) return existing;
    if (!opts.force) {
      if (!profileNeedsGenerating(existing, product.id, primaryImage))
        return existing;
      const [org] = await this.db.db
        .select({ settings: organizations.settings })
        .from(organizations)
        .where(eq(organizations.id, organizationId))
        .limit(1);
      const sharing = resolveProductSharingSettings(
        (org?.settings as Record<string, unknown> | undefined)?.productSharing,
      );
      if (!sharing.autoDescribeProducts) return existing;
    }

    const categoryName = await this.categoryNameOf(product.categoryId);
    const visionInput = await this.resolveVisionImageInput({
      url: this.resolveAbsoluteImageUrl(primaryImage),
    });
    const generated = await this.aiCore.describeProductPhoto(
      organizationId,
      visionInput || this.resolveAbsoluteImageUrl(primaryImage),
      buildProfileSpecs(
        {
          ...product,
          metadata: product.metadata as Record<string, unknown> | null,
        },
        categoryName,
      ),
    );
    const profile: VarietyProfile = {
      varietyKey: key,
      varietyName: varietyName(product.name),
      description: normalizeProfileDescription(generated.description),
      tags: normalizeTags(generated.tags),
      source: 'ai',
      sourceProductId: product.id,
      sourceImageUrl: primaryImage,
    };
    await this.saveVarietyProfile(organizationId, profile, {
      model: generated.model,
    });
    this.logger.log(
      `variety profile written for "${profile.varietyName}" (org=${organizationId})`,
    );
    // Other lots of this variety carry the profile in their text vector too.
    if (opts.requeueSiblings !== false) {
      await this.enqueueTextReembedForVariety(organizationId, key, product.id);
    }
    return profile;
  }

  async saveVarietyProfile(
    organizationId: string,
    profile: VarietyProfile,
    opts: { model?: string } = {},
  ): Promise<void> {
    const now = new Date();
    const values = {
      varietyName: profile.varietyName,
      description: profile.description,
      tags: profile.tags,
      source: profile.source,
      sourceProductId: profile.sourceProductId ?? null,
      sourceImageUrl: profile.sourceImageUrl ?? null,
      model: opts.model ?? null,
      generatedAt: profile.source === 'ai' ? now : undefined,
      updatedAt: now,
    };
    await this.db.db
      .insert(productVarietyProfiles)
      .values({
        organizationId,
        varietyKey: profile.varietyKey,
        ...values,
        generatedAt: values.generatedAt ?? null,
      })
      .onConflictDoUpdate({
        target: [
          productVarietyProfiles.organizationId,
          productVarietyProfiles.varietyKey,
        ],
        set:
          profile.source === 'edited'
            ? {
                varietyName: values.varietyName,
                description: values.description,
                tags: values.tags,
                source: 'edited',
                updatedAt: now,
              }
            : values,
      });
  }

  /** Queue a text-vector rebuild for every active lot of a variety (except `skipProductId`). */
  /** Rebuild one product's text vector (name / description / category changed; photo unchanged). */
  async enqueueTextReembed(
    organizationId: string,
    productId: string,
  ): Promise<boolean> {
    if (isProductEmbeddingDisabled()) return false;
    // Debounced and idempotent (D0): one waiting job per product, run a little later so a burst of
    // edits (or a catalog sync touching the same lot) embeds once; the worker skips the API call
    // when the text did not change (content hash).
    const jobId = `text-${productId}`;
    const existing = await this.embedQueue.getJob(jobId);
    if (existing) {
      const state = await existing.getState();
      if (state === 'waiting' || state === 'delayed') return false;
      if (state !== 'active') {
        await existing.remove().catch(() => undefined);
      }
    }
    await this.embedQueue.add(
      PRODUCT_EMBED_JOB,
      { organizationId, productId, textOnly: true },
      {
        jobId: existing ? `text-${productId}-${Date.now()}` : jobId,
        delay: TEXT_REEMBED_DEBOUNCE_MS,
        removeOnComplete: { count: 100, age: 3600 },
        removeOnFail: { count: 100, age: 86400 },
        attempts: 3,
        backoff: { type: 'exponential', delay: 5000 },
      },
    );
    return true;
  }

  /**
   * Re-queue the text vector when any searchable field changed (name, description, category,
   * colour or the catalog's category name; see searchableInputKey). Price, stock, slab counts are
   * not in the search text, so they do not cost an embedding.
   */
  async enqueueTextReembedIfChanged(
    organizationId: string,
    productId: string,
    before: Parameters<typeof searchableInputKey>[0] | null | undefined,
    after: Parameters<typeof searchableInputKey>[0],
  ): Promise<boolean> {
    if (before && searchableInputKey(before) === searchableInputKey(after))
      return false;
    return this.enqueueTextReembed(organizationId, productId);
  }

  /**
   * A lot came back (restored, reactivated, re-listed by the catalog): its vectors were purged while
   * it was dead, so queue a full embed. The worker reuses nothing it does not need to.
   */
  async enqueueVectorsForRevivedProduct(
    organizationId: string,
    productId: string,
  ): Promise<void> {
    const [p] = await this.db.db
      .select({ images: products.images })
      .from(products)
      .where(
        and(
          eq(products.id, productId),
          eq(products.organizationId, organizationId),
        ),
      )
      .limit(1);
    if (!p) return;
    const hasPhoto = (p.images || []).some(
      (u) => typeof u === 'string' && u.trim() && !isProductVideoUrl(u),
    );
    if (hasPhoto)
      await this.enqueueEmbed(organizationId, productId, { force: true });
    else await this.enqueueTextReembed(organizationId, productId);
  }

  /**
   * Vectors of deleted or inactive products (search already skips them: every search query joins
   * live products). Kinds image, image:N, text and patch:* are deleted; label vectors are kept,
   * because they hold the owner's teaching and cannot be rebuilt without the customer photo.
   * `dryRun` only counts.
   */
  async purgeDeadVectors(
    organizationId: string,
    opts: { dryRun?: boolean } = {},
  ): Promise<{ vectors: number; products: number; dryRun: boolean }> {
    const dead = sql`
      pe.organization_id = ${organizationId}
      AND pe.kind NOT LIKE 'label:%'
      AND NOT EXISTS (
        SELECT 1 FROM products p
        WHERE p.id = pe.product_id AND p.organization_id = ${organizationId}
          AND p.is_active = true AND p.deleted_at IS NULL
      )`;
    if (opts.dryRun) {
      const [row] = (await this.db.db.execute(sql`
        SELECT count(*)::int AS vectors, count(DISTINCT pe.product_id)::int AS products
        FROM product_embeddings pe WHERE ${dead}`)) as unknown as Array<{
        vectors: number;
        products: number;
      }>;
      return {
        vectors: Number(row?.vectors || 0),
        products: Number(row?.products || 0),
        dryRun: true,
      };
    }
    const rows = (await this.db.db.execute(sql`
      DELETE FROM product_embeddings pe WHERE ${dead}
      RETURNING pe.product_id`)) as unknown as Array<{ product_id: string }>;
    const productsHit = new Set(rows.map((r) => String(r.product_id))).size;
    if (rows.length) {
      this.logger.log(
        `purgeDeadVectors org=${organizationId} vectors=${rows.length} products=${productsHit}`,
      );
    }
    return { vectors: rows.length, products: productsHit, dryRun: false };
  }

  /** Delete the non-label vectors of these products right away (catalog sync removed them). */
  async deleteVectorsOfProducts(
    organizationId: string,
    productIds: string[],
  ): Promise<number> {
    if (!productIds.length) return 0;
    const rows = await this.db.db
      .delete(productEmbeddings)
      .where(
        and(
          eq(productEmbeddings.organizationId, organizationId),
          inArray(productEmbeddings.productId, productIds),
          sql`${productEmbeddings.kind} NOT LIKE 'label:%'`,
        ),
      )
      .returning({ id: productEmbeddings.id });
    return rows.length;
  }

  private cutoverCache = new Map<string, { at: number; value: boolean }>();

  /**
   * True once a re-embed run finished for the org: from then on search reads only text vectors on
   * the current format (older, query-prefixed ones are ignored instead of silently mixed in).
   */
  async textFormatCutover(organizationId: string): Promise<boolean> {
    const hit = this.cutoverCache.get(organizationId);
    if (hit && Date.now() - hit.at < 60_000) return hit.value;
    let value = false;
    try {
      const rows = (await this.db.db.execute(sql`
        SELECT 1 FROM product_reembed_runs
        WHERE organization_id = ${organizationId} AND status = 'done' AND format = ${EMBEDDING_FORMAT_VERSION}
        LIMIT 1`)) as unknown as unknown[];
      value = rows.length > 0;
    } catch {
      // Table missing (migration not applied yet): old behaviour, nothing ignored.
      value = false;
    }
    this.cutoverCache.set(organizationId, { at: Date.now(), value });
    return value;
  }

  /** Forget the cached cutover (the re-embed job finished). */
  clearCutoverCache(organizationId: string): void {
    this.cutoverCache.delete(organizationId);
  }

  /** SQL filter every vector search uses: live product, current model, format after cutover. */
  private async liveFilter(organizationId: string) {
    const [model, cutover] = await Promise.all([
      this.currentModel(organizationId),
      this.textFormatCutover(organizationId),
    ]);
    return liveVectorFilterSql({
      model,
      cutover,
      format: EMBEDDING_FORMAT_VERSION,
    });
  }

  async enqueueTextReembedForVariety(
    organizationId: string,
    key: string,
    skipProductId?: string,
  ): Promise<number> {
    if (isProductEmbeddingDisabled()) return 0;
    const rows = (await this.db.db.execute(sql`
      SELECT id FROM products
      WHERE organization_id = ${organizationId} AND variety_key = ${key}
        AND is_active = true AND deleted_at IS NULL`)) as unknown as Array<{
      id: string;
    }>;
    let n = 0;
    for (const r of rows) {
      if (r.id === skipProductId) continue;
      await this.enqueueTextReembed(organizationId, r.id);
      n++;
    }
    return n;
  }

  async categoryOf(
    categoryId: string | null,
  ): Promise<{ name: string; definition: string } | null> {
    if (!categoryId) return null;
    const [c] = await this.db.db
      .select({
        name: productCategories.name,
        description: productCategories.description,
      })
      .from(productCategories)
      .where(eq(productCategories.id, categoryId))
      .limit(1);
    return c
      ? { name: c.name, definition: categoryDefinition(c.description) }
      : null;
  }

  private async categoryNameOf(
    categoryId: string | null,
  ): Promise<string | null> {
    return (await this.categoryOf(categoryId))?.name ?? null;
  }

  /** Queue a text-vector rebuild for every active product of a category (its definition changed). */
  async enqueueTextReembedForCategory(
    organizationId: string,
    categoryId: string,
  ): Promise<number> {
    if (isProductEmbeddingDisabled()) return 0;
    const rows = await this.db.db
      .select({ id: products.id })
      .from(products)
      .where(
        and(
          eq(products.organizationId, organizationId),
          eq(products.categoryId, categoryId),
          eq(products.isActive, true),
          isNull(products.deletedAt),
        ),
      );
    for (const r of rows) {
      await this.enqueueTextReembed(organizationId, r.id);
    }
    return rows.length;
  }

  /**
   * The one place the text of a product's text vector is built. Both the embed path and the
   * re-embed job's plan (content hash) call it, so they can never disagree. D1 (truth cards) adds
   * its facts here as the 5th argument of buildProductSearchText.
   */
  async searchTextFor(
    organizationId: string,
    product: {
      id: string;
      name: string;
      description?: string | null;
      metadata?: Record<string, unknown> | null;
    },
    profile: Pick<VarietyProfile, 'description' | 'tags'> | null,
    category: { name: string; definition: string } | null,
  ): Promise<string> {
    return buildProductSearchText(
      product,
      profile,
      category?.name,
      category?.definition,
      await this.truthFactsFor(organizationId, product.id),
    );
  }

  /**
   * The product's text vector, embedded as a DOCUMENT (title = product name) since D0. Skipped
   * when the exact same text was already embedded on the current model and format (content hash),
   * so a repeat trigger costs nothing. `force` re-embeds anyway.
   */
  async upsertTextVector(
    organizationId: string,
    product: typeof products.$inferSelect,
    profile: VarietyProfile | null,
    opts: { force?: boolean } = {},
  ): Promise<'embedded' | 'unchanged'> {
    const category = await this.categoryOf(product.categoryId);
    const text = await this.searchTextFor(
      organizationId,
      {
        ...product,
        metadata: product.metadata as Record<string, unknown> | null,
      },
      profile,
      category,
    );
    const model = await this.currentModel(organizationId);
    const hash = textVectorHash(text, product.name);
    if (!opts.force) {
      const [existing] = await this.db.db
        .select({
          model: productEmbeddings.model,
          modelVersion: productEmbeddings.modelVersion,
          contentHash: productEmbeddings.contentHash,
        })
        .from(productEmbeddings)
        .where(
          and(
            eq(productEmbeddings.organizationId, organizationId),
            eq(productEmbeddings.productId, product.id),
            eq(productEmbeddings.kind, 'text'),
          ),
        )
        .limit(1);
      if (
        existing &&
        existing.contentHash === hash &&
        existing.model === model &&
        existing.modelVersion === EMBEDDING_FORMAT_VERSION
      ) {
        return 'unchanged';
      }
    }
    const embedding = await this.aiCore.generateMultimodalEmbedding(
      organizationId,
      { text, inputType: 'document', title: product.name },
    );
    if (!embedding?.length) throw new Error('Empty text embedding');
    const now = new Date();
    await this.db.db
      .insert(productEmbeddings)
      .values({
        organizationId,
        productId: product.id,
        kind: 'text',
        imageUrl: null,
        embedding,
        model,
        modelVersion: EMBEDDING_FORMAT_VERSION,
        contentHash: hash,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [productEmbeddings.productId, productEmbeddings.kind],
        set: {
          embedding,
          model,
          modelVersion: EMBEDDING_FORMAT_VERSION,
          contentHash: hash,
          updatedAt: now,
        },
      });
    return 'embedded';
  }

  /**
   * Prefer Gemini Embedding 2 image vector (true visual match). Fallback: vision
   * caption + text embedding in the same storage dims.
   */
  private async buildProductEmbedding(
    organizationId: string,
    primaryImage: string,
    textParts: string[],
  ): Promise<number[]> {
    const visionInput = await this.resolveVisionImageInput({
      url: this.resolveAbsoluteImageUrl(primaryImage),
    });
    const imageRef = visionInput || this.resolveAbsoluteImageUrl(primaryImage);

    try {
      const multimodal = await this.aiCore.generateMultimodalEmbedding(
        organizationId,
        { image: imageRef },
      );
      this.logger.debug(
        `embedProduct Gemini multimodal ok (${multimodal.length}d) for ${primaryImage.slice(-48)}`,
      );
      return multimodal;
    } catch (err: any) {
      this.logger.warn(
        `Gemini multimodal image embed failed, falling back to caption+text: ${err?.message || err}`,
      );
    }

    let visualCaption = '';
    try {
      visualCaption = await this.aiCore.captionProductImage(
        organizationId,
        this.resolveAbsoluteImageUrl(primaryImage),
        textParts.join(' | '),
      );
    } catch (err: any) {
      this.logger.warn(`Vision caption failed: ${err?.message || err}`);
    }

    const embedInput = [
      ...textParts,
      visualCaption ? `visual: ${visualCaption}` : '',
    ]
      .filter(Boolean)
      .join('\n')
      .slice(0, 8000);

    return this.aiCore.generateEmbedding(organizationId, embedInput);
  }

  async searchSimilarByText(
    organizationId: string,
    query: string,
    limit = 5,
  ): Promise<Array<{ productId: string; distance: number }>> {
    const q = (query || '').trim();
    if (!q) return [];

    let queryEmbedding: number[];
    try {
      queryEmbedding = await this.aiCore.generateMultimodalEmbedding(
        organizationId,
        { text: q.slice(0, 2000), inputType: 'query' },
      );
    } catch (err: any) {
      this.logger.warn(
        `searchSimilarByText multimodal failed, text-embed fallback: ${err?.message || err}`,
      );
      try {
        queryEmbedding = await this.aiCore.generateEmbedding(
          organizationId,
          q.slice(0, 2000),
        );
      } catch (err2: any) {
        this.logger.warn(
          `searchSimilarByText embed failed: ${err2?.message || err2}`,
        );
        return [];
      }
    }

    return this.searchByEmbeddingVector(organizationId, queryEmbedding, limit);
  }

  /**
   * Customer WhatsApp/IG photo → Gemini multimodal image embed (preferred) or
   * caption→text embed → nearest catalog products.
   */
  async searchSimilarByImage(
    organizationId: string,
    image: InboundCustomerImageRef,
    limit = 5,
    maxDistance: number = MAX_PRODUCT_VECTOR_DISTANCE,
  ): Promise<
    Array<{ productId: string; distance: number; visualCaption?: string }>
  > {
    const visionInput = await this.resolveVisionImageInput(image);
    if (!visionInput) {
      this.logger.warn(
        'searchSimilarByImage: could not resolve image bytes/url',
      );
      return [];
    }

    try {
      const queryEmbedding = await this.aiCore.generateMultimodalEmbedding(
        organizationId,
        { image: visionInput },
      );
      const hits = await this.searchByEmbeddingVector(
        organizationId,
        queryEmbedding,
        limit,
        maxDistance,
      );
      this.logger.log(
        `[searchSimilarByImage] Gemini multimodal hits=${hits.length} topDist=${hits[0]?.distance?.toFixed?.(3) ?? 'n/a'}`,
      );
      return hits;
    } catch (err: any) {
      this.logger.warn(
        `Gemini searchSimilarByImage failed, caption fallback: ${err?.message || err}`,
      );
    }

    let caption = '';
    try {
      caption = await this.aiCore.captionProductImage(
        organizationId,
        visionInput,
        'Customer sent this marble/granite/stone photo — describe for catalog match',
      );
    } catch (err: any) {
      this.logger.warn(
        `searchSimilarByImage caption failed: ${err?.message || err}`,
      );
    }

    if (!caption.trim()) {
      return [];
    }

    const hits = await this.searchSimilarByText(
      organizationId,
      `visual match: ${caption}`,
      limit,
    );
    return hits.map((h) => ({ ...h, visualCaption: caption }));
  }

  /**
   * Stock photo search with a ready image vector (vendor suite: the customer photo is embedded once and
   * the same vector is reused for stock and vendor matches). Same rules as searchSimilarByImage.
   */
  async searchByVector(
    organizationId: string,
    queryEmbedding: number[],
    limit = 5,
  ): Promise<Array<{ productId: string; distance: number }>> {
    return this.searchByEmbeddingVector(organizationId, queryEmbedding, limit);
  }

  private async searchByEmbeddingVector(
    organizationId: string,
    queryEmbedding: number[],
    limit: number,
    maxDistance: number = MAX_PRODUCT_VECTOR_DISTANCE,
  ): Promise<Array<{ productId: string; distance: number }>> {
    return this.searchByPhotoVectors(
      organizationId,
      [queryEmbedding],
      limit,
      maxDistance,
      {},
    );
  }

  /**
   * Photo search with one or more query vectors (the whole customer photo and its crop): a product
   * scores by its closest vector to any of them. Vectors of another model never match (a model
   * change shows up as "re-index needed", not as wrong matches); unrecorded ones (before 0373) do.
   */
  async searchByPhotoVectors(
    organizationId: string,
    queryEmbeddings: number[][],
    limit: number,
    maxDistance: number = MAX_PRODUCT_VECTOR_DISTANCE,
    opts: PhotoVectorOpts = {},
  ): Promise<Array<{ productId: string; distance: number }>> {
    const vectors = queryEmbeddings.filter((v) => v?.length);
    if (!vectors.length) return [];
    const live = await this.liveFilter(organizationId);
    const distance = sql.join(
      vectors.map((v) => sql`(pe.embedding <=> ${`[${v.join(',')}]`}::vector)`),
      sql`, `,
    );
    const dist = vectors.length > 1 ? sql`least(${distance})` : distance;
    const kinds = [
      sql`pe.kind LIKE 'image%'`,
      ...(opts.includeLabels !== false ? [sql`pe.kind LIKE 'label:%'`] : []),
      ...(opts.includePatches ? [sql`pe.kind LIKE 'patch:%'`] : []),
    ];
    const excluded = (opts.excludeKinds || []).filter(Boolean);
    const excludeSql = excluded.length
      ? sql`AND pe.kind NOT IN (${sql.join(
          excluded.map((k) => sql`${k}`),
          sql`, `,
        )})`
      : sql``;
    const self = opts.excludeProductKinds;
    const selfSql =
      self && self.kinds.length
        ? sql`AND NOT (pe.product_id = ${self.productId} AND (${sql.join(
            self.kinds.map((k) => sql`pe.kind LIKE ${k}`),
            sql` OR `,
          )}))`
        : sql``;
    // Any photo of a product can match: a product scores by its closest photo.
    const rows = await this.db.db.execute(sql`
      SELECT pe.product_id, min(${dist}) AS distance
      FROM product_embeddings pe
      INNER JOIN products p ON p.id = pe.product_id
      WHERE pe.organization_id = ${organizationId}
        AND p.organization_id = ${organizationId}
        AND (${sql.join(kinds, sql` OR `)})
        AND ${live}
        ${excludeSql}
        ${selfSql}
      GROUP BY pe.product_id
      HAVING min(${dist}) < ${maxDistance}
      ORDER BY distance
      LIMIT ${limit}
    `);

    return (rows as any[]).map((r) => ({
      productId: String(r.product_id),
      distance: Number(r.distance),
    }));
  }

  /** The customer photo as a vector (the caller caches it). */
  async embedImage(
    organizationId: string,
    visionInput: string,
  ): Promise<number[]> {
    return this.aiCore.generateMultimodalEmbedding(organizationId, {
      image: visionInput,
    });
  }

  /**
   * How close each product is in meaning to the words (0–1, best of its text and photo vector, each
   * scaled by its own cut-off). Empty when embedding fails: the search then runs on words alone.
   */
  async meaningScores(
    organizationId: string,
    text: string,
    limit = 300,
  ): Promise<Map<string, number>> {
    const out = new Map<string, number>();
    const q = (text || '').trim();
    if (!q) return out;
    let vector: number[] = [];
    try {
      vector = await this.aiCore.generateMultimodalEmbedding(organizationId, {
        text: q.slice(0, 2000),
        inputType: 'query',
      });
    } catch (err: any) {
      this.logger.warn(
        `meaningScores embed failed, words only: ${err?.message || err}`,
      );
      return out;
    }
    if (!vector?.length) return out;
    const qv = `[${vector.join(',')}]`;
    const live = await this.liveFilter(organizationId);
    // Joins live products (D0): vectors of deleted or inactive lots never score.
    const rows = await this.db.db.execute(sql`
      SELECT id, score FROM (
        SELECT pe.product_id AS id,
          min(CASE WHEN pe.kind = 'text'
            THEN (pe.embedding <=> ${qv}::vector) / ${MAX_PRODUCT_TEXT_VECTOR_DISTANCE}
            ELSE (pe.embedding <=> ${qv}::vector) / ${MAX_PRODUCT_VECTOR_DISTANCE} END) AS score
        FROM product_embeddings pe
        INNER JOIN products p ON p.id = pe.product_id
        WHERE pe.organization_id = ${organizationId}
          AND p.organization_id = ${organizationId}
          AND pe.kind IN ('image', 'text')
          AND ${live}
        GROUP BY pe.product_id
      ) s
      WHERE score < 1
      ORDER BY score
      LIMIT ${limit}
    `);
    for (const r of rows as any[])
      out.set(String(r.id), Math.max(0, 1 - Number(r.score)));
    return out;
  }

  /**
   * AI orchestration redesign — real hybrid text search (see
   * ai-orchestration-redesign/04-market-research-and-best-practices.md §9). Runs keyword
   * (`products.search_vector`, migration `0114`) and vector (`product_embeddings`) search in
   * PARALLEL for every text query and fuses them via Reciprocal Rank Fusion — replacing the old
   * behavior where vector search only ran as a last-resort fallback when keyword matching found
   * literally zero results, so a weak keyword hit could never be out-ranked by a strong semantic one.
   *
   * `k=60` is the conventional RRF constant (found to have the best average result across published
   * benchmarks) — not exposed as config, not worth tuning without real usage data yet (see §9's
   * "defer tenant-configurable fusion weight" note). Each retriever is capped to its own top
   * `candidatePoolSize` before fusing, per the same research (`LIMIT` on each CTE, not the whole
   * table) — keeps the query cheap even on a large catalog.
   *
   * Keyword side matches ANY query word (plainto_tsquery's `&` rewritten to `|`; ts_rank still ranks
   * rows matching more words higher) and is weighted `KEYWORD_RRF_WEIGHT`x in the fusion (§10ae).
   * Before this, `plainto_tsquery` required EVERY word, so "Patagonia stocks" matched 0 products
   * ("stocks" appears in no product text), only the text→image vector side returned anything, and
   * that side can't recognise a product *name*. The customer was told "we don't have Patagonia"
   * while 4 Patagonia slabs sat in the catalog. Worse, because the vector side always returns
   * something, `aiLookup` counted that as a hit and never retried the shorter "Patagonia" candidate.
   * An explicit name/word match is the stronger signal, hence the weight: any keyword hit outranks
   * a vector-only hit, and a product found by both still ranks above a keyword-only one.
   *
   * Only used by `ProductsService.aiLookup` for orgs on the LOCAL product mirror — external-API
   * (Meilisearch-backed) orgs are untouched, that's a different, already-working search path this
   * change deliberately does not touch.
   */
  async hybridSearchByText(
    organizationId: string,
    query: string,
    opts: { categoryName?: string; color?: string; limit?: number } = {},
  ): Promise<Array<{ productId: string; rrfScore: number }>> {
    const q = (query || '').trim();
    if (!q) return [];

    const limit = opts.limit ?? 10;
    const candidatePoolSize = Math.max(limit * 4, 20);
    const rrfK = 60;
    const keywordWeight = KEYWORD_RRF_WEIGHT;
    // Keyword input (§10ag): the query's words (≥3 chars, so Hinglish filler like "b"/"h"/"ka" —
    // which matched the "B" in block numbers — is dropped), each run through plainto_tsquery
    // (Postgres sanitises/quotes it, so no tsquery-syntax injection) and OR-ed together. Words ≥4
    // chars also feed a pg_trgm fuzzy match on the product name, so "Patagonia" finds products
    // spelled "Petagonia" and "marbel" still finds marble. Stopword-only input → NULL/empty → no rows.
    // Hindi / Hinglish colour + material words also search their English catalog word ("kala" →
    // black); the embedding below keeps the customer's own words.
    const keywordQ = expandKeywordQuery(q);
    const keywordInputCtes = sql`
      kw_words AS (
        SELECT w FROM unnest(tsvector_to_array(to_tsvector('simple', ${keywordQ}))) w
        WHERE length(w) >= ${MIN_KEYWORD_LENGTH}
      ),
      kw AS (
        SELECT
          (SELECT nullif(string_agg(t, ' | ') FILTER (WHERE t <> ''), '')::tsquery
             FROM (SELECT plainto_tsquery('english', w)::text AS t FROM kw_words) x) AS t,
          (SELECT array_agg(w) FROM kw_words WHERE length(w) >= ${MIN_FUZZY_WORD_LENGTH}) AS words
      ),`;
    // Sum of per-word name similarity, counting only words that really match (≥ threshold) — so
    // "armani gold" ranks Armani Gold (2 words) above Alaska Gold (1).
    // product-discovery #6: the variety profile's description + tags count as keywords too, at half
    // the weight of the product's own text ("gold veins" finds stones described that way).
    const profileTsv = sql`to_tsvector('english', coalesce(vp.description, '') || ' ' || coalesce((SELECT string_agg(x, ' ') FROM jsonb_array_elements_text(vp.tags) x), ''))`;
    const keywordScore = sql`(coalesce(ts_rank(p.search_vector, kw.t), 0) + 0.5 * coalesce(ts_rank(${profileTsv}, kw.t), 0) + coalesce(fz.score, 0))`;

    let queryEmbedding: number[] = [];
    try {
      queryEmbedding = await this.aiCore.generateMultimodalEmbedding(
        organizationId,
        { text: q.slice(0, 2000), inputType: 'query' },
      );
    } catch (err: any) {
      this.logger.warn(
        `hybridSearchByText multimodal embed failed, text-embed fallback: ${err?.message || err}`,
      );
      try {
        queryEmbedding = await this.aiCore.generateEmbedding(
          organizationId,
          q.slice(0, 2000),
        );
      } catch (err2: any) {
        this.logger.warn(
          `hybridSearchByText embed failed, keyword-only: ${err2?.message || err2}`,
        );
      }
    }

    const categoryFilter = opts.categoryName?.trim()
      ? sql`AND lower(coalesce(pc.name, p.metadata->>'category_name', '')) = ${opts.categoryName.trim().toLowerCase()}`
      : sql``;
    const colorFilter = opts.color?.trim()
      ? sql`AND lower(coalesce(p.metadata->>'color', '')) = ${opts.color.trim().toLowerCase()}`
      : sql``;

    // Vector side (product-discovery #5): the query against each product's photo vector AND its text
    // vector (name + profile + tags). Each kind has its own cut-off; ranked by the better of the two
    // after scaling distance by its cut-off, so neither kind drowns the other.
    const qv = `[${queryEmbedding.join(',')}]`;
    const live = queryEmbedding.length
      ? await this.liveFilter(organizationId)
      : sql`true`;
    const vectorCte = queryEmbedding.length
      ? sql`
        vector_ranked AS (
          SELECT id, row_number() OVER (ORDER BY score) AS rnk
          FROM (
            SELECT pe.product_id AS id,
              min(CASE WHEN pe.kind = 'text'
                THEN (pe.embedding <=> ${qv}::vector) / ${MAX_PRODUCT_TEXT_VECTOR_DISTANCE}
                ELSE (pe.embedding <=> ${qv}::vector) / ${MAX_PRODUCT_VECTOR_DISTANCE} END) AS score
            FROM product_embeddings pe
            INNER JOIN products p ON p.id = pe.product_id
            LEFT JOIN product_categories pc ON pc.id = p.category_id
            WHERE pe.organization_id = ${organizationId}
              AND p.organization_id = ${organizationId}
              AND pe.kind IN ('image', 'text')
              AND ${live}
              ${categoryFilter}
              ${colorFilter}
            GROUP BY pe.product_id
          ) scored
          WHERE score < 1
          ORDER BY score
          LIMIT ${candidatePoolSize}
        )`
      : sql`vector_ranked AS (SELECT NULL::uuid AS id, NULL::bigint AS rnk WHERE false)`;

    const rows = await this.db.db.execute(sql`
      WITH ${keywordInputCtes}
      keyword_ranked AS (
        SELECT p.id AS id, row_number() OVER (ORDER BY ${keywordScore} DESC) AS rnk
        FROM products p
        CROSS JOIN kw
        LEFT JOIN product_categories pc ON pc.id = p.category_id
        LEFT JOIN product_variety_profiles vp
          ON vp.organization_id = p.organization_id AND vp.variety_key = p.variety_key
        LEFT JOIN LATERAL (
          SELECT sum(s) AS score
          FROM (SELECT word_similarity(w, p.name) AS s FROM unnest(kw.words) w) z
          WHERE s >= ${FUZZY_NAME_SIMILARITY}
        ) fz ON true
        WHERE p.organization_id = ${organizationId}
          AND p.is_active = true
          AND p.deleted_at IS NULL
          AND ((kw.t IS NOT NULL AND (p.search_vector @@ kw.t OR ${profileTsv} @@ kw.t)) OR fz.score >= ${FUZZY_NAME_SIMILARITY})
          ${categoryFilter}
          ${colorFilter}
        ORDER BY ${keywordScore} DESC
        LIMIT ${candidatePoolSize}
      ),
      ${vectorCte}
      SELECT
        coalesce(k.id, v.id) AS id,
        coalesce(${keywordWeight}::float / (${rrfK} + k.rnk), 0) + coalesce(1.0 / (${rrfK} + v.rnk), 0) AS score
      FROM keyword_ranked k
      FULL OUTER JOIN vector_ranked v ON v.id = k.id
      ORDER BY score DESC
      LIMIT ${limit}
    `);

    return (rows as any[])
      .filter((r) => r.id)
      .map((r) => ({ productId: String(r.id), rrfScore: Number(r.score) }));
  }

  /**
   * Prefer base64 data URL so vision/CLIP APIs can see private S3/Garage media.
   */
  async resolveVisionImageInput(
    image: InboundCustomerImageRef,
  ): Promise<string | null> {
    try {
      const payload = await this.storageService.resolveProviderMediaPayload({
        mediaUrl: image.url,
        storageKey: image.storageKey,
      });
      if (payload.fromStorage && payload.media) {
        const mime = payload.mimeType || image.mimeType || 'image/jpeg';
        return `data:${mime};base64,${payload.media}`;
      }
      if (
        typeof payload.media === 'string' &&
        /^https?:\/\//i.test(payload.media)
      ) {
        return payload.media;
      }
      if (typeof payload.media === 'string' && payload.media.length > 64) {
        const mime = payload.mimeType || image.mimeType || 'image/jpeg';
        return `data:${mime};base64,${payload.media}`;
      }
    } catch (err: any) {
      this.logger.warn(
        `resolveVisionImageInput failed: ${err?.message || err}`,
      );
    }

    if (image.url && /^https?:\/\//i.test(image.url)) return image.url;
    if (image.url?.startsWith('data:')) return image.url;
    if (image.storageKey) {
      return this.resolveAbsoluteImageUrl(
        this.storageService.getPublicUrl(image.storageKey),
      );
    }
    return null;
  }

  /**
   * Queue products for embedding. When Gemini multimodal is available (or
   * force=true), re-queues ready products so caption-era vectors get replaced.
   */
  async backfillPendingForOrg(
    organizationId: string,
    opts?: { force?: boolean },
  ): Promise<number> {
    const multimodal =
      await this.aiCore.canUseMultimodalEmbedding(organizationId);
    const force = opts?.force === true || (opts?.force !== false && multimodal);

    const rows = await this.db.db
      .select({
        id: products.id,
        images: products.images,
        embedStatus: products.embedStatus,
      })
      .from(products)
      .where(
        and(
          eq(products.organizationId, organizationId),
          isNull(products.deletedAt),
          eq(products.isActive, true),
        ),
      );

    let enqueued = 0;
    for (const row of rows) {
      const hasImage = (row.images || []).some(
        (u) => typeof u === 'string' && u.trim() && !isProductVideoUrl(u),
      );
      if (!hasImage) continue;
      if (!force && row.embedStatus === 'ready') continue;
      await this.enqueueEmbed(organizationId, row.id, { force: true });
      enqueued++;
    }
    this.logger.log(
      `backfillPendingForOrg org=${organizationId} enqueued=${enqueued} force=${force} multimodal=${multimodal}`,
    );
    return enqueued;
  }

  async isMultimodalEmbeddingEnabled(
    organizationId?: string,
  ): Promise<boolean> {
    if (organizationId) {
      return this.aiCore.canUseMultimodalEmbedding(organizationId);
    }
    return this.aiCore.isMultimodalEmbeddingEnabled();
  }

  private resolveAbsoluteImageUrl(url: string): string {
    const trimmed = url.trim();
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    const base =
      process.env.API_PUBLIC_URL ||
      process.env.BACKEND_URL ||
      'http://localhost:4000';
    if (trimmed.startsWith('/')) {
      return `${base.replace(/\/+$/, '')}${trimmed}`;
    }
    return trimmed;
  }
}
