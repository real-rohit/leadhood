import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import {
  VENDOR_CATALOGUE_READ_JOB,
  VENDOR_MEDIA_EMBED_JOB,
  VENDOR_MEDIA_QUEUE,
  type VendorCatalogueReadJobData,
  type VendorMediaEmbedJobData,
  type VendorMediaQueueJobData,
} from './vendor-suite.types.js';
import { VendorMediaService } from './vendor-media.service.js';
import { VendorCatalogueService } from './vendor-catalogue.service.js';

/**
 * Catalogue reads run one at a time per process (a PDF read is CPU- and memory-heavy and runs in
 * the API process); photo embeds still run two at a time beside it.
 */
let catalogueChain: Promise<unknown> = Promise.resolve();
function oneCatalogueAtATime<T>(work: () => Promise<T>): Promise<T> {
  const run = catalogueChain.then(work, work);
  catalogueChain = run.catch(() => undefined);
  return run;
}

/**
 * Registered only when background workers are on (vendors.module.ts). Owner: be-media.
 * Two jobs at a time: photo embeds are network-bound; a PDF read is CPU-heavy on the 2-CPU server,
 * so catalogue reads are serialised (oneCatalogueAtATime). lockDuration is 10 min so a long read
 * (or one waiting behind another) is not marked stalled and read twice.
 */
@Processor(VENDOR_MEDIA_QUEUE, { concurrency: 2, lockDuration: 10 * 60_000 })
export class VendorMediaProcessor extends WorkerHost {
  private readonly logger = new Logger(VendorMediaProcessor.name);

  constructor(
    private readonly media: VendorMediaService,
    private readonly catalogues: VendorCatalogueService,
  ) {
    super();
  }

  async process(job: Job<VendorMediaQueueJobData>): Promise<void> {
    if (job.name === VENDOR_CATALOGUE_READ_JOB) {
      const d = job.data as VendorCatalogueReadJobData;
      await oneCatalogueAtATime(() => this.catalogues.readCatalogue(d.organizationId, d.catalogueId));
      return;
    }
    if (job.name === VENDOR_MEDIA_EMBED_JOB) {
      const d = job.data as VendorMediaEmbedJobData;
      await this.media.embedMedia(d.organizationId, d.mediaId, d.force);
      return;
    }
    this.logger.warn(`Unknown vendor-media job ${job.name}`);
  }
}
