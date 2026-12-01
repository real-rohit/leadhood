import {
  BadRequestException,
  Injectable,
  NotFoundException,
  Inject,
  forwardRef,
} from '@nestjs/common';
import { DatabaseService } from '../../core/database/database.service';
import {
  organizations,
  productMedia,
  products,
} from '../../core/database/schema';
import { eq, and, isNull, sql, asc } from 'drizzle-orm';
import { basename, join } from 'node:path';
import { promises as fs } from 'node:fs';
import { StorageService } from '../../infrastructure/storage/storage.service.js';
import { ProductEmbeddingService } from './product-embedding.service.js';
import {
  MAX_PRODUCT_VIDEO_BYTES,
  moveUrlToFront,
  productUploadError,
  productUploadKind,
} from './product-media-upload.util.js';
import {
  PRIMARY_MEDIA_KIND,
  allowedMediaKinds,
  buildGenerationPrompt,
  cleanMediaTags,
  mediaKindKey,
  resolveProductMediaSettings,
  type ProductMediaSettings,
} from './product-media-settings.util.js';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import {
  fetchRemoteMedia,
  fileNameFromUrl,
} from './remote-media-fetch.util.js';
import { isProductVideoUrl } from './external-product-media.util.js';
import { mediaMatchKey } from './product-share.util.js';
import {
  productMediaListToUrls,
  productMediaToKey,
} from '../../infrastructure/storage/product-media-key.util.js';
import { applyWatermark, type WatermarkSettings } from './watermark.util.js';

const SYNCED_MEDIA_READONLY =
  'Photos and videos of synced catalog products are managed by the catalog source';

/** Photo type and labels given with an upload. */
export type ProductMediaLabels = {
  kind?: string;
  tags?: unknown;
  caption?: string | null;
  aiGenerated?: boolean;
};

export type ProductMediaItem = {
  /** null for a product photo that is only a pasted link (no stored file). */
  id: string | null;
  url: string;
  kind: string;
  mediaType: 'image' | 'video';
  tags: string[];
  caption: string | null;
  aiGenerated: boolean;
  isCover: boolean;
  position: number;
  fileName: string | null;
  createdAt: Date | null;
};

@Injectable()
export class MediaService {
  private readonly uploadDir = join(process.cwd(), 'uploads');

  constructor(
    private readonly databaseService: DatabaseService,
    private readonly storageService: StorageService,
    @Inject(forwardRef(() => ProductEmbeddingService))
    private readonly embeddingService: ProductEmbeddingService,
    @Inject(forwardRef(() => AiCoreService))
    private readonly aiCore: AiCoreService,
  ) {
    this.ensureUploadDirExists().catch((err) => {
      console.error('Failed to create uploads directory:', err);
    });
  }

  private async ensureUploadDirExists() {
    try {
      await fs.access(this.uploadDir);
    } catch {
      await fs.mkdir(this.uploadDir, { recursive: true });
    }
  }

  /** The org's photo types and AI rules (AI Orchestration → Product photos). */
  async getMediaSettings(
    organizationId: string,
  ): Promise<ProductMediaSettings> {
    const [org] = await this.databaseService.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    return resolveProductMediaSettings(
      (org?.settings as Record<string, unknown> | undefined)?.productMedia,
    );
  }

  /** Validated kind/tags/caption for a photo; unknown kinds are rejected with the allowed list. */
  private async resolveLabels(
    organizationId: string,
    labels: ProductMediaLabels = {},
  ) {
    const kind = labels.kind ? mediaKindKey(labels.kind) : PRIMARY_MEDIA_KIND;
    if (kind !== PRIMARY_MEDIA_KIND) {
      const allowed = allowedMediaKinds(
        await this.getMediaSettings(organizationId),
      );
      if (!allowed.has(kind)) {
        throw new BadRequestException(
          `Unknown photo type "${labels.kind}". Allowed: ${[...allowed].join(', ')} (add types in AI Orchestration → Product photos)`,
        );
      }
    }
    const caption =
      typeof labels.caption === 'string'
        ? labels.caption.trim().slice(0, 300) || null
        : null;
    return {
      kind,
      tags: cleanMediaTags(labels.tags),
      caption,
      aiGenerated: labels.aiGenerated === true,
    };
  }

  async uploadProductMedia(
    organizationId: string,
    productId: string,
    fileName: string,
    mimeType: string,
    base64Data: string,
    labels: ProductMediaLabels = {},
  ) {
    let cleanBase64 = base64Data || '';
    if (cleanBase64.includes(';base64,')) {
      cleanBase64 = cleanBase64.split(';base64,')[1];
    }

    if (
      !cleanBase64 ||
      !/^[A-Za-z0-9+/]*={0,2}$/.test(cleanBase64) ||
      cleanBase64.length % 4 !== 0
    )
      throw new BadRequestException('Invalid base64 fileData');
    const buffer = Buffer.from(cleanBase64, 'base64');
    return this.saveProductMedia(
      organizationId,
      productId,
      fileName,
      mimeType,
      buffer,
      labels,
    );
  }

  /** Same as uploadProductMedia, but the file is downloaded from a public link. */
  /**
   * Download a public link into memory for an upload (private addresses blocked, size capped).
   * Only the stored file is kept afterwards — never the outside link.
   */
  async downloadForUpload(
    fileUrl: string,
    opts: { fileName?: string; mimeType?: string } = {},
  ): Promise<{ fileName: string; mimeType: string; buffer: Buffer }> {
    let downloaded: Awaited<ReturnType<typeof fetchRemoteMedia>>;
    try {
      downloaded = await fetchRemoteMedia(fileUrl, MAX_PRODUCT_VIDEO_BYTES);
    } catch (err: any) {
      throw new BadRequestException(
        `Could not download ${fileUrl.slice(0, 120)}: ${err?.message || err}`,
      );
    }
    const mimeType = opts.mimeType || downloaded.mimeType;
    const fileName =
      opts.fileName ||
      fileNameFromUrl(
        downloaded.finalUrl,
        `photo.${(mimeType.split('/')[1] || 'jpg').replace('jpeg', 'jpg')}`,
      );
    const error = productUploadError(
      productUploadKind(mimeType, fileName),
      downloaded.buffer.length,
    );
    if (error) throw new BadRequestException(`${fileName}: ${error}`);
    return { fileName, mimeType, buffer: downloaded.buffer };
  }

  /** Same as uploadProductMedia, but the file is downloaded from a public link and stored. */
  async uploadProductMediaFromUrl(
    organizationId: string,
    productId: string,
    fileUrl: string,
    labels: ProductMediaLabels & { fileName?: string; mimeType?: string } = {},
  ) {
    await this.findEditableProduct(organizationId, productId);
    const file = await this.downloadForUpload(fileUrl, labels);
    return this.saveProductMedia(
      organizationId,
      productId,
      file.fileName,
      file.mimeType,
      file.buffer,
      labels,
    );
  }

  /** Store file bytes already in memory (decoded base64 or a download) on a product. */
  async uploadProductMediaBuffer(
    organizationId: string,
    productId: string,
    fileName: string,
    mimeType: string,
    buffer: Buffer,
    labels: ProductMediaLabels = {},
  ) {
    return this.saveProductMedia(
      organizationId,
      productId,
      fileName,
      mimeType,
      buffer,
      labels,
    );
  }

  private async saveProductMedia(
    organizationId: string,
    productId: string,
    fileName: string,
    mimeType: string,
    buffer: Buffer,
    rawLabels: ProductMediaLabels,
  ) {
    const product = await this.findEditableProduct(organizationId, productId);
    const labels = await this.resolveLabels(organizationId, rawLabels);
    const fileSize = buffer.length;
    const kind = productUploadKind(mimeType, fileName);
    const uploadError = productUploadError(kind, fileSize);
    if (uploadError) throw new BadRequestException(uploadError);
    const uniqueName = this.storageService.buildUniqueFileName(
      fileName,
      mimeType,
    );
    const key = this.storageService.buildObjectKey(
      'products',
      organizationId,
      productId,
      uniqueName,
    );

    let publicUrl: string;
    if (this.storageService.isRemoteStorageEnabled()) {
      const uploaded = await this.storageService.uploadBuffer(
        key,
        buffer,
        mimeType,
      );
      publicUrl = uploaded.publicUrl || this.storageService.getPublicUrl(key);
    } else {
      // Local disk under uploads/ so /api/media/file/:filename still works
      const filePath = join(this.uploadDir, uniqueName);
      await fs.writeFile(filePath, buffer);
      publicUrl = `/api/media/file/${uniqueName}`;
    }

    const isPrimary = labels.kind === PRIMARY_MEDIA_KIND;
    const [{ next } = { next: 0 }] = isPrimary
      ? [{ next: 0 }]
      : await this.databaseService.db
          .select({
            next: sql<number>`coalesce(max(${productMedia.position}), -1)::int + 1`,
          })
          .from(productMedia)
          .where(
            and(
              eq(productMedia.productId, product.id),
              eq(productMedia.kind, labels.kind),
            ),
          );

    const [mediaRecord] = await this.databaseService.db
      .insert(productMedia)
      .values({
        organizationId,
        productId,
        url: publicUrl,
        key: this.storageService.isRemoteStorageEnabled() ? key : uniqueName,
        fileName,
        mimeType,
        fileSize,
        kind: labels.kind,
        tags: labels.tags,
        caption: labels.caption,
        aiGenerated: labels.aiGenerated,
        position: next,
      })
      .returning();

    // Other photo types live only in product_media: products.images (cover, photo search) is untouched.
    if (!isPrimary) {
      await this.databaseService.db
        .update(products)
        .set({ updatedAt: new Date() })
        .where(eq(products.id, product.id));
      return mediaRecord;
    }

    await this.appendToProduct(
      organizationId,
      product.id,
      publicUrl,
      kind === 'video',
    );
    return mediaRecord;
  }

  /** Add a URL to products.images/videos (SQL append so parallel uploads never drop each other). */
  private async appendToProduct(
    organizationId: string,
    productId: string,
    url: string,
    video: boolean,
  ) {
    const appended = sql`jsonb_build_array(${productMediaToKey(url)}::text)`;
    if (video) {
      await this.databaseService.db
        .update(products)
        .set({
          videos: sql`coalesce(${products.videos}, '[]'::jsonb) || ${appended}`,
          updatedAt: new Date(),
        })
        .where(eq(products.id, productId));
      return;
    }
    await this.databaseService.db
      .update(products)
      .set({
        images: sql`coalesce(${products.images}, '[]'::jsonb) || ${appended}`,
        embedStatus: 'pending',
        embedError: null,
        updatedAt: new Date(),
      })
      .where(eq(products.id, productId));
    await this.embeddingService.enqueueEmbed(organizationId, productId, {
      force: true,
    });
  }

  async uploadMany(
    organizationId: string,
    productId: string,
    files: Array<{ fileName: string; mimeType: string; fileData: string }>,
    labels: ProductMediaLabels = {},
  ) {
    const results = [];
    for (const file of files) {
      results.push(
        await this.uploadProductMedia(
          organizationId,
          productId,
          file.fileName,
          file.mimeType,
          file.fileData,
          labels,
        ),
      );
    }
    return results;
  }

  /**
   * Remove one photo/video from a CRM-managed product. Files we stored under
   * the product's prefix are deleted too; pasted external URLs are just unlinked.
   */
  async removeProductMediaByUrl(
    organizationId: string,
    productId: string,
    requestedUrl: string,
  ) {
    const product = await this.findEditableProduct(organizationId, productId);
    const url = storedMediaUrl(
      [...(product.images || []), ...(product.videos || [])],
      requestedUrl,
    );
    const images = (product.images || []).filter((u) => u !== url);
    const videos = (product.videos || []).filter((u) => u !== url);

    // Uploaded files have a product_media row with their storage key; pasted
    // external URLs have none and are only unlinked.
    const rows = await this.databaseService.db
      .select({ id: productMedia.id, key: productMedia.key })
      .from(productMedia)
      .where(
        and(eq(productMedia.productId, product.id), eq(productMedia.url, url)),
      );
    if (
      rows.length === 0 &&
      images.length === (product.images || []).length &&
      videos.length === (product.videos || []).length
    ) {
      throw new NotFoundException('This photo or video is not on the product');
    }
    for (const row of rows) {
      if (row.key) await this.deleteStoredFile(row.key);
      await this.databaseService.db
        .delete(productMedia)
        .where(eq(productMedia.id, row.id));
    }

    const imagesChanged = images.length !== (product.images || []).length;
    const [updated] = await this.databaseService.db
      .update(products)
      .set({
        images,
        videos,
        ...(imagesChanged
          ? {
              embedStatus: images.length
                ? ('pending' as const)
                : ('skipped' as const),
              embedError: null,
            }
          : {}),
        updatedAt: new Date(),
      })
      .where(eq(products.id, product.id))
      .returning({ images: products.images, videos: products.videos });
    if (imagesChanged && images.length) {
      await this.embeddingService.enqueueEmbed(organizationId, product.id, {
        force: true,
      });
    }
    return updated;
  }

  /** Make one photo the cover (first image — list thumbnail and first one sent). */
  async setCoverImage(
    organizationId: string,
    productId: string,
    requestedUrl: string,
  ) {
    const product = await this.findEditableProduct(organizationId, productId);
    const url = storedMediaUrl(product.images || [], requestedUrl);
    if (!(product.images || []).includes(url)) {
      throw new NotFoundException(
        'This photo is not one of the product photos (only product photos can be the cover)',
      );
    }
    const images = moveUrlToFront(product.images || [], url);
    const [updated] = await this.databaseService.db
      .update(products)
      .set({
        images,
        embedStatus: 'pending',
        embedError: null,
        updatedAt: new Date(),
      })
      .where(eq(products.id, product.id))
      .returning({ images: products.images, videos: products.videos });
    await this.embeddingService.enqueueEmbed(organizationId, product.id, {
      force: true,
    });
    return updated;
  }

  /**
   * Every photo/video of a product, product photos first (cover first), then the other photo types.
   * Product photos that are only pasted links come back with id = null.
   */
  async listProductMedia(
    organizationId: string,
    productId: string,
    kind?: string,
  ): Promise<{
    productId: string;
    productName: string;
    items: ProductMediaItem[];
  }> {
    const [product] = await this.databaseService.db
      .select({
        id: products.id,
        name: products.name,
        images: products.images,
        videos: products.videos,
      })
      .from(products)
      .where(
        and(
          eq(products.organizationId, organizationId),
          eq(products.id, productId),
          isNull(products.deletedAt),
        ),
      )
      .limit(1);
    if (!product)
      throw new NotFoundException(`Product with ID ${productId} not found`);

    const rows = await this.databaseService.db
      .select()
      .from(productMedia)
      .where(eq(productMedia.productId, product.id))
      .orderBy(
        asc(productMedia.kind),
        asc(productMedia.position),
        asc(productMedia.createdAt),
      );
    const byUrl = new Map(
      rows.filter((r) => r.kind === PRIMARY_MEDIA_KIND).map((r) => [r.url, r]),
    );

    const items: ProductMediaItem[] = [];
    const primaryUrls = [...(product.images || []), ...(product.videos || [])];
    primaryUrls.forEach((url, i) => {
      const r = byUrl.get(url);
      items.push({
        id: r?.id ?? null,
        url,
        kind: PRIMARY_MEDIA_KIND,
        mediaType:
          isProductVideoUrl(url) || (product.videos || []).includes(url)
            ? 'video'
            : 'image',
        tags: r?.tags ?? [],
        caption: r?.caption ?? null,
        aiGenerated: r?.aiGenerated ?? false,
        isCover: i === 0 && !(product.videos || []).includes(url),
        position: i,
        fileName: r?.fileName ?? null,
        createdAt: r?.createdAt ?? null,
      });
    });
    for (const r of rows) {
      if (r.kind === PRIMARY_MEDIA_KIND) continue;
      items.push({
        id: r.id,
        url: r.url,
        kind: r.kind,
        mediaType:
          productUploadKind(r.mimeType, r.fileName) === 'video'
            ? 'video'
            : 'image',
        tags: r.tags ?? [],
        caption: r.caption,
        aiGenerated: r.aiGenerated,
        isCover: false,
        position: r.position,
        fileName: r.fileName,
        createdAt: r.createdAt,
      });
    }
    const wanted = kind ? mediaKindKey(kind) : null;
    return {
      productId: product.id,
      productName: product.name,
      items: wanted ? items.filter((m) => m.kind === wanted) : items,
    };
  }

  /**
   * Change a photo's type, tags, caption, AI flag or order. Moving a photo into or out of the
   * product photos updates products.images and re-embeds the product, since the photo search
   * only uses product photos.
   */
  async updateProductMedia(
    organizationId: string,
    mediaId: string,
    patch: ProductMediaLabels & { position?: number },
  ) {
    const [media] = await this.databaseService.db
      .select()
      .from(productMedia)
      .where(
        and(
          eq(productMedia.organizationId, organizationId),
          eq(productMedia.id, mediaId),
        ),
      )
      .limit(1);
    if (!media)
      throw new NotFoundException(`Media with ID ${mediaId} not found`);
    const product = await this.findEditableProduct(
      organizationId,
      media.productId,
    );

    const set: Partial<typeof productMedia.$inferInsert> = {};
    let newKind = media.kind;
    if (patch.kind !== undefined) {
      newKind = (await this.resolveLabels(organizationId, { kind: patch.kind }))
        .kind;
      set.kind = newKind;
    }
    if (patch.tags !== undefined) set.tags = cleanMediaTags(patch.tags);
    if (patch.caption !== undefined) {
      set.caption =
        typeof patch.caption === 'string'
          ? patch.caption.trim().slice(0, 300) || null
          : null;
    }
    if (typeof patch.aiGenerated === 'boolean')
      set.aiGenerated = patch.aiGenerated;
    if (typeof patch.position === 'number' && Number.isFinite(patch.position)) {
      set.position = Math.max(0, Math.round(patch.position));
    }
    if (Object.keys(set).length === 0) {
      throw new BadRequestException(
        'Nothing to change: give kind, tags, caption, aiGenerated or position',
      );
    }
    if (
      newKind !== media.kind &&
      set.position === undefined &&
      newKind !== PRIMARY_MEDIA_KIND
    ) {
      const [{ next }] = await this.databaseService.db
        .select({
          next: sql<number>`coalesce(max(${productMedia.position}), -1)::int + 1`,
        })
        .from(productMedia)
        .where(
          and(
            eq(productMedia.productId, product.id),
            eq(productMedia.kind, newKind),
          ),
        );
      set.position = next;
    }

    const [updated] = await this.databaseService.db
      .update(productMedia)
      .set(set)
      .where(eq(productMedia.id, media.id))
      .returning();

    if (newKind !== media.kind) {
      const video =
        productUploadKind(media.mimeType, media.fileName) === 'video';
      if (newKind === PRIMARY_MEDIA_KIND) {
        if (
          ![...(product.images || []), ...(product.videos || [])].includes(
            media.url,
          )
        ) {
          await this.appendToProduct(
            organizationId,
            product.id,
            media.url,
            video,
          );
        }
      } else {
        const images = (product.images || []).filter((u) => u !== media.url);
        const videos = (product.videos || []).filter((u) => u !== media.url);
        const imagesChanged = images.length !== (product.images || []).length;
        await this.databaseService.db
          .update(products)
          .set({
            images,
            videos,
            ...(imagesChanged
              ? {
                  embedStatus: images.length
                    ? ('pending' as const)
                    : ('skipped' as const),
                  embedError: null,
                }
              : {}),
            updatedAt: new Date(),
          })
          .where(eq(products.id, product.id));
        if (imagesChanged) {
          // Re-embed: with photos left → new cover vector; with none → embedProduct drops the old vector.
          await this.embeddingService.enqueueEmbed(organizationId, product.id, {
            force: true,
          });
        }
      }
    }
    return updated;
  }

  /**
   * Products that have fewer than `minCount` photos of a type (optionally with one tag/scene) —
   * the work list for adding application photos. Includes the cover photo to use as a reference.
   */
  async listProductsMissingMedia(
    organizationId: string,
    opts: {
      kind?: string;
      tag?: string;
      categoryId?: string;
      /** Several categories (any of them). */
      categoryIds?: string[];
      minCount?: number;
      includeInactive?: boolean;
      limit?: number;
      offset?: number;
      /** Internal callers (AI photo runs) may read up to 1000 at once. */
      maxLimit?: number;
    } = {},
  ) {
    const settings = await this.getMediaSettings(organizationId);
    const kind = mediaKindKey(opts.kind || settings.kinds[0]?.key || '');
    if (!kind || !allowedMediaKinds(settings).has(kind)) {
      throw new BadRequestException(
        `Give kind, one of: ${[...allowedMediaKinds(settings)].join(', ')}`,
      );
    }
    const tag = opts.tag ? cleanMediaTags([opts.tag])[0] : undefined;
    const minCount = Math.min(20, Math.max(1, Math.round(opts.minCount ?? 1)));
    const limit = Math.min(
      opts.maxLimit ?? 100,
      Math.max(1, Math.round(opts.limit ?? 25)),
    );
    const categoryIds = [
      ...new Set(
        [
          ...(opts.categoryIds ?? []),
          ...(opts.categoryId ? [opts.categoryId] : []),
        ].filter(Boolean),
      ),
    ];
    const offset = Math.max(0, Math.round(opts.offset ?? 0));

    // Product photos are counted from products.images/videos (pasted links have no media row).
    const count =
      kind === PRIMARY_MEDIA_KIND
        ? sql`(jsonb_array_length(coalesce(p.images, '[]'::jsonb)) + jsonb_array_length(coalesce(p.videos, '[]'::jsonb)))`
        : sql`(SELECT count(*) FROM product_media m
                WHERE m.product_id = p.id AND m.kind = ${kind}
                ${tag ? sql`AND m.tags ? ${tag}` : sql``})`;
    const where = sql`p.organization_id = ${organizationId}
      AND p.deleted_at IS NULL
      ${opts.includeInactive ? sql`` : sql`AND p.is_active = true`}
      ${
        categoryIds.length
          ? sql`AND p.category_id IN (${sql.join(
              categoryIds.map((id) => sql`${id}`),
              sql`, `,
            )})`
          : sql``
      }
      AND ${count} < ${minCount}`;

    const rows = (await this.databaseService.db.execute(sql`
      SELECT p.id, p.name, p.description, p.category_id, p.source, p.images, p.updated_at,
             c.name AS category_name, ${count}::int AS have,
             count(*) OVER ()::int AS total
      FROM products p
      LEFT JOIN product_categories c ON c.id = p.category_id
      WHERE ${where}
      ORDER BY p.created_at, p.id
      LIMIT ${limit} OFFSET ${offset}
    `)) as unknown as Array<Record<string, any>>;

    const total = rows[0]?.total ?? 0;
    return {
      kind,
      tag: tag ?? null,
      minCount,
      total,
      offset,
      hasMore: offset + rows.length < total,
      items: rows.map((r) => {
        const photos = (
          productMediaListToUrls(r.images as string[] | null) || []
        ).filter((u) => !isProductVideoUrl(u));
        return {
          id: r.id as string,
          name: r.name as string,
          description: (r.description as string) || null,
          categoryId: (r.category_id as string) || null,
          categoryName: (r.category_name as string) || null,
          have: r.have as number,
          referencePhotoUrl: photos[0] || null,
          productPhotoUrls: photos.slice(0, 3),
          editable: r.source !== 'external_mirror',
        };
      }),
    };
  }

  /** Price of one AI photo with the org's Gemini photo model (estimate shown before a run). */
  async aiPhotoEstimateUsd(organizationId: string): Promise<number> {
    return this.aiCore.productImageEstimateUsd(organizationId);
  }

  /**
   * Make ONE photo of an org photo type with AI from the product's cover photo (used by the
   * generation runs, product-media-generation.service.ts). The prompt comes from the product and
   * the photo type's name + description (+ optional scene, style, instructions). Saved like an
   * upload and flagged aiGenerated (used only for the chat disclosure).
   */
  async generateOneImage(
    organizationId: string,
    productId: string,
    opts: {
      kind: string;
      scene?: string | null;
      instructions?: string | null;
      /** Put the company logo on the photo. */
      watermark?: WatermarkSettings | null;
    },
  ) {
    const product = await this.findEditableProduct(organizationId, productId);
    const settings = await this.getMediaSettings(organizationId);
    if (!settings.aiGenerationEnabled) {
      throw new BadRequestException(
        'AI photos are turned off (AI Orchestration → Product Photos)',
      );
    }
    const kind = settings.kinds.find((k) => k.key === mediaKindKey(opts.kind));
    if (!kind)
      throw new BadRequestException(
        `Photo type "${opts.kind}" no longer exists`,
      );
    const cover = (product.images || []).find((u) => !isProductVideoUrl(u));
    if (!cover) {
      throw new BadRequestException(
        'The product needs a product photo first — it is the reference for the AI',
      );
    }
    const scene = opts.scene?.trim() || null;
    // Every sent photo gets the logo at send time, so it is not stamped here too (no double logo).
    const watermark = settings.watermark.onSentPhotos ? null : opts.watermark;
    // Load the logo before paying for the photo, so a missing logo costs nothing.
    const logo = watermark ? await this.loadCompanyLogo(organizationId) : null;
    const [info] = (await this.databaseService.db.execute(sql`
      SELECT p.name, p.description, c.name AS category_name
      FROM products p LEFT JOIN product_categories c ON c.id = p.category_id
      WHERE p.id = ${product.id}`)) as unknown as Array<{
      name: string;
      description: string | null;
      category_name: string | null;
    }>;
    const reference =
      (await this.embeddingService.resolveVisionImageInput({
        url: cover,
      })) || cover;
    const image = await this.aiCore.generateImageFromReference(organizationId, {
      referenceImage: reference,
      prompt: buildGenerationPrompt({
        productName: info?.name || 'Product',
        categoryName: info?.category_name,
        description: info?.description,
        kind,
        scene,
        style: settings.generationStyle,
        instructions: opts.instructions,
      }),
    });
    const data =
      logo && watermark
        ? await applyWatermark(image.data, logo, watermark)
        : image.data;
    const ext = image.mimeType.includes('jpeg')
      ? 'jpg'
      : image.mimeType.split('/')[1] || 'png';
    const base = `${kind.key}${scene ? `-${scene}` : ''}`.replace(
      /[^a-z0-9-]+/gi,
      '-',
    );
    return this.saveProductMedia(
      organizationId,
      product.id,
      `${base}.${ext}`,
      image.mimeType,
      data,
      {
        kind: kind.key,
        tags: scene ? [scene] : [],
        caption: [info?.name, scene].filter(Boolean).join(' — ') || null,
        aiGenerated: true,
      },
    );
  }

  /** The org's logo URL (AI Orchestration → Business Identity), or null. */
  async getCompanyLogoUrl(organizationId: string): Promise<string | null> {
    const [org] = await this.databaseService.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    const url = (org?.settings as any)?.businessProfile?.logoUrl;
    return typeof url === 'string' && url.trim() ? url.trim() : null;
  }

  /** The company logo's bytes, for the watermark. */
  async loadCompanyLogo(organizationId: string): Promise<Buffer> {
    const url = await this.getCompanyLogoUrl(organizationId);
    if (!url) {
      throw new BadRequestException(
        'Upload a company logo first (AI Orchestration → Business Identity)',
      );
    }
    try {
      const local = /^\/api\/media\/file\/([^/?#]+)/.exec(url);
      if (local) return await fs.readFile(join(this.uploadDir, local[1]));
      const dataUrl = /^data:[^;]+;base64,(.*)$/s.exec(url);
      if (dataUrl) return Buffer.from(dataUrl[1], 'base64');
      // Our own storage first (works for private buckets), then a plain download.
      const resolved = await this.embeddingService.resolveVisionImageInput({
        url,
      });
      const inline = resolved && /^data:[^;]+;base64,(.*)$/s.exec(resolved);
      if (inline) return Buffer.from(inline[1], 'base64');
      if (/^https?:\/\//i.test(url))
        return (await fetchRemoteMedia(url, 5 * 1024 * 1024)).buffer;
    } catch (err: any) {
      throw new BadRequestException(
        `Could not read the company logo: ${err?.message || err}`,
      );
    }
    throw new BadRequestException(
      'Could not read the company logo — upload it again',
    );
  }

  /** Remote storage key, or a legacy file name under ./uploads. */
  private async deleteStoredFile(key: string): Promise<void> {
    if (this.storageService.isRemoteStorageEnabled()) {
      try {
        await this.storageService.delete(key);
      } catch (err: any) {
        console.warn(
          `Product media delete failed for ${key}: ${err?.message || err}`,
        );
      }
      return;
    }
    try {
      await fs.unlink(join(this.uploadDir, key.split('/').pop() || key));
    } catch {
      console.warn(`File on disk not found for deletion: ${key}`);
    }
  }

  /** CRM-managed product of this org; synced catalog products are read-only here. */
  private async findEditableProduct(organizationId: string, productId: string) {
    const [product] = await this.databaseService.db
      .select({
        id: products.id,
        source: products.source,
        images: products.images,
        videos: products.videos,
      })
      .from(products)
      .where(
        and(
          eq(products.organizationId, organizationId),
          eq(products.id, productId),
          isNull(products.deletedAt),
        ),
      )
      .limit(1);
    if (!product) {
      throw new NotFoundException(`Product with ID ${productId} not found`);
    }
    if (product.source === 'external_mirror') {
      throw new BadRequestException(SYNCED_MEDIA_READONLY);
    }
    return product;
  }

  async getFilePath(
    filename: string,
  ): Promise<{ path: string; mimeType: string }> {
    // Only a plain file name: never a path out of the uploads folder.
    const name = basename(filename);
    if (!name || name !== filename || name.startsWith('.'))
      throw new NotFoundException('Requested file not found');
    // Legacy local uploads/media-* paths sit at the top; local disk storage puts newer files
    // in sub-folders (products/<org>/marketing/…) while their link carries only the name.
    let filePath = join(this.uploadDir, name);
    try {
      await fs.access(filePath);
    } catch {
      const found = await this.findLocalUpload(name);
      if (!found) throw new NotFoundException('Requested file not found');
      filePath = found;
    }

    const ext = filename.split('.').pop()?.toLowerCase();
    let mimeType = 'application/octet-stream';
    if (ext === 'jpg' || ext === 'jpeg') mimeType = 'image/jpeg';
    else if (ext === 'png') mimeType = 'image/png';
    else if (ext === 'gif') mimeType = 'image/gif';
    else if (ext === 'webp') mimeType = 'image/webp';
    else if (ext === 'pdf') mimeType = 'application/pdf';
    else if (ext === 'mp4') mimeType = 'video/mp4';

    return { path: filePath, mimeType };
  }

  /** Local disk storage only: where a file name lives under uploads/ (remembered once found). */
  private readonly localUploads = new Map<string, string>();
  private async findLocalUpload(name: string): Promise<string | null> {
    const known = this.localUploads.get(name);
    if (known) return known;
    const walk = async (dir: string, depth: number): Promise<string | null> => {
      if (depth > 6) return null;
      let entries: import('node:fs').Dirent[];
      try {
        entries = await fs.readdir(dir, { withFileTypes: true });
      } catch {
        return null;
      }
      for (const e of entries)
        if (e.isFile() && e.name === name) return join(dir, e.name);
      for (const e of entries)
        if (e.isDirectory() && !e.name.startsWith('.')) {
          const hit = await walk(join(dir, e.name), depth + 1);
          if (hit) return hit;
        }
      return null;
    };
    const found = await walk(this.uploadDir, 0);
    if (found) {
      if (this.localUploads.size > 5000) this.localUploads.clear();
      this.localUploads.set(name, found);
    }
    return found;
  }

  async removeMedia(organizationId: string, id: string) {
    const [media] = await this.databaseService.db
      .select()
      .from(productMedia)
      .where(
        and(
          eq(productMedia.organizationId, organizationId),
          eq(productMedia.id, id),
        ),
      )
      .limit(1);

    if (!media) {
      throw new NotFoundException(`Media file with ID ${id} not found`);
    }
    await this.findEditableProduct(organizationId, media.productId);

    if (media.key) await this.deleteStoredFile(media.key);

    await this.databaseService.db
      .delete(productMedia)
      .where(eq(productMedia.id, id));

    const [product] = await this.databaseService.db
      .select({
        id: products.id,
        images: products.images,
        videos: products.videos,
      })
      .from(products)
      .where(eq(products.id, media.productId))
      .limit(1);

    if (product) {
      const updatedImages = (product.images || []).filter(
        (url) => url !== media.url,
      );
      const updatedVideos = (product.videos || []).filter(
        (url) => url !== media.url,
      );
      const imagesChanged =
        updatedImages.join('|') !== (product.images || []).join('|');

      await this.databaseService.db
        .update(products)
        .set({
          images: updatedImages,
          videos: updatedVideos,
          ...(imagesChanged
            ? { embedStatus: 'pending' as const, embedError: null }
            : {}),
          updatedAt: new Date(),
        })
        .where(eq(products.id, product.id));

      if (imagesChanged) {
        await this.embeddingService.enqueueEmbed(organizationId, product.id, {
          force: true,
        });
      }
    }

    return { success: true, productId: media.productId, url: media.url };
  }
}

/** The product's own copy of `url` — same file on an old media host (e.g. media.ventaiq.in) matches. */
function storedMediaUrl(stored: string[], url: string): string {
  if (stored.includes(url)) return url;
  const key = mediaMatchKey(url);
  return stored.find((u) => mediaMatchKey(u) === key) ?? url;
}
