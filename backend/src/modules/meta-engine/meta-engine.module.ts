import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../core/database/database.module.js';
import { RedisModule } from '../../core/redis/redis.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { MetaAdsModule } from '../meta-ads/meta-ads.module.js';
import { MetaAdsManagerModule } from '../meta-ads-manager/meta-ads-manager.module.js';
import { MetaEngineController } from './meta-engine.controller.js';
import { MetaEngineRepository } from './meta-engine.repository.js';
import { MetaEngineScheduler } from './meta-engine.scheduler.js';
import { MetaEngineService } from './meta-engine.service.js';

/**
 * Meta engine (package M4): daily loop, owner report, proposals with approve / reject, undo, all over
 * the Ads manager's optimiser, caps and change log (MetaAdsManagerModule). Creative verdicts (M3) are
 * read through ModuleRef so this module does not import CreativeLearningModule. Off by default.
 */
@Module({
  imports: [DatabaseModule, RedisModule, NotificationsModule, MetaAdsModule, MetaAdsManagerModule],
  controllers: [MetaEngineController],
  providers: [MetaEngineRepository, MetaEngineService, MetaEngineScheduler],
  exports: [MetaEngineService],
})
export class MetaEngineModule {}
