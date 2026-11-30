import { orgModuleOn } from '../../shared/utils/org-modules-gate.util.js';
import { DatabaseService } from '../../core/database/database.service.js';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { IndiamartConnectionsService } from './indiamart-connections.service.js';
import { IndiamartIngestService } from './indiamart-ingest.service.js';
import { IndiamartWelcomeService } from './indiamart-welcome.service.js';

@Injectable()
@Processor('indiamart-pull')
export class IndiamartPullProcessor
  extends WorkerHost
  implements OnModuleInit
{
  private readonly logger = new Logger(IndiamartPullProcessor.name);

  constructor(
    private readonly connectionsService: IndiamartConnectionsService,
    private readonly ingestService: IndiamartIngestService,
    private readonly welcomeService: IndiamartWelcomeService,
    @InjectQueue('indiamart-pull') private readonly pullQueue: Queue,
    private readonly db: DatabaseService,
  ) {
    super();
  }

  async onModuleInit() {
    try {
      await this.pullQueue.add(
        'scan-due',
        {},
        {
          repeat: { pattern: '*/5 * * * *' },
          jobId: 'indiamart-pull-scanner',
          removeOnComplete: true,
          removeOnFail: true,
        },
      );
      this.logger.log('Registered IndiaMART pull scanner (every 5 min)');
    } catch (err: any) {
      this.logger.error(
        `Failed to register IndiaMART pull scanner: ${err.message}`,
      );
    }
  }

  async process(job: Job) {
    // IndiaMART switched off for the org (Super Admin → Modules): no pulls, no pushes.
    const jobOrg = (job.data as { organizationId?: string })?.organizationId;
    if (jobOrg && !(await orgModuleOn(this.db.db, jobOrg, 'indiamart'))) return;
    if (job.name === 'process-push') {
      const { organizationId, payload } = job.data as {
        organizationId: string;
        payload: Record<string, any>;
      };
      return this.ingestService.ingestRawPayload(
        organizationId,
        payload,
        'push',
      );
    }

    if (job.name === 'pull-org') {
      const { organizationId } = job.data as {
        organizationId: string;
        force?: boolean;
      };
      return this.connectionsService.pullNow(organizationId);
    }

    if (job.name === 'scan-due') {
      // Welcomes that failed on WhatsApp's side: retry / second number / call task.
      try {
        const r = await this.welcomeService.retryFailedWelcomes();
        if (r.retried || r.movedToAlt || r.tasks) {
          this.logger.log(`IndiaMART welcome retries: ${JSON.stringify(r)}`);
        }
      } catch (err: any) {
        this.logger.warn(`IndiaMART welcome retry scan failed: ${err?.message || err}`);
      }
      const connections = await this.connectionsService.listDueConnections();
      let enqueued = 0;
      for (const conn of connections) {
        if (!conn.apiKey) continue;
        const intervalMs =
          Math.max(5, conn.pullIntervalMinutes || 10) * 60 * 1000;
        if (
          conn.lastPullAt &&
          Date.now() - conn.lastPullAt.getTime() < intervalMs
        ) {
          continue;
        }
        await this.pullQueue.add(
          'pull-org',
          { organizationId: conn.organizationId, force: false },
          {
            jobId: `indiamart-pull-${conn.organizationId}`,
            removeOnComplete: true,
            removeOnFail: true,
          },
        );
        enqueued += 1;
      }
      this.logger.debug(`IndiaMART scan-due enqueued ${enqueued} pulls`);
      return { enqueued };
    }

    this.logger.warn(`Unknown IndiaMART job: ${job.name}`);
  }
}
