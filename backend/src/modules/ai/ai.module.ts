import { Module, forwardRef } from '@nestjs/common';
import { AiController } from './ai.controller.js';
import { DocumentsModule } from '../documents/documents.module.js';
import { WhatsappCommerceModule } from '../commerce/whatsapp-commerce.module.js';
import { MarketingMaterialsModule } from '../marketing-materials/marketing-materials.module.js';
import { SttController } from './stt.controller.js';
import { AiCoreService } from './services/ai-core.service.js';
import { AiPlatformService } from './services/ai-platform.service.js';
import { AiCreditsService } from './services/ai-credits.service.js';
import { AiTopupsService } from './services/ai-topups.service.js';
import { AiPlatformAdminService } from './services/ai-platform-admin.service.js';
import { AiCreditsController, AdminAiPlatformController, AiOnboardingCostsController } from './ai-credits.controller.js';
import { AiOnboardingCostsService } from './services/ai-onboarding-costs.service.js';
import { AiTenantsUsageService } from './services/ai-tenants-usage.service.js';
import { AiTenantsUsageController } from './ai-tenants-usage.controller.js';
import { VendorPricesService } from './services/vendor-prices.service.js';
import { SttProvidersService } from './services/stt-providers.service.js';
import { AiOperationsService } from './services/ai-operations.service.js';
import { ContextBuilderService } from './services/context-builder.service.js';
import { SalesMemoryExtractorService } from './services/sales-memory-extractor.service.js';
import { DeterministicExtractionService } from './services/deterministic-extraction.service.js';
import { ObjectionIntelligenceEngine } from './services/objection-intelligence.engine.js';
import { MemoryExtractionWorker } from './workers/memory-extraction.worker.js';
import { RedisModule } from '../../core/redis/redis.module.js';
import { DatabaseModule } from '../../core/database/database.module.js';
import { AuthModule } from '../../shared/auth/auth.module.js';
import { BullModule } from '@nestjs/bullmq';
import { BusinessRulesModule } from '../business-rules/business-rules.module.js';
import { AiAgentService } from './services/ai-agent.service.js';
import { BRAIN_V3_PROVIDERS } from './brain-v3/brain-v3.providers.js';
import { BrainV3Module } from './brain-v3/brain-v3.module.js';
import { InboxModule } from '../inbox/inbox.module.js';
import { ProductsModule } from '../products/products.module.js';
import { AiRulesController } from './ai-rules.controller.js';
import { AiRulesService } from './services/ai-rules.service.js';
import { AiMistakesService } from './services/ai-mistakes.service.js';
import { AiBudgetWatchService } from './services/ai-budget-watch.service.js';
import { AiMistakesController } from './ai-mistakes.controller.js';
import { RuleWatchService } from './services/rule-watch.service.js';
import { AiRuleWatchesController } from './ai-rule-watches.controller.js';
import { CoachingService } from './services/coaching.service.js';
import { RuleReplayService, RULE_REPLAY_QUEUE } from './services/rule-replay.service.js';
import { RuleReplayProcessor } from './workers/rule-replay.processor.js';
import { RealtimeModule } from '../../infrastructure/realtime/realtime.module.js';
import { FollowupsModule } from '../followups/followups.module.js';
import { LeadRuntimeModule } from './services/lead-runtime/lead-runtime.module.js';
import { RuleAutoHealService } from './services/rule-auto-heal.service.js';
import { NurtureModule } from '../nurture/nurture.module.js';
import { LeadsModule } from '../leads/leads.module.js';
import { StorageModule } from '../../infrastructure/storage/storage.module.js';
import { TranscriptionBackfillService } from './services/transcription-backfill.service.js';
import { RetrieveService } from './services/orchestration-v2/retrieve.service.js';
import { ValidateService } from './services/orchestration-v2/validate.service.js';
import { TasksModule } from '../tasks/tasks.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { VendorsModule } from '../vendors/vendors.module.js';

import { TemplateOffersService } from './services/template-offers/template-offers.service.js';
import { TemplateOffersController } from './services/template-offers/template-offers.controller.js';
import { SegmentPlaybooksService } from './services/segment-playbooks/segment-playbooks.service.js';
import { SegmentPlaybooksController } from './services/segment-playbooks/segment-playbooks.controller.js';
import { LeadAiStateService } from './services/lead-ai-state/lead-ai-state.service.js';
import { LeadContextRefreshListener } from './services/lead-context-refresh.listener.js';
import { LeadAiStateController } from './services/lead-ai-state/lead-ai-state.controller.js';

const baseProviders: any[] = [
  AiCoreService,
  AiPlatformService,
  AiCreditsService,
  AiTopupsService,
  AiPlatformAdminService,
  AiOnboardingCostsService,
  AiTenantsUsageService,
  // Always registered (cost functions read its in-memory prices); the daily fetch stays off under
  // DISABLE_BACKGROUND_WORKERS=true inside the service.
  VendorPricesService,
  SttProvidersService,
  TranscriptionBackfillService,
  AiOperationsService,
  ContextBuilderService,
  SalesMemoryExtractorService,
  DeterministicExtractionService,
  ObjectionIntelligenceEngine,
  RetrieveService,
  ValidateService,
  TemplateOffersService,
  SegmentPlaybooksService,
  LeadAiStateService,
  LeadContextRefreshListener,
  AiAgentService,
  AiRulesService,
  AiMistakesService,
  AiBudgetWatchService,
  RuleReplayService,
  RuleWatchService,
  CoachingService,
  // Always registered: AiRulesController, the MCP executor and the memory worker inject it, and it is
  // exported. Its 5-minute cron + rule seeding (real AI spend) stay off under
  // DISABLE_BACKGROUND_WORKERS=true inside onModuleInit.
  RuleAutoHealService,
  // Chat brain v3 (P4): the turn service + its swappable parts (contracts.ts). Off unless the org's
  // chatBrainV3 module is on and the owner picked shadow or live.
  ...BRAIN_V3_PROVIDERS,
];

if (process.env.DISABLE_BACKGROUND_WORKERS !== 'true') {
  baseProviders.push(MemoryExtractionWorker);
  // Rule replay tests spend real AI budget — the worker runs only with background workers on.
  baseProviders.push(RuleReplayProcessor);
}

@Module({
  imports: [
    RedisModule,
    DatabaseModule,
    AuthModule,
    BullModule.registerQueue(
      { name: 'memory-extraction' },
      { name: 'followups' },
      { name: 'message-aggregation' },
      { name: 'outbound-messages' },
      { name: RULE_REPLAY_QUEUE },
    ),
    forwardRef(() => BusinessRulesModule),
    forwardRef(() => InboxModule),
    forwardRef(() => ProductsModule),
    RealtimeModule,
    forwardRef(() => FollowupsModule),
    forwardRef(() => LeadRuntimeModule),
    forwardRef(() => NurtureModule),
    forwardRef(() => LeadsModule),
    forwardRef(() => TasksModule),
    forwardRef(() => MarketingMaterialsModule),
    forwardRef(() => DocumentsModule),
    WhatsappCommerceModule,
    StorageModule,
    NotificationsModule,
    VendorsModule,
    BrainV3Module,
  ],
  controllers: [
    AiController,
    AiCreditsController,
    AdminAiPlatformController,
    AiOnboardingCostsController,
    AiTenantsUsageController,
    SttController,
    AiRulesController,
    TemplateOffersController,
    SegmentPlaybooksController,
    LeadAiStateController, AiMistakesController, AiRuleWatchesController],
  providers: baseProviders,
  exports: [
    RuleAutoHealService,
    AiCoreService,
    AiPlatformService,
    AiCreditsService,
    AiTopupsService,
    AiPlatformAdminService,
    AiOnboardingCostsService,
    AiTenantsUsageService,
    VendorPricesService,
    TranscriptionBackfillService,
    SttProvidersService,
    LeadAiStateService,
    AiOperationsService,
    ContextBuilderService,
    SalesMemoryExtractorService,
    DeterministicExtractionService,
    ObjectionIntelligenceEngine,
      RetrieveService,
    AiAgentService,
    CoachingService,
    AiRulesService,
    AiMistakesService,
    RuleReplayService,
    RuleWatchService,
    LeadRuntimeModule,
    TemplateOffersService,
    SegmentPlaybooksService,
  ],
})
export class AiModule {}
