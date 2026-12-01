import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../../core/database/database.module.js';
import { MarketingLinksService } from './marketing-links.service.js';
import { MarketingLinksController } from './marketing-links.controller.js';
import { MarketingOffersService } from './marketing-offers.service.js';
import { MarketingCampaignsController } from './marketing-campaigns.controller.js';
import { MarketingCampaignsService } from './marketing-campaigns.service.js';

/**
 * Tracked WhatsApp links and attribution, and offline campaigns with QR codes (G8.1). Kept apart from SocialModule so the inbound message
 * path (EvolutionModule) can record attributions without pulling in the whole social stack.
 */
@Module({
  imports: [DatabaseModule],
  controllers: [MarketingLinksController, MarketingCampaignsController],
  providers: [
    MarketingLinksService,
    MarketingOffersService,
    MarketingCampaignsService,
  ],
  exports: [MarketingLinksService, MarketingOffersService, MarketingCampaignsService],
})
export class MarketingGrowthModule {}
