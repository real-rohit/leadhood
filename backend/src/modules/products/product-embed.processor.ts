import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import {
  PRODUCT_EMBED_QUEUE,
  type ProductEmbedJobData,
} from './product-embed.constants.js';
import { ProductEmbeddingService } from './product-embedding.service.js';

// Several products at once: a catalog's photos are indexed in minutes, not an hour.
@Processor(PRODUCT_EMBED_QUEUE, { concurrency: 4 })
export class ProductEmbedProcessor extends WorkerHost {
  private readonly logger = new Logger(ProductEmbedProcessor.name);

  constructor(private readonly embeddingService: ProductEmbeddingService) {
    super();
  }

  async process(job: Job<ProductEmbedJobData>): Promise<void> {
    const { organizationId, productId, textOnly, morePhotosOnly, patchesOnly } = job.data;
    this.logger.log(
      `Embedding product ${productId} (org=${organizationId}) attempt=${job.attemptsMade + 1}`,
    );
    if (textOnly) {
      await this.embeddingService.embedProductText(organizationId, productId);
      return;
    }
    if (patchesOnly) {
      await this.embeddingService.embedPatches(organizationId, productId);
      return;
    }
    if (morePhotosOnly) {
      await this.embeddingService.embedMorePhotos(organizationId, productId);
      return;
    }
    await this.embeddingService.embedProduct(organizationId, productId);
  }
}
