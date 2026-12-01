import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../core/database/database.module.js';
import { AuthModule } from '../../shared/auth/auth.module.js';
import { EmailModule } from '../email/email.module.js';
import { BillingInvoicesController } from './billing-invoices.controller.js';
import { BillingInvoicesService } from './billing-invoices.service.js';

/** GST tax invoices for Leadhood's own payments (listens to billing.payment.captured). */
@Module({
  imports: [DatabaseModule, AuthModule, EmailModule],
  controllers: [BillingInvoicesController],
  providers: [BillingInvoicesService],
  exports: [BillingInvoicesService],
})
export class BillingInvoicesModule {}
