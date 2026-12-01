import { Processor, WorkerHost, OnWorkerEvent } from '@nestjs/bullmq';
import { Logger, OnModuleInit } from '@nestjs/common';
import { Job } from 'bullmq';
import {
  PRODUCT_MEDIA_GENERATE_ITEM_JOB,
  PRODUCT_MEDIA_GENERATE_JOB,
  PRODUCT_MEDIA_MAINTENANCE_JOB,
  PRODUCT_MEDIA_MIRROR_JOB,
  PRODUCT_MEDIA_QUEUE,
  type ProductMediaJobData,
} from './product-embed.constants.js';
import { ProductMediaMirrorService } from './product-media-mirror.service.js';
import { ProductMediaGenerationService } from './product-media-generation.service.js';

// A few AI photos at a time; mirror jobs are per org and safe to run side by side.
@Processor(PRODUCT_MEDIA_QUEUE, { concurrency: 3 })
export class ProductMediaProcessor extends WorkerHost implements OnModuleInit {
  private readonly logger = new Logger(ProductMediaProcessor.name);

  constructor(
    private readonly mirror: ProductMediaMirrorService,
    private readonly generation: ProductMediaGenerationService,
  ) {
    super();
  }

  async onModuleInit() {
    if (process.env.DISABLE_BACKGROUND_WORKERS === 'true') return;
    try {
      await this.mirror.ensureScheduler();
    } catch (err: any) {
      this.logger.warn(
        `Failed to ensure product media scheduler: ${err?.message || err}`,
      );
    }
  }

  async process(job: Job<ProductMediaJobData>): Promise<void> {
    if (job.name === PRODUCT_MEDIA_MAINTENANCE_JOB) {
      await this.mirror.runMaintenanceTick();
      return;
    }
    if (job.name === PRODUCT_MEDIA_GENERATE_ITEM_JOB) {
      await this.generation.processItem(job.data.itemId!);
      return;
    }
    if (job.name === PRODUCT_MEDIA_GENERATE_JOB) {
      // Old one-job-per-product format (before generation runs): nothing to do.
      this.logger.warn(`Dropping old AI photo job ${job.id}`);
      return;
    }
    if (job.name === PRODUCT_MEDIA_MIRROR_JOB) {
      await this.mirror.mirrorOrganization(job.data.organizationId);
    }
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job, err: Error) {
    this.logger.error(`Product media job ${job?.id} failed: ${err.message}`);
  }
}
