import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../core/database/database.module.js';
import { AuthModule } from '../../shared/auth/auth.module.js';
import { SalesFunnelModule } from '../sales-funnel/sales-funnel.module.js';
import { TenantsModule } from '../tenants/tenants.module.js';
import { PublicSiteEventsController, SiteAnalyticsController } from './site-analytics.controller.js';
import { SiteAnalyticsService } from './site-analytics.service.js';

@Module({
  imports: [DatabaseModule, AuthModule, SalesFunnelModule, TenantsModule],
  controllers: [PublicSiteEventsController, SiteAnalyticsController],
  providers: [SiteAnalyticsService],
  exports: [SiteAnalyticsService],
})
export class SiteAnalyticsModule {}
