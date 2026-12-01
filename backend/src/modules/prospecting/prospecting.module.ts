import { Module, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { DatabaseModule } from '../../core/database/database.module.js';
import { PROSPECTING_QUEUE } from './prospecting.constants.js';
import { ProspectingController } from './prospecting.controller.js';
import { ProspectingService } from './prospecting.service.js';
import { ResearchService } from './research.service.js';
import { ScrapingdogService } from './scrapingdog.service.js';
import { HuntService } from './hunt/hunt.service.js';
import { HuntController } from './hunt/hunt.controller.js';
import { HuntWorker } from './hunt/hunt.worker.js';
import { HUNT_QUEUE } from './hunt/hunt.constants.js';
import { ProspectingWorker } from './prospecting.worker.js';
import { prospectReplyChannel } from '../email-marketing/utils/prospect-reply-channel.util.js';

import { DemoSeedService } from './hunt/demo-seed.service.js';
import { SampleWorkspaceService } from './hunt/sample-workspace.service.js';
import { ScrapingdogAppsService } from './apps/scrapingdog-apps.service.js';
import { ScrapingdogAppsController } from './apps/scrapingdog-apps.controller.js';

const providers: any[] = [ProspectingService, ResearchService, ScrapingdogService, HuntService, DemoSeedService, SampleWorkspaceService, ScrapingdogAppsService];
if (process.env.DISABLE_BACKGROUND_WORKERS !== 'true') providers.push(ProspectingWorker, HuntWorker);
// A small Leadhood host turns the other workers off but still needs hunts to run.
else if (process.env.LEADHOOD_HUNT_WORKER === 'true') providers.push(HuntWorker);

/**
 * Prospecting (docs/prospecting-pipeline-plan.md, phase 1): people lists from a B2B data provider
 * with the org's own keys, work emails found and checked. The LinkedIn queue (SocialModule) is
 * reached through ModuleRef, so this module does not import SocialModule.
 */
@Module({
  imports: [DatabaseModule, BullModule.registerQueue({ name: PROSPECTING_QUEUE }), BullModule.registerQueue({ name: HUNT_QUEUE })],
  controllers: [ProspectingController, HuntController, ScrapingdogAppsController],
  providers,
  exports: [ProspectingService, ResearchService, ScrapingdogService, HuntService],
})
export class ProspectingModule implements OnModuleInit, OnModuleDestroy {
  constructor(private readonly prospecting: ProspectingService) {}

  /** A reply to a cold email sent to a Prospecting list makes the person a lead (R4). */
  onModuleInit() {
    prospectReplyChannel.set((r) => this.prospecting.leadFromReply(r));
  }

  onModuleDestroy() {
    prospectReplyChannel.set(null);
  }
}
