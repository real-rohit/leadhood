import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { and, eq, isNotNull, isNull, lt, or } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  productMedia,
  productMediaMirrors,
  products,
} from '../../core/database/schema/products.js';
import { StorageService } from '../../infrastructure/storage/storage.service.js';
import { retentionCutoff } from '../../infrastructure/storage/storage-retention.util.js';
import {
  bufferLooksLikeHtml,
  isHtmlMediaMime,
} from '../../shared/utils/meta-attachment-media.util.js';
import {
  PRODUCT_MEDIA_MAINTENANCE_JOB,
  PRODUCT_MEDIA_MIRROR_JOB,
  PRODUCT_MEDIA_QUEUE,
  type ProductMediaJobData,
} from './product-embed.constants.js';
import {
  applyMirrorMap,
  mirrorObjectKey,
  productMediaPrefix,
  sameUrlList,
  sourceMediaOfProduct,
} from './product-media-mirror.util.js';

const MIRROR_CONCURRENCY = 4;
const MAX_MIRROR_ATTEMPTS = 3;
const DOWNLOAD_TIMEOUT_MS = 180_000;
const MAX_MEDIA_BYTES = 200 * 1024 * 1024;

type MirrorTask = { productId: string; sourceUrl: string; attempts: number };

/**
 * Copies external catalog media (Meili/EasyStone) into our storage and
 * purges media of products that stayed inactive past the retention window.
 */
@Injectable()
export class ProductMediaMirrorService {
  private readonly logger = new Logger(ProductMediaMirrorService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly storage: StorageService,
    private readonly configService: ConfigService,
    @InjectQueue(PRODUCT_MEDIA_QUEUE)
    private readonly queue: Queue<ProductMediaJobData>,
  ) {}

  isMirrorEnabled(): boolean {
    return (
      this.configService.get<string>('PRODUCT_MEDIA_MIRROR_ENABLED') ===
        'true' && this.storage.isRemoteStorageEnabled()
    );
  }

  async ensureScheduler(): Promise<void> {
    await this.queue.add(
      PRODUCT_MEDIA_MAINTENANCE_JOB,
      { organizationId: '__scheduler__' },
      {
        jobId: 'product-media-maintenance',
        repeat: { every: 60 * 60_000 },
        removeOnComplete: true,
        removeOnFail: { age: 86400 },
      },
    );
  }

  /** Hourly: purge expired inactive-product media, then catch up any unmirrored media. */
  async runMaintenanceTick(): Promise<void> {
    await this.purgeInactiveProductMedia();
    if (!this.isMirrorEnabled()) return;

    const orgs = await this.db.db
      .selectDistinct({ organizationId: products.organizationId })
      .from(products)
      .where(
        and(
          eq(products.source, 'external_mirror'),
          eq(products.isActive, true),
          isNull(products.deletedAt),
        ),
      );
    for (const { organizationId } of orgs) {
      await this.enqueueOrgMirror(organizationId);
    }
  }

  async enqueueOrgMirror(organizationId: string): Promise<void> {
    if (!this.isMirrorEnabled()) return;
    // BullMQ rejects custom jobIds that contain ':'.
    const jobId = `product-media-mirror-${organizationId}`;
    const existing = await this.queue.getJob(jobId);
    if (existing) {
      const state = await existing.getState();
      if (state === 'active' || state === 'waiting' || state === 'delayed') {
        return;
      }
      try {
        await existing.remove();
      } catch (err: any) {
        this.logger.warn(
          `Could not remove stale product-media job ${jobId} (${state}): ${err?.message || err}`,
        );
        return;
      }
    }
    await this.queue.add(
      PRODUCT_MEDIA_MIRROR_JOB,
      { organizationId },
      {
        jobId,
        removeOnComplete: { count: 10, age: 3600 },
        removeOnFail: { count: 50, age: 86400 },
      },
    );
  }

  /** productId → (source URL → our public URL), for mirrors that finished. */
  async loadMirroredUrlMap(
    organizationId: string,
  ): Promise<Map<string, Map<string, string>>> {
    const rows = await this.db.db
      .select({
        productId: productMediaMirrors.productId,
        sourceUrl: productMediaMirrors.sourceUrl,
        storageKey: productMediaMirrors.storageKey,
      })
      .from(productMediaMirrors)
      .where(
        and(
          eq(productMediaMirrors.organizationId, organizationId),
          eq(productMediaMirrors.status, 'done'),
        ),
      );

    const byProduct = new Map<string, Map<string, string>>();
    for (const row of rows) {
      let map = byProduct.get(row.productId);
      if (!map) {
        map = new Map();
        byProduct.set(row.productId, map);
      }
      map.set(row.sourceUrl, this.storage.getPublicUrl(row.storageKey));
    }
    return byProduct;
  }

  async mirrorOrganization(
    organizationId: string,
  ): Promise<{ mirrored: number; failed: number; removed: number }> {
    if (!this.isMirrorEnabled()) return { mirrored: 0, failed: 0, removed: 0 };

    const rows = await this.db.db
      .select({
        id: products.id,
        images: products.images,
        videos: products.videos,
        metadata: products.metadata,
      })
      .from(products)
      .where(
        and(
          eq(products.organizationId, organizationId),
          eq(products.source, 'external_mirror'),
          eq(products.isActive, true),
          isNull(products.deletedAt),
        ),
      );

    const mirrors = await this.db.db
      .select()
      .from(productMediaMirrors)
      .where(eq(productMediaMirrors.organizationId, organizationId));
    const mirrorsByProduct = new Map<string, typeof mirrors>();
    for (const m of mirrors) {
      const list = mirrorsByProduct.get(m.productId) || [];
      list.push(m);
      mirrorsByProduct.set(m.productId, list);
    }

    const tasks: MirrorTask[] = [];
    let removed = 0;
    for (const product of rows) {
      const source = sourceMediaOfProduct(product);
      const wanted = new Set([...source.images, ...source.videos]);
      const existing = mirrorsByProduct.get(product.id) || [];

      // The catalog dropped or replaced a file — remove our copy too.
      for (const m of existing.filter((m) => !wanted.has(m.sourceUrl))) {
        await this.deleteObjectQuietly(m.storageKey);
        await this.db.db
          .delete(productMediaMirrors)
          .where(eq(productMediaMirrors.id, m.id));
        removed++;
      }

      const bySource = new Map(existing.map((m) => [m.sourceUrl, m]));
      for (const sourceUrl of wanted) {
        const m = bySource.get(sourceUrl);
        if (m?.status === 'done') continue;
        if (m && m.attempts >= MAX_MIRROR_ATTEMPTS) continue;
        tasks.push({
          productId: product.id,
          sourceUrl,
          attempts: m?.attempts ?? 0,
        });
      }
    }

    let mirrored = 0;
    let failed = 0;
    let next = 0;
    const worker = async () => {
      while (next < tasks.length) {
        const task = tasks[next++];
        if (await this.mirrorOne(organizationId, task)) mirrored++;
        else failed++;
      }
    };
    await Promise.all(
      Array.from(
        { length: Math.min(MIRROR_CONCURRENCY, tasks.length) },
        worker,
      ),
    );

    await this.applyMirroredUrls(organizationId, rows);

    if (tasks.length || removed) {
      this.logger.log(
        `Product media mirror org=${organizationId} mirrored=${mirrored} failed=${failed} removed=${removed}`,
      );
    }
    return { mirrored, failed, removed };
  }

  /** Point products.images/videos at our copies. No re-embed: same pictures, new host. */
  private async applyMirroredUrls(
    organizationId: string,
    rows: Array<{
      id: string;
      images: string[];
      videos: string[];
      metadata: Record<string, any>;
    }>,
  ): Promise<void> {
    const mirrored = await this.loadMirroredUrlMap(organizationId);
    for (const product of rows) {
      const source = sourceMediaOfProduct(product);
      const map = mirrored.get(product.id) || new Map<string, string>();
      const images = applyMirrorMap(source.images, map);
      const videos = applyMirrorMap(source.videos, map);
      if (
        sameUrlList(images, product.images || []) &&
        sameUrlList(videos, product.videos || [])
      ) {
        continue;
      }
      await this.db.db
        .update(products)
        .set({ images, videos })
        .where(eq(products.id, product.id));
    }
  }

  private async mirrorOne(
    organizationId: string,
    task: MirrorTask,
  ): Promise<boolean> {
    const storageKey = mirrorObjectKey(
      organizationId,
      task.productId,
      task.sourceUrl,
    );
    try {
      const response = await fetch(task.sourceUrl, {
        signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const declared = Number(response.headers.get('content-length') || 0);
      if (declared > MAX_MEDIA_BYTES) {
        throw new Error(`too large (${declared} bytes)`);
      }
      const mimeType = (response.headers.get('content-type') || '')
        .split(';')[0]
        .trim();
      const buffer = Buffer.from(await response.arrayBuffer());
      if (!buffer.length) throw new Error('empty body');
      if (
        isHtmlMediaMime(mimeType.toLowerCase()) ||
        bufferLooksLikeHtml(buffer)
      ) {
        throw new Error('source returned HTML, not media');
      }

      await this.storage.uploadBuffer(
        storageKey,
        buffer,
        mimeType || undefined,
      );
      await this.upsertMirror(organizationId, task, {
        storageKey,
        status: 'done',
        sizeBytes: buffer.length,
        error: null,
      });
      return true;
    } catch (err: any) {
      const message = String(err?.message || err).slice(0, 500);
      await this.upsertMirror(organizationId, task, {
        storageKey,
        status: 'failed',
        sizeBytes: null,
        error: message,
      });
      this.logger.warn(
        `Product media mirror failed product=${task.productId} url=${task.sourceUrl}: ${message}`,
      );
      return false;
    }
  }

  private async upsertMirror(
    organizationId: string,
    task: MirrorTask,
    values: {
      storageKey: string;
      status: 'done' | 'failed';
      sizeBytes: number | null;
      error: string | null;
    },
  ): Promise<void> {
    const now = new Date();
    await this.db.db
      .insert(productMediaMirrors)
      .values({
        organizationId,
        productId: task.productId,
        sourceUrl: task.sourceUrl,
        ...values,
        attempts: task.attempts + 1,
      })
      .onConflictDoUpdate({
        target: [productMediaMirrors.productId, productMediaMirrors.sourceUrl],
        set: { ...values, attempts: task.attempts + 1, updatedAt: now },
      });
  }

  /**
   * Media of products inactive/deleted for longer than
   * MEDIA_RETENTION_INACTIVE_PRODUCT_DAYS: delete every object under the
   * product's prefix (mirrored + manual uploads). Active products are never touched.
   */
  async purgeInactiveProductMedia(): Promise<number> {
    const days =
      this.configService.get<number>('MEDIA_RETENTION_INACTIVE_PRODUCT_DAYS') ??
      5;
    const cutoff = retentionCutoff(new Date(), days);

    const due = await this.db.db
      .select({
        id: products.id,
        organizationId: products.organizationId,
        source: products.source,
        images: products.images,
        videos: products.videos,
        metadata: products.metadata,
      })
      .from(products)
      .where(
        and(
          isNull(products.mediaPurgedAt),
          isNotNull(products.deactivatedAt),
          lt(products.deactivatedAt, cutoff),
          or(eq(products.isActive, false), isNotNull(products.deletedAt)),
        ),
      );

    for (const product of due) {
      const prefix = productMediaPrefix(product.organizationId, product.id);
      const objects = await this.storage.listStoredObjects(prefix);
      for (const obj of objects) {
        await this.deleteObjectQuietly(obj.key);
      }

      // Mirrored products fall back to the catalog's own URLs; local products
      // just lose the links to files we deleted.
      const source = sourceMediaOfProduct(product);
      const ours = (url: string) => url.includes(prefix);
      const images =
        product.source === 'external_mirror'
          ? source.images
          : (product.images || []).filter((url) => !ours(url));
      const videos =
        product.source === 'external_mirror'
          ? source.videos
          : (product.videos || []).filter((url) => !ours(url));

      await this.db.db
        .delete(productMediaMirrors)
        .where(eq(productMediaMirrors.productId, product.id));
      await this.db.db
        .delete(productMedia)
        .where(eq(productMedia.productId, product.id));
      await this.db.db
        .update(products)
        .set({ images, videos, mediaPurgedAt: new Date() })
        .where(eq(products.id, product.id));
    }

    if (due.length) {
      this.logger.log(
        `Purged media of ${due.length} product(s) inactive for over ${days}d`,
      );
    }
    return due.length;
  }

  private async deleteObjectQuietly(key: string): Promise<void> {
    try {
      await this.storage.delete(key);
    } catch (err: any) {
      this.logger.warn(`Failed to delete ${key}: ${err?.message || err}`);
    }
  }
}
