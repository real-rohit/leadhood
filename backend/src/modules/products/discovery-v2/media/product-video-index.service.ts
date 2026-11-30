import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  forwardRef,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { and, eq, isNull, like, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../../core/database/database.service.js';
import type { DiscoveryMediaJobRow } from '../../../../core/database/schema/discovery_media.js';
import {
  productEmbeddings,
  products,
} from '../../../../core/database/schema/products.js';
import { AiCoreService } from '../../../ai/services/ai-core.service.js';
import {
  embeddingPricePerM,
  EMBEDDING_FORMAT_VERSION,
  ESTIMATED_TOKENS_PER_IMAGE,
} from '../../../ai/utils/multimodal-embedding.util.js';
import { isProductVideoUrl } from '../../external-product-media.util.js';
import { ProductEmbeddingService } from '../../product-embedding.service.js';
import { sourceMediaOfProduct } from '../../product-media-mirror.util.js';
import {
  DiscoveryMediaJobsRepository,
  isUuid,
} from './discovery-media-jobs.repository.js';
import type { MediaActor } from './discovery-media.service.js';
import {
  clipForEmbedding,
  evenSamplePoints,
  framesAt,
  mediaDurationSec,
} from './media-ffmpeg.util.js';
import { embedParts, MAX_EMBED_VIDEO_SEC } from './media-gemini.util.js';
import {
  MAX_MEDIA_JOB_BUDGET_USD,
  resolveDiscoveryMediaSettings,
} from './media-settings.util.js';
import { organizations } from '../../../../core/database/schema/organizations.js';

export const VIDEO_INDEX_KIND = 'product_video_index';
export const VIDEO_INDEX_OPERATION = 'discovery_product_video_index';
/** Videos per lot the run reads (the first ones; feeds repeat the same clip in other sizes). */
export const VIDEOS_PER_LOT = 2;
const MAX_VIDEO_BYTES = 60 * 1024 * 1024;
const STALE_MS = 3 * 60 * 1000;
/** Video tokens Gemini bills per sampled frame (≈ an image); at most 32 frames per video. */
const VIDEO_TOKENS_PER_FRAME = ESTIMATED_TOKENS_PER_IMAGE;

export type VideoIndexScope = {
  productIds?: string[];
  limit?: number;
  onlyMissing?: boolean;
};

type LotVideos = { id: string; name: string; videos: string[] };

export function jobView(j: DiscoveryMediaJobRow) {
  return {
    id: j.id,
    kind: j.kind,
    status: j.status,
    dryRun: j.dryRun,
    options: j.options,
    total: j.total,
    processed: j.processed,
    failed: j.failed,
    remaining: Array.isArray(j.pending) ? j.pending.length : 0,
    estimatedUsd: j.estimatedUsd === null ? null : Number(j.estimatedUsd),
    spentUsd: Number(j.spentUsd || 0),
    budgetUsd: Number(j.budgetUsd || 0),
    summary: j.summary,
    pauseReason: j.pauseReason,
    error: j.error,
    startedVia: j.startedVia,
    createdAt: j.createdAt,
    finishedAt: j.finishedAt,
    heartbeatAt: j.heartbeatAt,
  };
}

/** Videos of a lot: video links among its media plus the feed's source videos, de-duplicated. */
export function videosOfProduct(p: {
  images?: unknown;
  metadata?: Record<string, any> | null;
}): string[] {
  const imgs = Array.isArray(p.images)
    ? (p.images as unknown[]).filter((u): u is string => typeof u === 'string')
    : [];
  const list = [
    ...imgs.filter((u) => isProductVideoUrl(u)),
    ...sourceMediaOfProduct({ metadata: p.metadata ?? null }).videos,
  ];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const u of list) {
    const k = u.trim().replace(/\/+/g, '/');
    if (!u.trim() || seen.has(k)) continue;
    seen.add(k);
    out.push(u.trim());
  }
  return out;
}

/** Estimated USD of one lot: frame embeddings, plus one direct video embedding per video when on. */
export function estimateVideoLotUsd(
  videos: number,
  frames: number,
  direct: boolean,
  avgSec = 30,
): number {
  const p = embeddingPricePerM();
  const frameUsd =
    (videos * frames * ESTIMATED_TOKENS_PER_IMAGE * p.image) / 1_000_000;
  const directFrames = Math.min(
    32,
    Math.ceil(Math.min(avgSec, MAX_EMBED_VIDEO_SEC)),
  );
  const directUsd = direct
    ? (videos * directFrames * VIDEO_TOKENS_PER_FRAME * p.video) / 1_000_000
    : 0;
  return frameUsd + directUsd;
}

/**
 * Product videos → extra indexed photos per lot (package D4). Owner / admin start it; estimate and
 * dry run first; budget per run (≤ 15 USD); resumable (`pending` on the row: a restart leaves the
 * job paused and Resume continues). Frames are stored as `vframe:<video>:<n>` vectors (image link
 * = video link + `#t=<seconds>`), the optional direct video vector as `video:<n>`; the embedding
 * model is recorded on every vector. Today's photo search reads only `image*` / `label:*` vectors,
 * so these change nothing until engine v2's media path (which reads `vframe:*`) is on.
 */
@Injectable()
export class ProductVideoIndexService {
  private readonly logger = new Logger(ProductVideoIndexService.name);
  private readonly running = new Map<string, Promise<void>>();
  private readonly stopRequested = new Set<string>();
  /** Test hook: replaces video fetching. */
  videoLoader:
    | ((url: string) => Promise<{ bytes: Buffer; mimeType: string } | null>)
    | null = null;

  constructor(
    private readonly database: DatabaseService,
    private readonly repo: DiscoveryMediaJobsRepository,
    @Inject(forwardRef(() => AiCoreService))
    private readonly aiCore: AiCoreService,
    @Inject(forwardRef(() => ProductEmbeddingService))
    private readonly embeddings: ProductEmbeddingService,
  ) {}

  private assertManage(actor: MediaActor) {
    if (!['owner', 'admin'].includes(String(actor.role).toLowerCase()))
      throw new ForbiddenException('Only an owner or admin can do this.');
  }

  private async settings(organizationId: string) {
    const [org] = await this.database.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    return resolveDiscoveryMediaSettings(
      (org?.settings as any)?.discoveryMedia,
    );
  }

  /** Active lots with at least one video (scope applied). */
  async lotsWithVideos(
    organizationId: string,
    scope: VideoIndexScope = {},
  ): Promise<LotVideos[]> {
    const rows = await this.database.db
      .select({
        id: products.id,
        name: products.name,
        images: products.images,
        metadata: products.metadata,
      })
      .from(products)
      .where(
        and(
          eq(products.organizationId, organizationId),
          eq(products.isActive, true),
          isNull(products.deletedAt),
        ),
      );
    let lots = rows
      .map((r: any) => ({
        id: r.id as string,
        name: r.name as string,
        videos: videosOfProduct(r).slice(0, VIDEOS_PER_LOT),
      }))
      .filter((l) => l.videos.length);
    const ids = (scope.productIds ?? []).filter(isUuid);
    if (ids.length) lots = lots.filter((l) => ids.includes(l.id));
    if (scope.onlyMissing) {
      const done = await this.database.db.execute(sql`
        SELECT DISTINCT product_id FROM product_embeddings
        WHERE organization_id = ${organizationId} AND kind LIKE 'vframe:%'`);
      const set = new Set((done as any[]).map((r) => String(r.product_id)));
      lots = lots.filter((l) => !set.has(l.id));
    }
    if (scope.limit && scope.limit > 0)
      lots = lots.slice(0, Math.min(2000, scope.limit));
    return lots;
  }

  async estimate(organizationId: string, scope: VideoIndexScope = {}) {
    const s = await this.settings(organizationId);
    const lots = await this.lotsWithVideos(organizationId, scope);
    const videos = lots.reduce((n, l) => n + l.videos.length, 0);
    const usd = lots.reduce(
      (sum, l) =>
        sum +
        estimateVideoLotUsd(
          l.videos.length,
          s.productVideoFrames,
          s.productVideoDirect,
        ),
      0,
    );
    return {
      lots: lots.length,
      videos,
      framesPerVideo: s.productVideoFrames,
      directVideoVectors: s.productVideoDirect,
      frameVectors: videos * s.productVideoFrames,
      estimatedUsd: Math.round(usd * 10000) / 10000,
      defaultBudgetUsd: s.defaultBudgetUsd,
      sample: lots.slice(0, 5).map((l) => ({
        productId: l.id,
        name: l.name,
        videos: l.videos.length,
      })),
    };
  }

  list(organizationId: string, limit = 10) {
    return this.repo
      .list(organizationId, VIDEO_INDEX_KIND, limit)
      .then((rows) => rows.map(jobView));
  }

  async get(organizationId: string, id: string) {
    const j = await this.repo.get(organizationId, id);
    if (!j) throw new NotFoundException('Run not found');
    if (
      j.status === 'running' &&
      !this.running.has(id) &&
      j.heartbeatAt &&
      Date.now() - new Date(j.heartbeatAt).getTime() > STALE_MS
    ) {
      const p = await this.repo.update(organizationId, id, {
        status: 'paused',
        pauseReason: 'The server restarted. Press Resume to continue.',
      });
      return jobView(p ?? j);
    }
    return jobView(j);
  }

  async start(
    organizationId: string,
    actor: MediaActor,
    opts: VideoIndexScope & { dryRun?: boolean; budgetUsd?: number } = {},
  ) {
    this.assertManage(actor);
    const s = await this.settings(organizationId);
    if (!opts.dryRun && !s.enabled)
      throw new BadRequestException(
        'Switch on the photo, voice note and video steps first.',
      );
    if (await this.repo.active(organizationId, VIDEO_INDEX_KIND))
      throw new ConflictException(
        'A product video run is already going. Pause or cancel it first.',
      );
    const lots = await this.lotsWithVideos(organizationId, opts);
    if (!lots.length)
      throw new BadRequestException(
        'No product with a video in this selection.',
      );
    const est = lots.reduce(
      (sum, l) =>
        sum +
        estimateVideoLotUsd(
          l.videos.length,
          s.productVideoFrames,
          s.productVideoDirect,
        ),
      0,
    );
    const budget = Math.min(
      MAX_MEDIA_JOB_BUDGET_USD,
      Math.max(0.1, opts.budgetUsd ?? s.defaultBudgetUsd),
    );
    const options = {
      frames: s.productVideoFrames,
      direct: s.productVideoDirect,
      scope: {
        productIds: opts.productIds ?? [],
        limit: opts.limit ?? null,
        onlyMissing: !!opts.onlyMissing,
      },
    };
    if (opts.dryRun) {
      const job = await this.repo.create(organizationId, {
        kind: VIDEO_INDEX_KIND,
        status: 'done',
        dryRun: true,
        options,
        pending: [],
        total: lots.length,
        estimatedUsd: est.toFixed(4),
        budgetUsd: budget.toFixed(4),
        summary: {
          videos: lots.reduce((n, l) => n + l.videos.length, 0),
          plan: lots
            .slice(0, 20)
            .map((l) => ({ productId: l.id, name: l.name, videos: l.videos })),
        },
        startedById: isUuid(actor.userId) ? actor.userId : null,
        startedVia: actor.via,
        finishedAt: new Date(),
      });
      return jobView(job);
    }
    const job = await this.repo.create(organizationId, {
      kind: VIDEO_INDEX_KIND,
      status: 'running',
      dryRun: false,
      options,
      pending: lots.map((l) => l.id),
      total: lots.length,
      estimatedUsd: est.toFixed(4),
      budgetUsd: budget.toFixed(4),
      summary: {
        frameVectors: 0,
        directVectors: 0,
        videosRead: 0,
        videosFailed: 0,
      },
      startedById: isUuid(actor.userId) ? actor.userId : null,
      startedVia: actor.via,
      heartbeatAt: new Date(),
    });
    this.launch(organizationId, job.id);
    return jobView(job);
  }

  async resume(organizationId: string, actor: MediaActor, id: string) {
    this.assertManage(actor);
    const j = await this.repo.get(organizationId, id);
    if (!j) throw new NotFoundException('Run not found');
    if (j.status !== 'paused')
      throw new BadRequestException('Only a paused run can be resumed.');
    await this.repo.update(organizationId, id, {
      status: 'running',
      pauseReason: null,
      heartbeatAt: new Date(),
    });
    this.launch(organizationId, id);
    return this.get(organizationId, id);
  }

  async pause(organizationId: string, actor: MediaActor, id: string) {
    this.assertManage(actor);
    const j = await this.repo.get(organizationId, id);
    if (!j) throw new NotFoundException('Run not found');
    if (j.status !== 'running')
      throw new BadRequestException('Only a running run can be paused.');
    this.stopRequested.add(id);
    await this.repo.update(organizationId, id, {
      status: 'paused',
      pauseReason: 'Paused by a person.',
    });
    return this.get(organizationId, id);
  }

  async cancel(organizationId: string, actor: MediaActor, id: string) {
    this.assertManage(actor);
    const j = await this.repo.get(organizationId, id);
    if (!j) throw new NotFoundException('Run not found');
    if (['done', 'failed', 'cancelled'].includes(j.status))
      throw new BadRequestException('This run has already finished.');
    this.stopRequested.add(id);
    await this.repo.update(organizationId, id, {
      status: 'cancelled',
      finishedAt: new Date(),
    });
    return this.get(organizationId, id);
  }

  /** For tests: wait until a launched run stops. */
  async waitFor(id: string) {
    await this.running.get(id);
  }

  private launch(organizationId: string, id: string) {
    const p = this.runJob(organizationId, id)
      .catch(async (e: any) => {
        this.logger.error(`video index run ${id} failed: ${e?.message || e}`);
        await this.repo
          .update(organizationId, id, {
            status: 'failed',
            error: String(e?.message || e).slice(0, 500),
            finishedAt: new Date(),
          })
          .catch(() => {});
      })
      .finally(() => {
        this.running.delete(id);
        this.stopRequested.delete(id);
      });
    this.running.set(id, p);
  }

  private async runJob(organizationId: string, id: string) {
    let job = await this.repo.get(organizationId, id);
    if (!job) return;
    const frames = Number((job.options as any)?.frames) || 4;
    const direct = (job.options as any)?.direct === true;
    let pending = [...job.pending];
    let processed = job.processed;
    let failed = job.failed;
    let spent = Number(job.spentUsd || 0);
    const budget = Number(job.budgetUsd || 0);
    const summary: Record<string, number> = {
      frameVectors: 0,
      directVectors: 0,
      videosRead: 0,
      videosFailed: 0,
      ...(job.summary as any),
    };
    while (pending.length) {
      if (this.stopRequested.has(id)) return;
      if (spent >= budget) {
        await this.repo.update(organizationId, id, {
          status: 'paused',
          pauseReason:
            'The budget of this run is used up. Raise it and press Resume.',
          pending,
          processed,
          failed,
          spentUsd: spent.toFixed(4),
          summary,
        });
        return;
      }
      const productId = pending[0];
      try {
        const r = await this.indexLot(
          organizationId,
          productId,
          frames,
          direct,
        );
        spent += r.costUsd;
        summary.frameVectors += r.frameVectors;
        summary.directVectors += r.directVectors;
        summary.videosRead += r.videosRead;
        summary.videosFailed += r.videosFailed;
        processed++;
        if (!r.videosRead) failed++;
      } catch (e: any) {
        failed++;
        processed++;
        this.logger.warn(`video index ${productId}: ${e?.message || e}`);
      }
      pending = pending.slice(1);
      job = await this.repo.update(organizationId, id, {
        pending,
        processed,
        failed,
        spentUsd: spent.toFixed(4),
        summary,
        heartbeatAt: new Date(),
      });
      if (!job || job.status !== 'running') return;
    }
    await this.repo.update(organizationId, id, {
      status: 'done',
      pending: [],
      processed,
      failed,
      spentUsd: spent.toFixed(4),
      summary,
      finishedAt: new Date(),
    });
  }

  private async loadVideo(
    url: string,
  ): Promise<{ bytes: Buffer; mimeType: string } | null> {
    if (this.videoLoader) return this.videoLoader(url);
    const ref = await this.embeddings
      .resolveVisionImageInput({ url })
      .catch(() => null);
    const target = ref || url;
    const d = /^data:([^;]+);base64,(.*)$/s.exec(target);
    if (d) return { bytes: Buffer.from(d[2], 'base64'), mimeType: d[1] };
    if (!/^https?:\/\//i.test(target)) return null;
    const res = await fetch(target, { signal: AbortSignal.timeout(60000) });
    if (!res.ok) return null;
    const len = Number(res.headers.get('content-length') || 0);
    if (len > MAX_VIDEO_BYTES) return null;
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.length > MAX_VIDEO_BYTES) return null;
    return {
      bytes,
      mimeType: res.headers.get('content-type')?.split(';')[0] || 'video/mp4',
    };
  }

  /** One lot: sample frames of each video, embed them (and the video), replace the lot's old ones. */
  async indexLot(
    organizationId: string,
    productId: string,
    frames: number,
    direct: boolean,
  ) {
    const out = {
      frameVectors: 0,
      directVectors: 0,
      videosRead: 0,
      videosFailed: 0,
      costUsd: 0,
    };
    const [row] = await this.database.db
      .select({
        id: products.id,
        images: products.images,
        metadata: products.metadata,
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
    if (!row) return out;
    const videos = videosOfProduct(row).slice(0, VIDEOS_PER_LOT);
    const model = await this.embeddings.currentModel(organizationId);
    const price = embeddingPricePerM();
    const rows: Array<{ kind: string; imageUrl: string; embedding: number[] }> =
      [];
    for (const [vi, url] of videos.entries()) {
      const v = await this.loadVideo(url).catch(() => null);
      if (!v) {
        out.videosFailed++;
        continue;
      }
      const dur = await mediaDurationSec(v.bytes, v.mimeType);
      const points = evenSamplePoints(dur ?? 10, frames);
      const shots = await framesAt(v.bytes, v.mimeType, points).catch(() => []);
      if (!shots.length) {
        out.videosFailed++;
        continue;
      }
      out.videosRead++;
      for (const [fi, s] of shots.entries()) {
        const vec = await this.aiCore.generateMultimodalEmbedding(
          organizationId,
          { image: `data:image/jpeg;base64,${s.jpeg.toString('base64')}` },
        );
        out.costUsd += (ESTIMATED_TOKENS_PER_IMAGE * price.image) / 1_000_000;
        rows.push({
          kind: `vframe:${vi}:${fi}`,
          imageUrl: `${url}#t=${s.atSec}`,
          embedding: vec,
        });
      }
      if (direct) {
        try {
          const clip = await clipForEmbedding(
            v.bytes,
            v.mimeType,
            MAX_EMBED_VIDEO_SEC,
          );
          const key = await this.aiCore.geminiKeyForPaidCall(
            organizationId,
            VIDEO_INDEX_OPERATION,
          );
          if (key) {
            const e = await embedParts(key, model, {
              media: [
                { mimeType: 'video/mp4', base64: clip.toString('base64') },
              ],
            });
            out.costUsd += e.costUsd;
            await this.aiCore
              .logExternalMediaUsage(organizationId, {
                operationType: VIDEO_INDEX_OPERATION,
                provider: 'gemini',
                model,
                costUsd: e.costUsd,
                latencyMs: e.ms,
                meta: { usage: e.usage, productId },
              })
              .catch(() => undefined);
            rows.push({
              kind: `video:${vi}`,
              imageUrl: url,
              embedding: e.vector,
            });
          }
        } catch (err: any) {
          this.logger.warn(
            `direct video embedding ${productId}: ${err?.message || err}`,
          );
        }
      }
    }
    // Replace this lot's old video vectors with the new set (a shorter video leaves no stale frames).
    await this.database.db.transaction(async (tx: any) => {
      for (const pattern of ['vframe:%', 'video:%'])
        await tx
          .delete(productEmbeddings)
          .where(
            and(
              eq(productEmbeddings.organizationId, organizationId),
              eq(productEmbeddings.productId, productId),
              like(productEmbeddings.kind, pattern),
            ),
          );
      const now = new Date();
      for (const r of rows)
        await tx.insert(productEmbeddings).values({
          organizationId,
          productId,
          kind: r.kind,
          imageUrl: r.imageUrl,
          embedding: r.embedding,
          model,
          modelVersion: EMBEDDING_FORMAT_VERSION,
          createdAt: now,
          updatedAt: now,
        });
    });
    out.frameVectors = rows.filter((r) => r.kind.startsWith('vframe:')).length;
    out.directVectors = rows.filter((r) => r.kind.startsWith('video:')).length;
    return out;
  }
}
