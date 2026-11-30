import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../core/database/database.module.js';
import { AuthModule } from '../../shared/auth/auth.module.js';
import { BillingModule } from '../billing/billing.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { SalesFunnelModule } from '../sales-funnel/sales-funnel.module.js';
import { ContactVentaiqController, TenantsController } from './tenants.controller.js';
import { TenantsService } from './tenants.service.js';

@Module({
  imports: [DatabaseModule, AuthModule, BillingModule, SalesFunnelModule, NotificationsModule],
  controllers: [ContactVentaiqController, TenantsController],
  providers: [TenantsService],
  exports: [TenantsService],
})
export class TenantsModule {}
