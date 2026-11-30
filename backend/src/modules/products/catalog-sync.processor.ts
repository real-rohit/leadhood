import { Processor, WorkerHost, OnWorkerEvent } from '@nestjs/bullmq';
import { Logger, OnModuleInit } from '@nestjs/common';
import { Job } from 'bullmq';
import {
  CATALOG_SYNC_JOB,
  CATALOG_SYNC_QUEUE,
  CATALOG_SYNC_SCHEDULER_JOB,
  type CatalogSyncJobData,
} from './product-embed.constants.js';
import { CatalogSyncService } from './catalog-sync.service.js';

@Processor(CATALOG_SYNC_QUEUE)
export class CatalogSyncProcessor extends WorkerHost implements OnModuleInit {
  private readonly logger = new Logger(CatalogSyncProcessor.name);

  constructor(private readonly catalogSync: CatalogSyncService) {
    super();
  }

  async onModuleInit() {
    if (process.env.DISABLE_BACKGROUND_WORKERS === 'true') return;
    try {
      await this.catalogSync.ensureScheduler();
    } catch (err: any) {
      this.logger.warn(
        `Failed to ensure catalog sync scheduler: ${err?.message || err}`,
      );
    }
  }

  async process(job: Job<CatalogSyncJobData>): Promise<void> {
    if (job.name === CATALOG_SYNC_SCHEDULER_JOB) {
      await this.catalogSync.scheduleOrgSyncsTick();
      return;
    }
    if (job.name === CATALOG_SYNC_JOB) {
      const { organizationId } = job.data;
      this.logger.log(`Running catalog sync for org=${organizationId}`);
      await this.catalogSync.syncOrganization(organizationId);
    }
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job, err: Error) {
    this.logger.error(
      `Catalog sync job ${job?.id} failed: ${err.message}`,
    );
  }
}
