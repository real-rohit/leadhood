import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service';
import {
  productMedia,
  productMediaGenerationItems,
  productMediaGenerationRuns,
  products,
} from '../../core/database/schema';
import {
  PRODUCT_MEDIA_GENERATE_ITEM_JOB,
  PRODUCT_MEDIA_QUEUE,
  type ProductMediaJobData,
} from './product-embed.constants.js';
import { MediaService } from './media.service.js';
import { resolveWatermark, type WatermarkSettings } from './watermark.util.js';
import {
  AI_PHOTO_COST_USD,
  cleanMediaTags,
  mediaKindKey,
} from './product-media-settings.util.js';
import { isProductVideoUrl } from './external-product-media.util.js';
import { productMediaToUrl } from '../../infrastructure/storage/product-media-key.util.js';

/** What to make for each product: a photo type and its scenes (one photo each) or a count. */
export type GenerationPlanEntry = { kind: string; scenes?: unknown; count?: number };

export type GenerationRequest = {
  /** These products. Without it: active products missing photos of each chosen type. */
  productIds?: string[];
  /** With productIds: skip a type the product already has photos of. Always on without productIds. */
  onlyMissing?: boolean;
  categoryId?: string;
  /** Only products in these categories (any of them) when picking missing ones. */
  categoryIds?: string[];
  /** Optional cap: at most this many products per type when picking missing ones (cost control). Omit = all. */
  limit?: number;
  plan: GenerationPlanEntry[];
  instructions?: string;
  /** Company logo on the photos: true = org's watermark settings; an object changes them for this run. */
  watermark?: boolean | Partial<WatermarkSettings> | null;
};

export type GenerationActor = { userId?: string | null; source: 'web' | 'mobile' | 'mcp' };

const MAX_ITEMS_PER_RUN = 400;

/**
 * "Make photos with AI" runs: a request becomes items (product × photo type × scene), each made by
 * its own background job so progress, failures and the result can be shown and retried.
 */
@Injectable()
export class ProductMediaGenerationService {
  private readonly logger = new Logger(ProductMediaGenerationService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly media: MediaService,
    @InjectQueue(PRODUCT_MEDIA_QUEUE)
    private readonly queue: Queue<ProductMediaJobData>,
  ) {}

  /** The items a request would make, without starting anything (count + cost estimate). */
  async plan(organizationId: string, req: GenerationRequest) {
    const settings = await this.media.getMediaSettings(organizationId);
    if (!settings.aiGenerationEnabled) {
      throw new BadRequestException('AI photos are turned off (AI Orchestration → Product Photos)');
    }
    if (!Array.isArray(req?.plan) || req.plan.length === 0) {
      throw new BadRequestException('plan needs at least one photo type: [{ kind, scenes?, count? }]');
    }
    const shots: Array<{ kind: string; scene: string | null }> = [];
    const kinds: string[] = [];
    for (const entry of req.plan) {
      const key = mediaKindKey(entry?.kind);
      if (!settings.kinds.some((k) => k.key === key)) {
        throw new BadRequestException(
          settings.kinds.length
            ? `Unknown photo type "${entry?.kind}". Use one of: ${settings.kinds.map((k) => k.key).join(', ')}`
            : 'Add a photo type first (AI Orchestration → Product Photos)',
        );
      }
      if (kinds.includes(key)) throw new BadRequestException(`Photo type "${key}" is in the plan twice`);
      kinds.push(key);
      const scenes = cleanMediaTags(entry.scenes).slice(0, 6);
      const count = Math.min(4, Math.max(1, Math.round(Number(entry.count) || 1)));
      if (scenes.length) scenes.forEach((scene) => shots.push({ kind: key, scene }));
      else for (let i = 0; i < count; i++) shots.push({ kind: key, scene: null });
    }

    const explicit = Array.isArray(req.productIds) && req.productIds.length > 0;
    const onlyMissing = explicit ? req.onlyMissing === true : true;
    // No limit = every matching product (the run size cap below still applies).
    const limit = req.limit ? Math.min(1000, Math.max(1, Math.round(Number(req.limit)))) : 1000;

    // Candidate products with what we need to judge them.
    let candidates: Array<{ id: string; name: string; cover: string | null; synced: boolean }> = [];
    const missingByKind = new Map<string, Set<string>>();
    if (explicit) {
      const ids = [...new Set(req.productIds!.filter((id) => typeof id === 'string'))].slice(0, 200);
      const rows = await this.db.db
        .select({ id: products.id, name: products.name, images: products.images, source: products.source })
        .from(products)
        .where(and(eq(products.organizationId, organizationId), inArray(products.id, ids), isNull(products.deletedAt)));
      if (rows.length !== ids.length) {
        const found = new Set(rows.map((r) => r.id));
        throw new NotFoundException(`Products not found: ${ids.filter((id) => !found.has(id)).join(', ')}`);
      }
      candidates = rows.map((r) => ({
        id: r.id,
        name: r.name,
        cover: (r.images || []).find((u) => !isProductVideoUrl(u)) || null,
        synced: r.source === 'external_mirror',
      }));
    } else {
      const byId = new Map<string, (typeof candidates)[number]>();
      for (const kind of kinds) {
        const missing = await this.media.listProductsMissingMedia(organizationId, {
          kind,
          categoryId: req.categoryId,
          categoryIds: req.categoryIds,
          limit,
          maxLimit: 1000,
        });
        missingByKind.set(kind, new Set(missing.items.map((p) => p.id)));
        for (const p of missing.items) {
          if (!byId.has(p.id)) {
            byId.set(p.id, { id: p.id, name: p.name, cover: p.referencePhotoUrl, synced: !p.editable });
          }
        }
      }
      candidates = [...byId.values()];
    }

    if (explicit && onlyMissing) {
      const counts = (await this.db.db
        .select({ productId: productMedia.productId, kind: productMedia.kind })
        .from(productMedia)
        .where(
          and(
            eq(productMedia.organizationId, organizationId),
            inArray(productMedia.productId, candidates.map((c) => c.id)),
            inArray(productMedia.kind, kinds),
          ),
        )) as Array<{ productId: string; kind: string }>;
      for (const kind of kinds) {
        const has = new Set(counts.filter((c) => c.kind === kind).map((c) => c.productId));
        missingByKind.set(kind, new Set(candidates.filter((c) => !has.has(c.id)).map((c) => c.id)));
      }
    }

    const items: Array<{ productId: string; productName: string; kind: string; scene: string | null }> = [];
    const skippedNoPhoto: string[] = [];
    const skippedSynced: string[] = [];
    for (const p of candidates) {
      if (p.synced) {
        skippedSynced.push(p.name);
        continue;
      }
      if (!p.cover) {
        skippedNoPhoto.push(p.name);
        continue;
      }
      for (const shot of shots) {
        if (onlyMissing && !missingByKind.get(shot.kind)?.has(p.id)) continue;
        items.push({ productId: p.id, productName: p.name, kind: shot.kind, scene: shot.scene });
      }
    }
    if (items.length > MAX_ITEMS_PER_RUN) {
      throw new BadRequestException(
        `That is ${items.length} photos — at most ${MAX_ITEMS_PER_RUN} per run. Pick fewer products, types or scenes.`,
      );
    }
    return {
      items,
      photos: items.length,
      products: new Set(items.map((i) => i.productId)).size,
      estimatedCostUsd: Number((items.length * (await this.photoUsd(organizationId))).toFixed(2)),
      skippedNoPhoto,
      skippedSynced,
    };
  }

  /**
   * Price of one AI photo with the org's photo model (2.5 Flash ≈ $0.04, 3.1 Flash ≈ $0.07, Pro ≈
   * $0.14), so the count × cost shown before a run matches what the photos are charged at.
   */
  private async photoUsd(organizationId: string): Promise<number> {
    try {
      const usd = await this.media.aiPhotoEstimateUsd(organizationId);
      return usd > 0 ? usd : AI_PHOTO_COST_USD;
    } catch {
      return AI_PHOTO_COST_USD;
    }
  }

  /** Start a run (or only estimate it with dryRun). */
  async start(organizationId: string, actor: GenerationActor, req: GenerationRequest, dryRun = false) {
    const watermark = await this.resolveRunWatermark(organizationId, req.watermark);
    const planned = await this.plan(organizationId, req);
    const summary = {
      photos: planned.photos,
      products: planned.products,
      estimatedCostUsd: planned.estimatedCostUsd,
      skippedNoPhoto: planned.skippedNoPhoto,
      skippedSynced: planned.skippedSynced,
    };
    if (dryRun) {
      return {
        dryRun: true,
        ...summary,
        preview: planned.items.slice(0, 20).map((i) => ({ product: i.productName, kind: i.kind, scene: i.scene })),
      };
    }
    if (planned.photos === 0) {
      throw new BadRequestException(
        planned.skippedNoPhoto.length
          ? 'Nothing to make: the chosen products have no product photo (the AI needs one as reference)'
          : 'Nothing to make: the chosen products already have photos of these types',
      );
    }
    const [run] = await this.db.db
      .insert(productMediaGenerationRuns)
      .values({
        organizationId,
        createdByUserId: actor.userId || null,
        source: actor.source,
        status: 'queued',
        total: planned.photos,
        request: {
          plan: req.plan,
          productIds: req.productIds ?? null,
          onlyMissing: req.onlyMissing ?? null,
          categoryId: req.categoryId ?? null,
          categoryIds: req.categoryIds ?? null,
          limit: req.limit ?? null,
          instructions: req.instructions?.trim() || null,
          watermark,
        },
      })
      .returning();
    const rows = await this.db.db
      .insert(productMediaGenerationItems)
      .values(
        planned.items.map((i) => ({
          runId: run.id,
          organizationId,
          productId: i.productId,
          kind: i.kind,
          scene: i.scene,
        })),
      )
      .returning({ id: productMediaGenerationItems.id });
    await this.queue.addBulk(
      rows.map((r) => ({
        name: PRODUCT_MEDIA_GENERATE_ITEM_JOB,
        data: { organizationId, itemId: r.id },
        opts: { jobId: `gen-item-${r.id}`, attempts: 1, removeOnComplete: true, removeOnFail: { age: 86400 } },
      })),
    );
    return { runId: run.id, status: run.status, ...summary };
  }

  /** Watermark for a run (null = none); needs the company logo. */
  private async resolveRunWatermark(
    organizationId: string,
    raw: GenerationRequest['watermark'],
  ): Promise<WatermarkSettings | null> {
    if (!raw) return null;
    const settings = await this.media.getMediaSettings(organizationId);
    if (!(await this.media.getCompanyLogoUrl(organizationId))) {
      throw new BadRequestException('Upload a company logo first (AI Orchestration → Business Identity) to add it as a watermark');
    }
    return { ...resolveWatermark(typeof raw === 'object' ? raw : {}, settings.watermark), enabled: true };
  }

  /** Background job: make one item's photo and update the run's counters. */
  async processItem(itemId: string): Promise<void> {
    const [item] = await this.db.db
      .select()
      .from(productMediaGenerationItems)
      .where(eq(productMediaGenerationItems.id, itemId))
      .limit(1);
    if (!item || item.status !== 'queued') return;
    const [run] = await this.db.db
      .select({ status: productMediaGenerationRuns.status, request: productMediaGenerationRuns.request })
      .from(productMediaGenerationRuns)
      .where(eq(productMediaGenerationRuns.id, item.runId))
      .limit(1);
    if (!run || run.status === 'cancelled') {
      await this.finishItem(item.id, item.runId, 'skipped', { error: 'Run was cancelled' });
      return;
    }
    const settings = await this.media.getMediaSettings(item.organizationId);
    if (!settings.aiGenerationEnabled) {
      await this.finishItem(item.id, item.runId, 'skipped', { error: 'AI photos were turned off' });
      return;
    }
    await this.db.db
      .update(productMediaGenerationItems)
      .set({ status: 'running', updatedAt: new Date() })
      .where(eq(productMediaGenerationItems.id, item.id));
    await this.db.db
      .update(productMediaGenerationRuns)
      .set({ status: 'running', updatedAt: new Date() })
      .where(and(eq(productMediaGenerationRuns.id, item.runId), eq(productMediaGenerationRuns.status, 'queued')));
    try {
      const media = await this.media.generateOneImage(item.organizationId, item.productId, {
        kind: item.kind,
        scene: item.scene,
        instructions: (run.request as any)?.instructions ?? null,
        watermark: (run.request as any)?.watermark ? resolveWatermark((run.request as any).watermark) : null,
      });
      await this.finishItem(item.id, item.runId, 'done', { mediaId: media.id });
    } catch (err: any) {
      const message = String(err?.message || err).slice(0, 500);
      this.logger.warn(`AI photo item ${item.id} failed: ${message}`);
      await this.finishItem(item.id, item.runId, 'failed', { error: message });
    }
  }

  private async finishItem(
    itemId: string,
    runId: string,
    status: 'done' | 'failed' | 'skipped',
    extra: { mediaId?: string; error?: string },
  ) {
    await this.db.db
      .update(productMediaGenerationItems)
      .set({ status, mediaId: extra.mediaId ?? null, error: extra.error ?? null, updatedAt: new Date() })
      .where(eq(productMediaGenerationItems.id, itemId));
    const column = status === 'done' ? 'done' : status === 'failed' ? 'failed' : 'skipped';
    // Counter + "all finished?" in one statement so parallel items never lose an update.
    await this.db.db.execute(sql`
      UPDATE product_media_generation_runs
      SET ${sql.raw(column)} = ${sql.raw(column)} + 1,
          updated_at = now(),
          status = CASE
            WHEN done + failed + skipped + 1 >= total AND status <> 'cancelled' THEN 'done'
            ELSE status END,
          finished_at = CASE WHEN done + failed + skipped + 1 >= total THEN now() ELSE finished_at END
      WHERE id = ${runId}`);
  }

  /** Recent runs with progress (newest first). */
  async listRuns(organizationId: string, limit = 20, productId?: string) {
    const runs = await this.db.db
      .select()
      .from(productMediaGenerationRuns)
      .where(
        and(
          eq(productMediaGenerationRuns.organizationId, organizationId),
          productId
            ? sql`EXISTS (SELECT 1 FROM product_media_generation_items i
                WHERE i.run_id = ${productMediaGenerationRuns.id} AND i.product_id = ${productId})`
            : undefined,
        ),
      )
      .orderBy(desc(productMediaGenerationRuns.createdAt))
      .limit(Math.min(50, Math.max(1, limit)));
    return runs.map((r) => this.runView(r));
  }

  /** One run with every item: product, photo type, scene, status, the made photo or the error. */
  async getRun(organizationId: string, runId: string) {
    const [run] = await this.db.db
      .select()
      .from(productMediaGenerationRuns)
      .where(and(eq(productMediaGenerationRuns.organizationId, organizationId), eq(productMediaGenerationRuns.id, runId)))
      .limit(1);
    if (!run) throw new NotFoundException('Generation run not found');
    const items = (await this.db.db.execute(sql`
      SELECT i.id, i.product_id, p.name AS product_name, i.kind, i.scene, i.status, i.error,
             i.media_id, m.url AS media_url, i.updated_at
      FROM product_media_generation_items i
      JOIN products p ON p.id = i.product_id
      LEFT JOIN product_media m ON m.id = i.media_id
      WHERE i.run_id = ${run.id}
      ORDER BY p.name, i.kind, i.scene NULLS FIRST, i.created_at`)) as unknown as Array<Record<string, any>>;
    return {
      ...this.runView(run),
      items: items.map((i) => ({
        id: i.id,
        productId: i.product_id,
        productName: i.product_name,
        kind: i.kind,
        scene: i.scene,
        status: i.status,
        error: i.error,
        mediaId: i.media_id,
        // The photo may have been deleted after it was made.
        url: i.media_url ? productMediaToUrl(i.media_url) : null,
        updatedAt: i.updated_at,
      })),
    };
  }

  /** Stop a run: photos not started yet are skipped; ones being made finish. */
  async cancel(organizationId: string, runId: string) {
    const run = await this.getRun(organizationId, runId);
    if (run.status === 'done' || run.status === 'cancelled') return this.runViewById(organizationId, runId);
    const skipped = await this.db.db
      .update(productMediaGenerationItems)
      .set({ status: 'skipped', error: 'Run was cancelled', updatedAt: new Date() })
      .where(and(eq(productMediaGenerationItems.runId, runId), eq(productMediaGenerationItems.status, 'queued')))
      .returning({ id: productMediaGenerationItems.id });
    await this.db.db.execute(sql`
      UPDATE product_media_generation_runs
      SET skipped = skipped + ${skipped.length}, status = 'cancelled', updated_at = now(),
          finished_at = CASE WHEN done + failed + skipped + ${skipped.length} >= total THEN now() ELSE finished_at END
      WHERE id = ${runId}`);
    for (const s of skipped) {
      await this.queue.remove(`gen-item-${s.id}`).catch(() => undefined);
    }
    return this.runViewById(organizationId, runId);
  }

  /** New run with the failed items of a run. */
  async retryFailed(organizationId: string, actor: GenerationActor, runId: string) {
    const run = await this.getRun(organizationId, runId);
    const failed = run.items.filter((i) => i.status === 'failed');
    if (!failed.length) throw new BadRequestException('No failed photos in this run');
    const settings = await this.media.getMediaSettings(organizationId);
    if (!settings.aiGenerationEnabled) {
      throw new BadRequestException('AI photos are turned off (AI Orchestration → Product Photos)');
    }
    const [next] = await this.db.db
      .insert(productMediaGenerationRuns)
      .values({
        organizationId,
        createdByUserId: actor.userId || null,
        source: actor.source,
        total: failed.length,
        request: { ...(run.request || {}), retryOf: run.id },
      })
      .returning();
    const rows = await this.db.db
      .insert(productMediaGenerationItems)
      .values(failed.map((i) => ({ runId: next.id, organizationId, productId: i.productId, kind: i.kind, scene: i.scene })))
      .returning({ id: productMediaGenerationItems.id });
    await this.queue.addBulk(
      rows.map((r) => ({
        name: PRODUCT_MEDIA_GENERATE_ITEM_JOB,
        data: { organizationId, itemId: r.id },
        opts: { jobId: `gen-item-${r.id}`, attempts: 1, removeOnComplete: true, removeOnFail: { age: 86400 } },
      })),
    );
    return this.runView(next);
  }

  private async runViewById(organizationId: string, runId: string) {
    const [run] = await this.db.db
      .select()
      .from(productMediaGenerationRuns)
      .where(and(eq(productMediaGenerationRuns.organizationId, organizationId), eq(productMediaGenerationRuns.id, runId)))
      .limit(1);
    return this.runView(run);
  }

  private runView(r: typeof productMediaGenerationRuns.$inferSelect) {
    const finished = r.done + r.failed + r.skipped;
    return {
      id: r.id,
      status: r.status,
      source: r.source,
      createdByUserId: r.createdByUserId,
      total: r.total,
      done: r.done,
      failed: r.failed,
      skipped: r.skipped,
      remaining: Math.max(0, r.total - finished),
      request: r.request,
      createdAt: r.createdAt,
      finishedAt: r.finishedAt,
    };
  }
}
