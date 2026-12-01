import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../core/database/database.module.js';
import { AuthModule } from '../../shared/auth/auth.module.js';
import { CustomersModule } from '../customers/customers.module.js';
import { LeadsModule } from '../leads/leads.module.js';
import { SalesController } from './sales.controller.js';
import { SalesEffectsService } from './sales-effects.service.js';
import { SalesSettingsService } from './sales-settings.service.js';
import { SalesWritersService } from './sales-writers.service.js';
import { SalesService } from './sales.service.js';

/**
 * Sales ledger (package S1). Depends on Leads (stage moves) and Customers; nothing imports it back:
 * shared services reach it through in-process events (`lead.marked_customer`,
 * `operations.form.submission_lead_linked`, form / proforma / ledger events).
 * S2 / S3 / S4 / M0 import SalesModule and call SalesService / SalesEffectsService.
 */
@Module({
  imports: [DatabaseModule, AuthModule, LeadsModule, CustomersModule],
  controllers: [SalesController],
  providers: [
    SalesService,
    SalesSettingsService,
    SalesEffectsService,
    SalesWritersService,
  ],
  exports: [
    SalesService,
    SalesSettingsService,
    SalesEffectsService,
    SalesWritersService,
  ],
})
export class SalesModule {}
