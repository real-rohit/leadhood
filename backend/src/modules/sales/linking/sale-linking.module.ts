import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../../core/database/database.module.js';
import { AuthModule } from '../../../shared/auth/auth.module.js';
import { LeadsModule } from '../../leads/leads.module.js';
import { SalesModule } from '../sales.module.js';
import { SaleLinkingSettingsService } from './linking-settings.service.js';
import { LeadMergeService } from './lead-merge.service.js';
import { SaleLinkBackfillService } from './sale-link-backfill.service.js';
import { SaleLinkGroupService } from './sale-link-group.service.js';
import { SaleLinkingController } from './sale-linking.controller.js';
import { SaleLinkingService } from './sale-linking.service.js';
import { SaleMatcherService } from './sale-matcher.service.js';

/**
 * Link every sale (package S2). Imports SalesModule (S1) and Leads; nothing imports it back:
 * the group bot and MCP reach it through ModuleRef (strict: false). S4's duplicate report calls
 * LeadMergeService the same way.
 */
@Module({
  imports: [DatabaseModule, AuthModule, LeadsModule, SalesModule],
  controllers: [SaleLinkingController],
  providers: [
    SaleLinkingSettingsService,
    SaleMatcherService,
    SaleLinkingService,
    SaleLinkBackfillService,
    SaleLinkGroupService,
    LeadMergeService,
  ],
  exports: [
    SaleLinkingSettingsService,
    SaleMatcherService,
    SaleLinkingService,
    SaleLinkBackfillService,
    SaleLinkGroupService,
    LeadMergeService,
  ],
})
export class SaleLinkingModule {}
