import { orgModuleOn } from '../../shared/utils/org-modules-gate.util.js';
import { DatabaseService } from '../../core/database/database.service.js';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { MetaAdsConnectionsService } from './meta-ads-connections.service.js';
import { MetaAdsSyncService } from './meta-ads-sync.service.js';
import { MetaCapiService } from './meta-capi.service.js';
import { CAPI_SEND_JOB } from './meta-capi-realtime.service.js';

@Injectable()
@Processor('meta-ads-sync')
export class MetaAdsSyncProcessor
  extends WorkerHost
  implements OnModuleInit
{
  private readonly logger = new Logger(MetaAdsSyncProcessor.name);

  constructor(
    private readonly connectionsService: MetaAdsConnectionsService,
    private readonly syncService: MetaAdsSyncService,
    @InjectQueue('meta-ads-sync') private readonly syncQueue: Queue,
    private readonly db: DatabaseService,
    private readonly capi: MetaCapiService,
  ) {
    super();
  }

  async onModuleInit() {
    try {
      await this.syncQueue.add(
        'scan-due',
        {},
        {
          repeat: { pattern: '0 * * * *' },
          jobId: 'meta-ads-sync-scanner',
          removeOnComplete: true,
          removeOnFail: true,
        },
      );
      this.logger.log('Registered Meta Ads sync scanner (hourly)');
    } catch (err: any) {
      this.logger.error(
        `Failed to register Meta Ads sync scanner: ${err.message}`,
      );
    }
  }

  async process(job: Job) {
    if (job.name === 'sync-org') {
      const { organizationId } = job.data as { organizationId: string };
      // Meta Ads switched off for the org (Super Admin → Modules): no sync.
      if (!(await orgModuleOn(this.db.db, organizationId, 'metaAds'))) return;
      return this.syncService.syncOrganization(organizationId);
    }

    // Real-time Conversions API: a CRM change queued one batched send for the org.
    if (job.name === CAPI_SEND_JOB) {
      const { organizationId } = job.data as { organizationId: string };
      if (!(await orgModuleOn(this.db.db, organizationId, 'metaAds'))) return { skipped: 'module_off' };
      return this.capi.sendPending(organizationId, { trigger: 'realtime' });
    }

    if (job.name === 'scan-due') {
      const connections = await this.connectionsService.listDueConnections();
      let enqueued = 0;
      for (const conn of connections) {
        if (!conn.accessToken || !conn.adAccountId) continue;
        const intervalMs =
          Math.max(15, conn.syncIntervalMinutes || 60) * 60 * 1000;
        if (
          conn.lastSyncAt &&
          Date.now() - conn.lastSyncAt.getTime() < intervalMs
        ) {
          continue;
        }
        await this.syncQueue.add(
          'sync-org',
          { organizationId: conn.organizationId },
          {
            // Unique jobId so a prior completed sync does not block the next hourly run.
            jobId: `meta-ads-sync-${conn.organizationId}-${Date.now()}`,
            removeOnComplete: 50,
            removeOnFail: 100,
          },
        );
        enqueued += 1;
      }
      return { enqueued };
    }

    this.logger.warn(`Unknown meta-ads-sync job: ${job.name}`);
    return null;
  }
}
