import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { VENDOR_PROFILE_QUEUE, vendorWorkersDisabled, type VendorProfileJobData } from './vendor-suite.types.js';
import { VendorProfilerService } from './vendor-profiler.service.js';

/**
 * Registered only when background workers are on (vendors.module.ts). Owner: be-core.
 * attempts: 1 per job — tries are counted on the profile row (profile_attempts, max 3).
 */
@Processor(VENDOR_PROFILE_QUEUE, { concurrency: 2 })
export class VendorProfileProcessor extends WorkerHost {
  private readonly logger = new Logger(VendorProfileProcessor.name);

  constructor(private readonly profiler: VendorProfilerService) {
    super();
  }

  async process(job: Job<VendorProfileJobData>): Promise<void> {
    if (vendorWorkersDisabled()) return;
    const { organizationId, vendorId, withVerdict, force } = job.data;
    try {
      const r = await this.profiler.profileVendor(organizationId, vendorId, { withVerdict, force });
      this.logger.debug(
        `Profiled vendor ${vendorId} (org=${organizationId}, reason=${job.data.reason}): ${r.skipped ?? `${r.offerings} offering(s)`}`,
      );
    } catch (err) {
      this.logger.warn(`vendor profile job ${job.id} failed: ${String((err as Error)?.message || err)}`);
      throw err;
    }
  }
}
