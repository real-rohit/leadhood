import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { DatabaseModule } from '../../core/database/database.module.js';
import { RealtimeModule } from '../../infrastructure/realtime/realtime.module.js';
import { AuthModule } from '../../shared/auth/auth.module.js';
import { EmailModule } from '../email/email.module.js';
import { LeadsModule } from '../leads/leads.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { OnboardingModule } from '../onboarding/onboarding.module.js';
import { AdminSalesFunnelController, SignupOnboardingController } from './sales-funnel.controller.js';
import { SalesFunnelService } from './sales-funnel.service.js';
import { SignupDailySummaryService } from './signup-daily-summary.service.js';
import { SignupWatchService } from './signup-watch.service.js';

@Module({
  imports: [
    DatabaseModule,
    AuthModule,
    EmailModule,
    LeadsModule,
    NotificationsModule,
    OnboardingModule,
    RealtimeModule,
    BullModule.registerQueue({ name: 'outbound-messages' }),
  ],
  controllers: [AdminSalesFunnelController, SignupOnboardingController],
  providers: [SalesFunnelService, SignupWatchService, SignupDailySummaryService],
  exports: [SalesFunnelService, SignupWatchService, SignupDailySummaryService],
})
export class SalesFunnelModule {}
