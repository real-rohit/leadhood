import { forwardRef, Module } from '@nestjs/common';
import { DatabaseModule } from '../../core/database/database.module.js';
import { LeadsModule } from '../leads/leads.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { TaskEngineModule } from '../task-engine/task-engine.module.js';
import { AssistantBriefService } from './assistant-brief.service.js';
import { AssistantBudgetService } from './assistant-budget.service.js';
import { AssistantAssistService } from './assistant-assist.service.js';
import { AssistantCompanionService } from './assistant-companion.service.js';
import { AssistantContextService } from './assistant-context.service.js';
import { AssistantDirectivesService } from './assistant-directives.service.js';
import { AssistantImpactService } from './assistant-impact.service.js';
import { AssistantPackService } from './assistant-pack.service.js';
import { AssistantPulseService } from './assistant-pulse.service.js';
import { AssistantQueueService } from './assistant-queue.service.js';
import { AssistantWatchService } from './assistant-watch.service.js';
import { AssistantEventsListener } from './assistant-events.listener.js';
import { AssistantOpenService } from './assistant-open.service.js';
import { AssistantSuggestionsService } from './assistant-suggestions.service.js';
import { AssistantDirectiveReportService } from './assistant-directive-report.service.js';
import { AssistantDirectiveRestateService } from './assistant-directive-restate.service.js';
import { AssistantUndoService } from './assistant-undo.service.js';
import { BullModule } from '@nestjs/bullmq';
import { AssistantCallSummaryProcessor } from './assistant-call-summary.processor.js';
import {
  AssistantCallSummaryService,
  CALL_SUMMARY_QUEUE,
} from './assistant-call-summary.service.js';
import { AssistantCoachService } from './assistant-coach.service.js';
import { AssistantLeadSource } from './assistant-lead-source.js';
import { AssistantOrgHealthService } from './assistant-org-health.service.js';
import { AssistantEmployeesV2Service } from './assistant-employees-v2.service.js';
import { AssistantEmployeeRunnerService } from './assistant-employee-runner.service.js';
import { AssistantEmployeesService } from './assistant-employees.service.js';
import { AssistantEmployeesStore } from './assistant-employees.store.js';
import {
  ASSISTANT_COMPANION_PORT,
  ASSISTANT_PACK_PORT,
} from './assistant-lead-source.js';
import {
  ASSISTANT_BUDGET,
  ASSISTANT_PREP_SOURCE,
  ASSISTANT_TODAY_LINE_SOURCE,
} from './assistant-workday.ports.js';

/** The call-summary worker spends AI budget: off under DISABLE_BACKGROUND_WORKERS (local runs). */
const workerProviders =
  process.env.DISABLE_BACKGROUND_WORKERS === 'true' ||
  process.env.NODE_ENV === 'test'
    ? []
    : [AssistantCallSummaryProcessor];

/** Ports the parallel workstreams coded against (WS-D lead source, WS-E workday), bound once here. */
const portBindings = [
  { provide: ASSISTANT_PACK_PORT, useExisting: AssistantPackService },
  { provide: ASSISTANT_COMPANION_PORT, useExisting: AssistantCompanionService },
  { provide: ASSISTANT_TODAY_LINE_SOURCE, useExisting: AssistantQueueService },
  { provide: ASSISTANT_PREP_SOURCE, useExisting: AssistantCompanionService },
  { provide: ASSISTANT_BUDGET, useExisting: AssistantBudgetService },
];

/**
 * AI Agent services with no MCP dependency, so McpModule can import them for the
 * directive / watch / pulse / impact MCP tools (AssistantModule imports McpModule).
 * Redis and Realtime are global modules. The model tools (coach, objection, call summary,
 * assist) reach AiCoreService / McpExecutorService lazily through ModuleRef.
 */
@Module({
  imports: [
    DatabaseModule,
    NotificationsModule,
    TaskEngineModule,
    forwardRef(() => LeadsModule),
    BullModule.registerQueue({ name: CALL_SUMMARY_QUEUE }),
  ],
  providers: [
    AssistantBudgetService,
    AssistantBriefService,
    AssistantContextService,
    AssistantDirectivesService,
    AssistantImpactService,
    AssistantPulseService,
    AssistantWatchService,
    AssistantPackService,
    AssistantCompanionService,
    AssistantAssistService,
    AssistantQueueService,
    AssistantOpenService,
    AssistantSuggestionsService,
    AssistantEventsListener,
    AssistantDirectiveRestateService,
    AssistantDirectiveReportService,
    AssistantUndoService,
    AssistantLeadSource,
    AssistantCoachService,
    AssistantCallSummaryService,
    ...workerProviders,
    AssistantOrgHealthService,
    AssistantEmployeesStore,
    AssistantEmployeesService,
    AssistantEmployeeRunnerService,
    AssistantEmployeesV2Service,
    ...portBindings,
  ],
  exports: [
    AssistantBudgetService,
    AssistantBriefService,
    AssistantContextService,
    AssistantDirectivesService,
    AssistantImpactService,
    AssistantPulseService,
    AssistantWatchService,
    AssistantPackService,
    AssistantCompanionService,
    AssistantAssistService,
    AssistantQueueService,
    AssistantOpenService,
    AssistantSuggestionsService,
    AssistantDirectiveRestateService,
    AssistantDirectiveReportService,
    AssistantUndoService,
    AssistantLeadSource,
    AssistantCoachService,
    AssistantCallSummaryService,
    AssistantOrgHealthService,
    AssistantEmployeesService,
    AssistantEmployeeRunnerService,
    AssistantEmployeesV2Service,
    ASSISTANT_PACK_PORT,
    ASSISTANT_COMPANION_PORT,
    ASSISTANT_TODAY_LINE_SOURCE,
    ASSISTANT_PREP_SOURCE,
    ASSISTANT_BUDGET,
  ],
})
export class AssistantCoreModule {}
