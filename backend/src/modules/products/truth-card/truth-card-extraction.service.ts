import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  forwardRef,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import sharp from 'sharp';
import type { ProductTruthJobRow } from '../../../core/database/schema/product_truth.js';
import { AiCoreService } from '../../ai/services/ai-core.service.js';
import { photoReadModel } from '../../ai/utils/ai-model-settings.util.js';
import { isProductVideoUrl } from '../external-product-media.util.js';
import { ProductEmbeddingService } from '../product-embedding.service.js';
import { MAX_JOB_BUDGET_USD } from './truth-card-settings.util.js';
import {
  applyIncoming,
  defsForCategory,
  displayValue,
  isUsable,
} from './truth-card-values.util.js';
import {
  buildVisionPrompt,
  buildVisionSchema,
  estimateLotCostUsd,
  parseVisionReading,
  visionDefs,
} from './truth-card-vision.util.js';
import { isUuid, TruthCardRepository, type ProductLite } from './truth-card.repository.js';
import { toFact, TruthCardService } from './truth-card.service.js';
import type { AttrDef, StoredFact, TruthActor, TruthCardSettings } from './truth-card.types.js';

export const TRUTH_CARD_OPERATION = 'product_truth_card';
const STALE_MS = 3 * 60 * 1000;
const MAX_LOTS_PER_JOB = 2000;

export type ExtractionScope = {
  productIds?: string[];
  categoryId?: string;
  /** Only lots whose photos were never read. */
  onlyMissing?: boolean;
  /** Feed mapping only (free, no photos read). */
  feedOnly?: boolean;
  limit?: number;
};

/** A job row as the web / MCP see it (numbers, not numeric strings). */
export function jobView(j: ProductTruthJobRow) {
  return {
    id: j.id,
    status: j.status,
    dryRun: j.dryRun,
    scope: j.scope,
    model: j.model,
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

/**
 * Fills truth cards: feed mapping (free) and the photo reader (all photos of the lot in one call,
 * the org's photo-reading model or the truth-card model setting). One job per org at a time, run
 * in this process with a heartbeat; `pending` on the row is the resume point, so a restart leaves
 * the job "paused" and Resume continues where it stopped. Owner / admin only, truth cards must be
 * switched on, and every run has a budget (≤ 15 USD).
 */
@Injectable()
export class TruthCardExtractionService implements OnModuleInit {
  private readonly logger = new Logger(TruthCardExtractionService.name);
  private readonly running = new Map<string, Promise<void>>();
  private readonly stopRequested = new Set<string>();
  /** Test hook: replaces photo fetching (never set in production code paths). */
  photoLoader: ((url: string) => Promise<{ mimeType: string; base64: string } | null>) | null = null;

  constructor(
    private readonly repo: TruthCardRepository,
    private readonly cards: TruthCardService,
    @Inject(forwardRef(() => AiCoreService))
    private readonly aiCore: AiCoreService,
    @Inject(forwardRef(() => ProductEmbeddingService))
    private readonly embeddings: ProductEmbeddingService,
  ) {}

  onModuleInit() {
    // Nothing to resume here: a job left "running" by a dead process is marked paused the next
    // time its org opens the page or starts a job (markStale).
  }

  private assertManage(actor: TruthActor) {
    if (!this.cards.canConfirm(actor))
      throw new ForbiddenException('Only an owner or admin can start or stop a truth-card run.');
  }

  async modelFor(organizationId: string, settings: TruthCardSettings): Promise<string> {
    if (settings.extractionModel) return settings.extractionModel;
    return photoReadModel(await this.aiCore.getSettings(organizationId));
  }

  private photosOf(p: ProductLite, max: number): string[] {
    return p.images.filter((u) => typeof u === 'string' && u.trim() && !isProductVideoUrl(u)).slice(0, max);
  }

  private async pickLots(organizationId: string, scope: ExtractionScope) {
    const ids = scope.productIds?.filter(isUuid);
    const products = await this.repo.loadProducts(organizationId, {
      ids: ids?.length ? ids : undefined,
      categoryId: isUuid(scope.categoryId) ? scope.categoryId : undefined,
    });
    let list = products;
    if (scope.onlyMissing) {
      const cards = await this.repo.getCards(organizationId, products.map((p) => p.id));
      const read = new Set(cards.filter((c) => c.visionReadAt).map((c) => c.productId));
      list = products.filter((p) => !read.has(p.id));
    }
    const limit = Math.min(MAX_LOTS_PER_JOB, Math.max(1, scope.limit ?? MAX_LOTS_PER_JOB));
    return list.slice(0, limit);
  }

  /** What a run would do and cost. Reads nothing with AI. */
  async estimate(organizationId: string, scope: ExtractionScope = {}) {
    const settings = await this.cards.getSettings(organizationId);
    const model = await this.modelFor(organizationId, settings);
    const defs = await this.cards.listDefs(organizationId);
    const lots = await this.pickLots(organizationId, scope);
    const readers = visionDefs(defs).length;
    let photos = 0;
    let usd = 0;
    let noPhotos = 0;
    for (const p of lots) {
      const n = scope.feedOnly || !readers ? 0 : this.photosOf(p, settings.maxPhotosPerLot).length;
      if (!n) noPhotos++;
      photos += n;
      usd += estimateLotCostUsd(model, n);
    }
    return {
      lots: lots.length,
      photos,
      lotsWithoutPhotos: noPhotos,
      model,
      maxPhotosPerLot: settings.maxPhotosPerLot,
      attributesRead: readers,
      attributesTotal: defs.length,
      estimatedUsd: Math.round(usd * 10000) / 10000,
      perLotUsd: lots.length ? Math.round((usd / Math.max(1, lots.length - noPhotos)) * 100000) / 100000 : 0,
      maxBudgetUsd: MAX_JOB_BUDGET_USD,
      enabled: settings.enabled,
      hasAttributes: defs.length > 0,
    };
  }

  /** Jobs whose process died: running with an old heartbeat → paused (Resume continues). */
  private async markStale(organizationId: string) {
    for (const j of await this.repo.listJobs(organizationId, 10)) {
      if (j.status !== 'running' || this.running.has(j.id)) continue;
      const beat = j.heartbeatAt ? new Date(j.heartbeatAt).getTime() : 0;
      if (Date.now() - beat > STALE_MS)
        await this.repo.updateJob(organizationId, j.id, { status: 'paused', pauseReason: 'restart' });
    }
  }

  async list(organizationId: string, limit = 10) {
    await this.markStale(organizationId);
    return (await this.repo.listJobs(organizationId, limit)).map(jobView);
  }

  async get(organizationId: string, id: string) {
    const j = await this.repo.getJob(organizationId, id);
    if (!j) throw new NotFoundException('Run not found');
    return jobView(j);
  }

  /**
   * Start a run. `dryRun`: only the plan (lots, photos, cost) and what the feed mapping would set
   * on the first lots; nothing is written and no AI is called.
   */
  async start(
    organizationId: string,
    actor: TruthActor,
    input: ExtractionScope & { dryRun?: boolean; budgetUsd?: number },
  ) {
    this.assertManage(actor);
    const settings = await this.cards.getSettings(organizationId);
    if (!settings.enabled && !input.dryRun)
      throw new BadRequestException('Switch truth cards on first (Truth cards → Settings).');
    const defs = await this.cards.listDefs(organizationId);
    if (!defs.length) throw new BadRequestException('Add the attributes first (for example from a preset).');
    await this.markStale(organizationId);
    const active = (await this.repo.listJobs(organizationId, 10)).find((j) => j.status === 'running' || j.status === 'queued');
    if (active && !input.dryRun) throw new ConflictException('A truth-card run is already going for this business.');
    const est = await this.estimate(organizationId, input);
    const budget = Math.max(0.01, Math.min(MAX_JOB_BUDGET_USD, typeof input.budgetUsd === 'number' && Number.isFinite(input.budgetUsd) ? input.budgetUsd : settings.defaultBudgetUsd));
    const lots = await this.pickLots(organizationId, input);
    const scope: ExtractionScope = {
      productIds: input.productIds?.filter(isUuid).slice(0, MAX_LOTS_PER_JOB),
      categoryId: isUuid(input.categoryId) ? input.categoryId : undefined,
      onlyMissing: input.onlyMissing === true,
      feedOnly: input.feedOnly === true,
      limit: input.limit,
    };

    if (input.dryRun) {
      const sample = [];
      for (const p of lots.slice(0, 5)) {
        const { facts } = await this.cards.fillFromFeedLoaded(organizationId, p, defs, new Map(), settings, { save: false });
        const pd = defsForCategory(defs, p.categoryId);
        sample.push({
          productId: p.id,
          name: p.name,
          photos: this.photosOf(p, settings.maxPhotosPerLot).length,
          fromFeed: pd
            .filter((d) => facts.get(d.key) && isUsable(facts.get(d.key), settings.reviewBelow))
            .map((d) => ({ key: d.key, label: d.label, value: displayValue(d, facts.get(d.key)!.value) })),
        });
      }
      const job = await this.repo.createJob(organizationId, {
        status: 'done',
        dryRun: true,
        scope,
        model: est.model,
        total: lots.length,
        processed: 0,
        pending: [],
        estimatedUsd: String(est.estimatedUsd),
        budgetUsd: String(budget),
        summary: { plan: est, sample, overBudget: est.estimatedUsd > budget },
        startedById: actor.userId,
        startedVia: actor.via === 'mcp' ? 'mcp' : 'web',
        finishedAt: new Date(),
      });
      return jobView(job);
    }

    const job = await this.repo.createJob(organizationId, {
      status: 'running',
      dryRun: false,
      scope,
      model: est.model,
      total: lots.length,
      pending: lots.map((p) => p.id),
      estimatedUsd: String(est.estimatedUsd),
      budgetUsd: String(budget),
      summary: { valuesSet: 0, sentToReview: 0, dropped: 0, feedValues: 0, lotsRead: 0, lotsNoPhotos: 0 },
      startedById: actor.userId,
      startedVia: actor.via === 'mcp' ? 'mcp' : 'web',
      heartbeatAt: new Date(),
    });
    this.launch(organizationId, job.id);
    return jobView(job);
  }

  async resume(organizationId: string, actor: TruthActor, id: string) {
    this.assertManage(actor);
    await this.markStale(organizationId);
    const j = await this.repo.getJob(organizationId, id);
    if (!j) throw new NotFoundException('Run not found');
    if (j.dryRun) throw new BadRequestException('A dry run cannot be resumed; start a real run.');
    if (j.status !== 'paused') throw new BadRequestException('Only a paused run can be resumed.');
    const settings = await this.cards.getSettings(organizationId);
    if (!settings.enabled) throw new BadRequestException('Switch truth cards on first (Truth cards → Settings).');
    await this.repo.updateJob(organizationId, id, { status: 'running', pauseReason: null, heartbeatAt: new Date() });
    this.launch(organizationId, id);
    return this.get(organizationId, id);
  }

  async pause(organizationId: string, actor: TruthActor, id: string) {
    this.assertManage(actor);
    const j = await this.repo.getJob(organizationId, id);
    if (!j) throw new NotFoundException('Run not found');
    if (j.status !== 'running') return jobView(j);
    this.stopRequested.add(id);
    if (!this.running.has(id)) await this.repo.updateJob(organizationId, id, { status: 'paused', pauseReason: 'by_person' });
    return this.get(organizationId, id);
  }

  async cancel(organizationId: string, actor: TruthActor, id: string) {
    this.assertManage(actor);
    const j = await this.repo.getJob(organizationId, id);
    if (!j) throw new NotFoundException('Run not found');
    if (['done', 'cancelled', 'failed'].includes(j.status)) return jobView(j);
    this.stopRequested.add(`cancel:${id}`);
    if (!this.running.has(id))
      await this.repo.updateJob(organizationId, id, { status: 'cancelled', finishedAt: new Date() });
    return this.get(organizationId, id);
  }

  private launch(organizationId: string, id: string) {
    if (this.running.has(id)) return;
    const p = this.runJob(organizationId, id)
      .catch(async (e) => {
        this.logger.error(`truth card run ${id} failed: ${(e as Error).message}`);
        await this.repo.updateJob(organizationId, id, { status: 'failed', error: String((e as Error).message).slice(0, 500), finishedAt: new Date() }).catch(() => {});
      })
      .finally(() => {
        this.running.delete(id);
        this.stopRequested.delete(id);
        this.stopRequested.delete(`cancel:${id}`);
      });
    this.running.set(id, p);
  }

  /** For tests and the CLI: wait for a launched run to end. */
  async waitFor(id: string) {
    await this.running.get(id);
  }

  private async runJob(organizationId: string, id: string) {
    const job = await this.repo.getJob(organizationId, id);
    if (!job) return;
    const settings = await this.cards.getSettings(organizationId);
    const defsAll = await this.cards.listDefs(organizationId);
    const model = job.model || (await this.modelFor(organizationId, settings));
    const scope = (job.scope || {}) as ExtractionScope;
    const pending = [...(Array.isArray(job.pending) ? job.pending : [])];
    const summary = { valuesSet: 0, sentToReview: 0, dropped: 0, feedValues: 0, lotsRead: 0, lotsNoPhotos: 0, ...(job.summary as Record<string, number>) };
    let processed = job.processed;
    let failed = job.failed;
    let spent = Number(job.spentUsd || 0);
    const budget = Number(job.budgetUsd || 0);

    while (pending.length) {
      if (this.stopRequested.has(`cancel:${id}`)) {
        await this.repo.updateJob(organizationId, id, { status: 'cancelled', pending, processed, failed, summary, spentUsd: spent.toFixed(4), finishedAt: new Date() });
        return;
      }
      if (this.stopRequested.has(id)) {
        await this.repo.updateJob(organizationId, id, { status: 'paused', pauseReason: 'by_person', pending, processed, failed, summary, spentUsd: spent.toFixed(4) });
        return;
      }
      const productId = pending[0];
      const [product] = await this.repo.loadProducts(organizationId, { ids: [productId] });
      if (!product) {
        pending.shift();
        continue;
      }
      const photos = scope.feedOnly ? [] : this.photosOf(product, settings.maxPhotosPerLot);
      if (photos.length && spent + estimateLotCostUsd(model, photos.length) > budget) {
        await this.repo.updateJob(organizationId, id, { status: 'paused', pauseReason: 'budget', pending, processed, failed, summary, spentUsd: spent.toFixed(4) });
        return;
      }
      try {
        const r = await this.processLot(organizationId, product, defsAll, settings, model, photos);
        summary.feedValues += r.feedValues;
        summary.valuesSet += r.valuesSet;
        summary.sentToReview += r.sentToReview;
        summary.dropped += r.dropped;
        if (r.read) summary.lotsRead++;
        else summary.lotsNoPhotos++;
        spent += r.costUsd;
      } catch (e) {
        failed++;
        await this.repo.upsertCard(organizationId, productId, { lastError: String((e as Error).message).slice(0, 300) }).catch(() => {});
        this.logger.warn(`truth card ${productId}: ${(e as Error).message}`);
        if (/spend cap|credits|api key/i.test((e as Error).message)) {
          await this.repo.updateJob(organizationId, id, { status: 'paused', pauseReason: 'ai_unavailable', error: String((e as Error).message).slice(0, 300), pending, processed, failed, summary, spentUsd: spent.toFixed(4) });
          return;
        }
      }
      pending.shift();
      processed++;
      await this.repo.updateJob(organizationId, id, { pending, processed, failed, summary, spentUsd: spent.toFixed(4), heartbeatAt: new Date() });
    }
    await this.repo.updateJob(organizationId, id, { status: 'done', pending: [], processed, failed, summary, spentUsd: spent.toFixed(4), finishedAt: new Date() });
  }

  private async loadPhoto(url: string): Promise<{ mimeType: string; base64: string } | null> {
    if (this.photoLoader) return this.photoLoader(url);
    const ref = await this.embeddings.resolveVisionImageInput({ url });
    if (!ref) return null;
    let bytes: Buffer | null = null;
    const data = /^data:[^;]+;base64,(.*)$/s.exec(ref);
    if (data) bytes = Buffer.from(data[1], 'base64');
    else if (/^https?:\/\//i.test(ref)) {
      const res = await fetch(ref, { signal: AbortSignal.timeout(20000) });
      if (!res.ok) return null;
      bytes = Buffer.from(await res.arrayBuffer());
    }
    if (!bytes?.length) return null;
    // Smaller upload; the model sees the same detail at this size.
    const jpeg = await sharp(bytes).rotate().resize({ width: 1280, height: 1280, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer();
    return { mimeType: 'image/jpeg', base64: jpeg.toString('base64') };
  }

  /** Feed mapping, then (when there are photos) one photo-reader call over all of them. */
  async processLot(
    organizationId: string,
    product: ProductLite,
    defsAll: AttrDef[],
    settings: TruthCardSettings,
    model: string,
    photoUrls: string[],
  ) {
    const defs = defsForCategory(defsAll, product.categoryId);
    const values = await this.repo.getValues(organizationId, [product.id]);
    const pf = new Map<string, StoredFact>(values.map((v) => [v.attrKey, toFact(v)]));
    const feed = await this.cards.fillFromFeedLoaded(organizationId, product, defsAll, pf, settings, { save: false });
    const changed = new Map<string, StoredFact>(feed.changedFacts.map((f) => [f.attrKey, f]));
    const out = { feedValues: feed.changed, valuesSet: 0, sentToReview: 0, dropped: 0, costUsd: 0, read: false };

    let extra: Record<string, unknown> = { feedFilledAt: new Date() };
    if (photoUrls.length && visionDefs(defs).length) {
      const media: Array<{ mimeType: string; base64: string }> = [];
      const used: string[] = [];
      for (const u of photoUrls) {
        const m = await this.loadPhoto(u).catch(() => null);
        if (m) {
          media.push(m);
          used.push(u);
        }
      }
      if (media.length) {
        const kindsDef = defs.find((d) => d.key === 'photo_kinds');
        const known = defs
          .filter((d) => d.fill === 'feed' || d.fill === 'feed_vision')
          .filter((d) => d.groupKey !== 'price' && d.groupKey !== 'stock')
          .map((d) => ({ d, f: pf.get(d.key) }))
          .filter((x) => x.f && x.f.value !== null && (x.f.standing === 'feed' || x.f.standing === 'confirmed'))
          .map((x) => ({ label: x.d.label, value: displayValue(x.d, x.f!.value) }));
        const since = new Date(Date.now() - 1000);
        const { data, model: used_model } = await this.aiCore.generateJsonFromMedia<any>(
          organizationId,
          TRUTH_CARD_OPERATION,
          buildVisionPrompt({ name: product.name, categoryName: product.categoryName }, defs, media.length, known),
          media,
          buildVisionSchema(defs, media.length, kindsDef?.allowedValues ?? []),
          undefined,
          { model },
        );
        out.read = true;
        out.costUsd = await this.repo.spentSince(organizationId, since, TRUTH_CARD_OPERATION).catch(() => estimateLotCostUsd(model, media.length));
        if (!out.costUsd) out.costUsd = estimateLotCostUsd(model, media.length);
        const reading = parseVisionReading(defs, data);
        out.dropped = reading.dropped.length;
        for (const v of reading.values) {
          const before = pf.get(v.key) ?? null;
          const next = applyIncoming(before, v.key, { kind: 'ai', value: v.value, confidence: v.confidence, sourceDetail: used_model }, settings);
          if (!next) continue;
          pf.set(v.key, next);
          changed.set(v.key, next);
          if (next.standing === 'ai' && next.value !== null) out.valuesSet++;
          if (next.reviewStatus === 'pending' && before?.reviewStatus !== 'pending') out.sentToReview++;
        }
        // Photo kinds: the set of kinds seen, as an AI value (and per photo on the card).
        const kinds = reading.photoKinds
          .filter((p) => p.index >= 0 && p.index < used.length)
          .map((p) => ({ url: used[p.index], kind: p.showsProduct ? p.kind : 'other' }));
        if (kindsDef && kinds.length) {
          const set = [...new Set(kinds.map((k) => k.kind))].filter((k) => !kindsDef.allowedValues.length || kindsDef.allowedValues.includes(k));
          const next = applyIncoming(pf.get('photo_kinds') ?? null, 'photo_kinds', { kind: 'ai', value: set.length ? set : null, confidence: 0.95, sourceDetail: used_model }, settings);
          if (next) {
            pf.set('photo_kinds', next);
            changed.set('photo_kinds', next);
          }
        }
        extra = { ...extra, photoKinds: kinds, visionReadAt: new Date(), visionModel: used_model, visionCostUsd: out.costUsd.toFixed(5), photosRead: media.length, lastError: null };
      } else {
        extra = { ...extra, lastError: 'No photo of this lot could be loaded' };
      }
    }
    await this.repo.saveFacts(organizationId, product.id, [...changed.values()]);
    await this.cards.recompute(organizationId, product, pf, extra);
    return out;
  }
}
