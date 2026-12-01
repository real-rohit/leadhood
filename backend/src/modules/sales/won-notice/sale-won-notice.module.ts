import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { DatabaseModule } from '../../../core/database/database.module.js';
import { NotificationsModule } from '../../notifications/notifications.module.js';
import { SalesModule } from '../sales.module.js';
import { SaleWonNoticeService } from './sale-won-notice.service.js';

/**
 * Tells the owner when a sale marks a lead Won (or proposes it). Listens to `sales.won_notice` from
 * SalesEffectsService; nothing imports this module back.
 */
@Module({
  imports: [
    DatabaseModule,
    SalesModule,
    NotificationsModule,
    BullModule.registerQueue({ name: 'outbound-messages' }),
  ],
  providers: [SaleWonNoticeService],
  exports: [SaleWonNoticeService],
})
export class SaleWonNoticeModule {}
