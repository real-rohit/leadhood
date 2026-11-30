import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { Job, Queue } from 'bullmq';
import { SitesService } from './sites.service.js';
import { SiteDomainService } from './site-domain.service.js';
import { AiVisibilityService } from './ai-visibility.service.js';
import { AppDomainService } from '../app-domains/app-domain.service.js';

/** Flushes visit counters to Postgres and refreshes published snapshots nightly. */
@Injectable()
@Processor('sites')
export class SitesProcessor extends WorkerHost implements OnModuleInit {
  private readonly logger = new Logger(SitesProcessor.name);

  constructor(
    private readonly sites: SitesService,
    private readonly domains: SiteDomainService,
    private readonly visibility: AiVisibilityService,
    @InjectQueue('sites') private readonly queue: Queue,
    @Optional() private readonly appDomains?: AppDomainService,
  ) {
    super();
  }

  async onModuleInit() {
    try {
      await this.queue.add(
        'flush-stats',
        {},
        {
          repeat: { pattern: '*/5 * * * *' },
          jobId: 'sites-flush-stats',
          removeOnComplete: true,
          removeOnFail: true,
        },
      );
      await this.queue.add(
        'refresh-snapshots',
        {},
        {
          repeat: { pattern: '15 21 * * *' }, // 02:45 IST, low traffic
          jobId: 'sites-refresh-snapshots',
          removeOnComplete: true,
          removeOnFail: true,
        },
      );
      // G11.6: own domains (DNS, certificate, still pointing here).
      await this.queue.add(
        'check-domains',
        {},
        {
          repeat: { pattern: '*/10 * * * *' },
          jobId: 'sites-check-domains',
          removeOnComplete: true,
          removeOnFail: true,
        },
      );
      // G12.4: each business's AI answer questions, asked once a week (due ones, daily at 04:10 IST).
      await this.queue.add(
        'ai-visibility',
        {},
        {
          repeat: { pattern: '40 22 * * *' },
          jobId: 'sites-ai-visibility',
          removeOnComplete: true,
          removeOnFail: true,
        },
      );
    } catch (err) {
      this.logger.error(
        `Failed to register site jobs: ${(err as Error).message}`,
      );
    }
  }

  async process(job: Job) {
    if (job.name === 'flush-stats')
      return { rows: await this.sites.flushStats() };
    if (job.name === 'refresh-snapshots')
      return { sites: await this.sites.refreshPublishedSnapshots() };
    // White-label CRM domains are re-checked on the same 10-minute beat.
    if (job.name === 'check-domains')
      return {
        domains: await this.domains.recheckAll(),
        appDomains: (await this.appDomains?.recheckAll()) ?? 0,
      };
    if (job.name === 'ai-visibility')
      return { businesses: await this.visibility.runDue() };
    this.logger.warn(`Unknown sites job: ${job.name}`);
    return null;
  }
}
