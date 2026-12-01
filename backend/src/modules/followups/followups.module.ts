import { Module, forwardRef } from '@nestjs/common';
import { FollowupsController } from './followups.controller.js';
import { FollowupContactService } from './followup-contact.service.js';
import { FollowupsService } from './followups.service.js';
import { DatabaseModule } from '../../core/database/database.module.js';
import { BullModule } from '@nestjs/bullmq';
import { FollowupsWorker } from './workers/followups.worker.js';
import { InboxModule } from '../inbox/inbox.module.js';
import { AiModule } from '../ai/ai.module.js';
import { LeadRuntimeModule } from '../ai/services/lead-runtime/lead-runtime.module.js';
import { FollowupsActionRegistrar } from './followups-action.registrar.js';
import { FollowupLifecycleService } from './followup-lifecycle.service.js';
import { FollowupRateLimiterService } from './followup-rate-limiter.service.js';
import { FollowupMessageGeneratorService } from './followup-message-generator.service.js';
import { FollowupCampaignsService } from './followup-campaigns.service.js';
import { LeadsModule } from '../leads/leads.module.js';
import { ColdLeadScannerService } from './cold-lead-scanner.service.js';
import { AutoLostScannerService } from './auto-lost-scanner.service.js';
import { SilentLeadScannerService } from './silent-lead-scanner.service.js';
import { FollowupRulesEngineService } from './followup-rules-engine.service.js';
import { FollowupBucketService } from './followup-bucket.service.js';
import { FollowupsMonitorService } from './followups-monitor.service.js';
import { InboundStuckScannerService } from './inbound-stuck-scanner.service.js';
import { OpenLeadBackfillService } from './open-lead-backfill.service.js';
import { FollowupRuleGuardService } from './followup-rule-guard.service.js';
import { NurtureModule } from '../nurture/nurture.module.js';
import { ProductsModule } from '../products/products.module.js';
import { MarketingMaterialsModule } from '../marketing-materials/marketing-materials.module.js';
import { TasksModule } from '../tasks/tasks.module.js';
import { EvolutionModule } from '../evolution/evolution.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { MissedTaskFallbackService } from './missed-task-fallback.service.js';
import { NotOnWhatsappTaggerService } from './not-on-whatsapp-tagger.service.js';
import { FollowupsV3SettingsService } from './context-v3/followups-v3-settings.service.js';
import { LeadKnowledgeService } from './context-v3/lead-knowledge.service.js';
import { FollowupContextDrafterService } from './context-v3/followup-context-drafter.service.js';
import { LostReasonService } from './context-v3/lost-reason.service.js';
import { WinbackService } from './context-v3/winback.service.js';
import { FollowupsV3Service } from './context-v3/followups-v3.service.js';
import { FollowupsV3ScannerService } from './context-v3/followups-v3-scanner.service.js';
import { FollowupsV3Controller } from './context-v3/followups-v3.controller.js';
import { FOLLOWUP_CONTEXT_DRAFTER } from './context-v3/contracts.js';


const baseProviders: any[] = [
  FollowupsService,
  FollowupContactService,
  FollowupsMonitorService,
  FollowupsActionRegistrar,
  FollowupLifecycleService,
  FollowupRateLimiterService,
  FollowupMessageGeneratorService,
  FollowupCampaignsService,
  ColdLeadScannerService,
  AutoLostScannerService,
  SilentLeadScannerService,
  FollowupRulesEngineService,
  FollowupBucketService,
  InboundStuckScannerService,
  OpenLeadBackfillService,
  FollowupRuleGuardService,
  MissedTaskFallbackService,
  NotOnWhatsappTaggerService,
  // Chat brain v3 P14 (context-v3/): off unless organizations.settings.followupsV3.enabled.
  FollowupsV3SettingsService,
  LeadKnowledgeService,
  FollowupContextDrafterService,
  { provide: FOLLOWUP_CONTEXT_DRAFTER, useExisting: FollowupContextDrafterService },
  LostReasonService,
  WinbackService,
  FollowupsV3Service,
  FollowupsV3ScannerService,
];

if (process.env.DISABLE_BACKGROUND_WORKERS !== 'true') {
  baseProviders.push(FollowupsWorker);
}

@Module({
  imports: [
    DatabaseModule,
    BullModule.registerQueue(
      { name: 'followups' },
      { name: 'memory-extraction' },
    ),
    forwardRef(() => InboxModule),
    forwardRef(() => AiModule),
    forwardRef(() => LeadRuntimeModule),
    forwardRef(() => LeadsModule),
    forwardRef(() => NurtureModule),
    forwardRef(() => TasksModule),
    forwardRef(() => ProductsModule),
    forwardRef(() => MarketingMaterialsModule),
    // Window-closed template follow-ups (DoubleTick).
    forwardRef(() => EvolutionModule),
    NotificationsModule,
  ],
  controllers: [FollowupsController, FollowupsV3Controller],
  providers: baseProviders,
  exports: [
    FollowupRuleGuardService,
    MissedTaskFallbackService,
    NotOnWhatsappTaggerService,
    FollowupsService,
    FollowupContactService,
    FollowupsMonitorService,
    FollowupLifecycleService,
    FollowupRateLimiterService,
    FollowupMessageGeneratorService,
    FollowupCampaignsService,
    ColdLeadScannerService,
    AutoLostScannerService,
    SilentLeadScannerService,
    FollowupRulesEngineService,
    FollowupBucketService,
    InboundStuckScannerService,
    OpenLeadBackfillService,
    FollowupsV3SettingsService,
    LeadKnowledgeService,
    FollowupContextDrafterService,
    FOLLOWUP_CONTEXT_DRAFTER,
    LostReasonService,
    WinbackService,
    FollowupsV3Service,
  ],
})
export class FollowupsModule {}
