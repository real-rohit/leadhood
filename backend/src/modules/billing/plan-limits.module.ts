import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../core/database/database.module.js';
import { PlanLimitsService } from './plan-limits.service.js';
import { BillingPlansService } from './billing-plans.service.js';

/**
 * Plan limits (users, WhatsApp numbers) for the modules that add them; no other dependencies.
 * BillingPlansService loads the super admin's plan setting, so every limit check reads it.
 */
@Module({
  imports: [DatabaseModule],
  providers: [PlanLimitsService, BillingPlansService],
  exports: [PlanLimitsService, BillingPlansService],
})
export class PlanLimitsModule {}
