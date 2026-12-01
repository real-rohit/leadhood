import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../../core/database/database.module.js';
import { MetaAdsModule } from '../../meta-ads/meta-ads.module.js';
import { PublicSitePixelController, SitePixelController } from './site-pixel.controller.js';
import { SitePixelService } from './site-pixel.service.js';

/**
 * Meta pixel on hosted pages (package M5). Its own module so SitesModule does not import
 * MetaAdsModule (it only needs the Graph client); MetaTokenService comes from the global
 * MetaConnectionCoreModule.
 */
@Module({
  imports: [DatabaseModule, MetaAdsModule],
  controllers: [SitePixelController, PublicSitePixelController],
  providers: [SitePixelService],
  exports: [SitePixelService],
})
export class SitePixelModule {}
