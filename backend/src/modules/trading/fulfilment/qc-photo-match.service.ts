import { Injectable, Logger } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import type { TradeMediaRef } from '../../../core/database/schema/index.js';
import { qcMatchPct } from './fulfilment.util.js';

/** At most this many photos per side are embedded (each one is a paid embedding call). */
const MAX_PER_SIDE = 6;

interface EmbeddingDeps {
  aiCore: { canUseMultimodalEmbedding(orgId: string): Promise<boolean>; generateMultimodalEmbedding(orgId: string, input: { image?: string }): Promise<number[]> };
  embeddings: { resolveVisionImageInput(image: { url?: string; storageKey?: string; mimeType?: string }): Promise<string | null> };
}

/**
 * QC photo vs quote photo similarity with the same multimodal embeddings the vendor photo match uses
 * (AiCoreService.generateMultimodalEmbedding + ProductEmbeddingService.resolveVisionImageInput),
 * looked up lazily so the trading module does not import the AI / products modules.
 * null = could not be checked (no AI key, no photos, provider error).
 */
@Injectable()
export class QcPhotoMatchService {
  private readonly logger = new Logger(QcPhotoMatchService.name);

  constructor(private readonly moduleRef: ModuleRef) {}

  private async deps(): Promise<EmbeddingDeps | null> {
    try {
      const { AiCoreService } = await import('../../ai/services/ai-core.service.js');
      const { ProductEmbeddingService } = await import('../../products/product-embedding.service.js');
      const aiCore = this.moduleRef.get(AiCoreService, { strict: false }) as unknown as EmbeddingDeps['aiCore'];
      const embeddings = this.moduleRef.get(ProductEmbeddingService, { strict: false }) as unknown as EmbeddingDeps['embeddings'];
      return aiCore && embeddings ? { aiCore, embeddings } : null;
    } catch (e) {
      this.logger.warn(`QC photo match unavailable: ${(e as Error).message}`);
      return null;
    }
  }

  private async vectors(orgId: string, d: EmbeddingDeps, photos: TradeMediaRef[]): Promise<number[][]> {
    const out: number[][] = [];
    for (const p of photos.filter((x) => x.url || x.storageKey).slice(0, MAX_PER_SIDE)) {
      try {
        const input = await d.embeddings.resolveVisionImageInput({ url: p.url, storageKey: p.storageKey, mimeType: p.mediaType?.includes('/') ? p.mediaType : undefined });
        if (!input) continue;
        const v = await d.aiCore.generateMultimodalEmbedding(orgId, { image: input });
        if (v?.length) out.push(v);
      } catch (e) {
        this.logger.warn(`QC photo embed failed: ${(e as Error).message}`);
      }
    }
    return out;
  }

  async match(orgId: string, qcPhotos: TradeMediaRef[], referencePhotos: TradeMediaRef[]): Promise<number | null> {
    if (!qcPhotos.length || !referencePhotos.length) return null;
    const d = await this.deps();
    if (!d || !(await d.aiCore.canUseMultimodalEmbedding(orgId).catch(() => false))) return null;
    const [qc, ref] = [await this.vectors(orgId, d, qcPhotos), await this.vectors(orgId, d, referencePhotos)];
    return qcMatchPct(qc, ref);
  }
}
