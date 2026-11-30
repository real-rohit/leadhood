import { Module, forwardRef } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { DatabaseModule } from '../../../core/database/database.module.js';
import { RedisModule } from '../../../core/redis/redis.module.js';
import { AiModule } from '../../ai/ai.module.js';
import { MetaAdsModule } from '../meta-ads.module.js';
import { MetaAdsManagerModule } from '../../meta-ads-manager/meta-ads-manager.module.js';
import { CreativeGraphReader } from './creative-graph.reader.js';
import { CreativeLearningController } from './creative-learning.controller.js';
import { CreativeLearningRepository } from './creative-learning.repository.js';
import { CreativeLearningScheduler } from './creative-learning.scheduler.js';
import { CreativeLearningService } from './creative-learning.service.js';
import { CreativeSyncService } from './creative-sync.service.js';

/**
 * Creative learning (package M3): creative records with tag standings, outcomes per creative and
 * attribute, weekly report, proposals that become campaign drafts only when a person accepts.
 * Uses the ROI dashboard (MetaAdsModule) and the campaign builder's draft API (MetaAdsManagerModule)
 * without changing them. The weekly job stays off unless the org switches it on.
 */
@Module({
  imports: [
    DatabaseModule,
    RedisModule,
    HttpModule,
    MetaAdsModule,
    MetaAdsManagerModule,
    forwardRef(() => AiModule),
  ],
  controllers: [CreativeLearningController],
  providers: [
    CreativeLearningRepository,
    CreativeGraphReader,
    CreativeSyncService,
    CreativeLearningService,
    CreativeLearningScheduler,
  ],
  exports: [CreativeLearningService, CreativeSyncService],
})
export class CreativeLearningModule {}
