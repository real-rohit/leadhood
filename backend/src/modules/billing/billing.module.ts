import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../core/database/database.module.js';
import { AuthModule } from '../../shared/auth/auth.module.js';
import { PlanLimitsModule } from './plan-limits.module.js';
import {
  AdminBillingController,
  AdminRefundsController,
  BillingController,
  PlanLimitsController,
  PublicBillingPlansController,
  PublicLandingProofController,
  RazorpayWebhookController,
} from './billing.controller.js';
import { BillingRefundsService } from './billing-refunds.service.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { BillingService } from './billing.service.js';
import { LandingProofService } from './landing-proof.service.js';

@Module({
  imports: [DatabaseModule, AuthModule, PlanLimitsModule, NotificationsModule],
  controllers: [
    BillingController,
    AdminBillingController,
    AdminRefundsController,
    PlanLimitsController,
    PublicBillingPlansController,
    PublicLandingProofController,
    RazorpayWebhookController,
  ],
  providers: [BillingService, BillingRefundsService, LandingProofService],
  exports: [BillingService, BillingRefundsService, LandingProofService, PlanLimitsModule],
})
export class BillingModule {}
