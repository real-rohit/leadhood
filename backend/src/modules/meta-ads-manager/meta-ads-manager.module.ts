import { Module, forwardRef } from '@nestjs/common';
import { DatabaseModule } from '../../core/database/database.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { MetaAdsModule } from '../meta-ads/meta-ads.module.js';
import { AiModule } from '../ai/ai.module.js';
import { MetaAdsManagerController } from './meta-ads-manager.controller.js';
import { MetaAdsManagerGraph } from './meta-ads-manager.graph.js';
import { MetaAdsManagerStore } from './meta-ads-manager.store.js';
import { MetaAdChangesService } from './meta-ad-changes.service.js';
import { MetaCampaignBuilderService } from './meta-campaign-builder.service.js';
import { MetaAdsOptimizerService } from './meta-ads-optimizer.service.js';
import { MetaGoalsService } from './meta-goals.service.js';

/**
 * Meta 360 WS4: ads manager inside Leadhood. Campaign builder (drafts → PAUSED on Meta → published
 * by an owner/admin), the optimiser (recommendations, auto-apply off by default) and the change
 * log with undo. Tokens come from MetaTokenService (global MetaConnectionCoreModule).
 */
@Module({
  imports: [DatabaseModule, NotificationsModule, MetaAdsModule, forwardRef(() => AiModule)],
  controllers: [MetaAdsManagerController],
  providers: [MetaAdsManagerGraph, MetaAdsManagerStore, MetaAdChangesService, MetaCampaignBuilderService, MetaAdsOptimizerService, MetaGoalsService],
  // M4 Meta engine reads the ad account through the same Graph door and store.
  exports: [MetaAdChangesService, MetaCampaignBuilderService, MetaAdsOptimizerService, MetaGoalsService, MetaAdsManagerGraph, MetaAdsManagerStore],
})
export class MetaAdsManagerModule {}
