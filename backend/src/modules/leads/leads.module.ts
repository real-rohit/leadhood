import { Module, forwardRef } from '@nestjs/common';
import { DatabaseModule } from '../../core/database/database.module';
import { AuthModule } from '../../shared/auth/auth.module';
import { AiModule } from '../ai/ai.module';
import { LeadRuntimeModule } from '../ai/services/lead-runtime/lead-runtime.module';
import { LeadsController } from './leads.controller';
import { EnquiriesController } from './enquiries.controller';
import { PublicLeadsController } from './public-leads.controller';
import { LeadsService } from './leads.service';
import { LeadEnquiriesService } from './lead-enquiries.service';
import { LeadStagesController } from './lead-stages.controller';
import { LeadStagesService } from './lead-stages.service';
import { StageProgressionService } from './stage-progression.service';
import { LeadFunnelService } from './lead-funnel.service.js';
import { FormLeadLinkService } from './form-lead-link.service.js';
import { LeadsActionRegistrar } from './leads-action.registrar';
import { InboxModule } from '../inbox/inbox.module';
import { LeadFilterCatalogService } from './filter/lead-filter-catalog.service';
import { LeadFilterParserService } from './filter/lead-filter-parser.service';
import { LeadFilterService } from './filter/lead-filter.service';
import { LeadFilterPresetsService } from './filter/lead-filter-presets.service';
import { LeadFieldInsightsService } from './filter/lead-field-insights.service';
import { LeadInsightCanonicalizerService } from './filter/lead-insight-canonicalizer.service';
import { SocialWhatsAppMergeService } from './services/social-whatsapp-merge.service';
import { OrganizationsModule } from '../organizations/organizations.module.js';

import { LeadImportJobsService, LEAD_IMPORT_QUEUE } from './lead-import-jobs.service.js';
import { LeadImportProcessor } from './lead-import.processor.js';

import { BullModule } from '@nestjs/bullmq';
import { FollowupsModule } from '../followups/followups.module.js';
import { CustomersModule } from '../customers/customers.module.js';
import { AgentReportsModule } from '../agent-reports/agent-reports.module.js';
import { TasksModule } from '../tasks/tasks.module.js';

import { LeadRoutingService } from './routing/lead-routing.service.js';
import { LeadRoutingController } from './routing/lead-routing.controller.js';
@Module({
  imports: [
    DatabaseModule,
    AuthModule,
    CustomersModule,
    OrganizationsModule,
    AgentReportsModule,
    forwardRef(() => AiModule),
    forwardRef(() => LeadRuntimeModule),
    forwardRef(() => InboxModule),
    forwardRef(() => FollowupsModule),
    forwardRef(() => TasksModule),
    BullModule.registerQueue({ name: 'outbound-messages' }, { name: LEAD_IMPORT_QUEUE }),
  ],
  controllers: [
    LeadsController,
    LeadRoutingController,
    EnquiriesController,
    PublicLeadsController,
    LeadStagesController,
  ],
  providers: [
    LeadsService,
    LeadRoutingService,
    LeadImportJobsService,
    ...(process.env.DISABLE_BACKGROUND_WORKERS === 'true' ? [] : [LeadImportProcessor]),
    LeadFunnelService,
    FormLeadLinkService,
    LeadEnquiriesService,
    LeadStagesService,
    StageProgressionService,
    LeadsActionRegistrar,
    LeadFilterCatalogService,
    LeadFilterParserService,
    LeadFilterService,
    LeadFilterPresetsService,
    LeadInsightCanonicalizerService,
    LeadFieldInsightsService,
    SocialWhatsAppMergeService,
  ],
  exports: [
    LeadsService,
    LeadRoutingService,
    LeadFunnelService,
    LeadEnquiriesService,
    LeadStagesService,
    StageProgressionService,
    LeadFilterService,
    LeadFilterCatalogService,
    LeadInsightCanonicalizerService,
    LeadFieldInsightsService,
    LeadFilterPresetsService,
    SocialWhatsAppMergeService,
    FormLeadLinkService,
  ],
})
export class LeadsModule {}
