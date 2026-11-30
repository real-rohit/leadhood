import { TaskEngineDoerRulesService } from './task-engine-doer-rules.service.js';
import { Module, forwardRef } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { BullModule } from '@nestjs/bullmq';
import { DatabaseModule } from '../../core/database/database.module.js';
import { AuthModule } from '../../shared/auth/auth.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { TaskEngineController } from './task-engine.controller.js';
import { AppLanguageController } from './app-language.controller.js';
import { TaskEngineSettingsService } from './task-engine-settings.service.js';
import { TaskEngineTemplatesService } from './task-engine-templates.service.js';
import { TaskEngineHealthService } from './task-engine-health.service.js';
import { TaskEngineGroupOverviewService } from './task-engine-group-overview.service.js';
import { TaskEngineBulkService } from './task-engine-bulk.service.js';
import { TaskEngineSetupHistoryService } from './task-engine-setup-history.service.js';
import { TaskEngineService } from './task-engine.service.js';
import { TaskEngineNotifierService } from './task-engine-notifier.service.js';
import { TaskEngineActionButtonsService } from './task-engine-action-buttons.service.js';
import { TaskEngineActionButtonsController } from './task-engine-action-buttons.controller.js';
import { TaskEngineWorkService } from './task-engine-work.service.js';
import { TaskEngineEntryPointsService } from './task-engine-entry-points.service.js';
import { TaskEnginePlanningService } from './task-engine-planning.service.js';
import { TaskEngineStepDataService } from './task-engine-step-data.service.js';
import { TaskEngineBoardService } from './task-engine-board.service.js';
import { TaskEngineFmsSearchService } from './task-engine-fms-search.service.js';
import { TaskEngineRecordsService } from './task-engine-records.service.js';
import { TaskEngineStartersService } from './task-engine-starters.service.js';
import { TaskEngineRecordsController } from './task-engine-records.controller.js';
import { TaskEngineChecklistService } from './task-engine-checklist.service.js';
import { TaskEnginePlanBoardService } from './task-engine-plan-board.service.js';
import { TaskEngineTeamsService } from './task-engine-teams.service.js';
import { TaskEngineDelegationService } from './task-engine-delegation.service.js';
import { TaskEngineDelegationFlowService } from './task-engine-delegation-flow.service.js';
import { TaskEngineOverviewService } from './task-engine-overview.service.js';
import { TaskEngineMissingInfoService } from './task-engine-missing-info.service.js';
import { TaskEngineHistoryService } from './task-engine-history.service.js';
import { TaskEngineHistoryController } from './task-engine-history.controller.js';
import { TaskEngineSlipPrintService } from './task-engine-slip-print.service.js';
import { TaskEngineStockAlertListener } from './task-engine-stock-alert.listener.js';
import { OperationsModule } from '../operations/operations.module.js';
import { TaskEngineGroupsService } from './task-engine-groups.service.js';
import { TaskEngineQuestionsService } from './task-engine-questions.service.js';
import { TaskEngineHelpSlipService } from './task-engine-help-slip.service.js';
import { TaskEngineWaReplyService } from './task-engine-wa-reply.service.js';
import { TaskEngineScoreboardService } from './task-engine-scoreboard.service.js';
import { TasksModule } from '../tasks/tasks.module.js';
import { TaskEngineLanguageService } from './task-engine-language.service.js';
import { TaskEngineI18nInterceptor } from './i18n/te-i18n.interceptor.js';
import {
  TASK_ENGINE_QUEUE,
  TaskEngineSchedulerService,
} from './task-engine-scheduler.service.js';

@Module({
  imports: [
    DatabaseModule,
    AuthModule,
    NotificationsModule,
    OperationsModule,
    forwardRef(() => TasksModule),
    BullModule.registerQueue(
      { name: 'outbound-messages' },
      { name: TASK_ENGINE_QUEUE },
    ),
  ],
  controllers: [
    TaskEngineController,
    AppLanguageController,
    TaskEngineRecordsController,
    TaskEngineActionButtonsController,
    TaskEngineHistoryController,
  ],
  providers: [
    TaskEngineHistoryService,
    TaskEngineSlipPrintService,
    TaskEngineMissingInfoService,
    TaskEngineSettingsService,
    TaskEngineGroupsService,
    TaskEngineTemplatesService,
    TaskEngineHealthService,
    TaskEngineGroupOverviewService,
    TaskEngineBulkService,
    TaskEngineSetupHistoryService,
    TaskEngineService,
    TaskEngineNotifierService,
    TaskEngineActionButtonsService,
    // The tick worker takes real queue jobs: not in one-off scripts / test servers.
    ...(process.env.DISABLE_BACKGROUND_WORKERS !== 'true' ? [TaskEngineSchedulerService] : []),
    TaskEngineWorkService,
    TaskEngineEntryPointsService,
    TaskEnginePlanningService,
    TaskEngineBoardService,
    TaskEngineStepDataService,
    TaskEngineFmsSearchService,
    TaskEngineRecordsService,
    TaskEngineStartersService,
    TaskEngineChecklistService,
    TaskEnginePlanBoardService,
    TaskEngineTeamsService,
    TaskEngineDelegationService,
    TaskEngineDelegationFlowService,
    TaskEngineOverviewService,
    TaskEngineHelpSlipService,
    TaskEngineQuestionsService,
    TaskEngineWaReplyService,
    TaskEngineDoerRulesService,
    TaskEngineScoreboardService,
    TaskEngineLanguageService,
    TaskEngineStockAlertListener,
    // Puts Task Engine errors (TeError) into the caller's language, on any route
    // (Tasks page completes too). Other errors pass through untouched.
    { provide: APP_INTERCEPTOR, useClass: TaskEngineI18nInterceptor },
  ],
  exports: [
    TaskEngineHistoryService,
    TaskEngineSlipPrintService,
    TaskEngineRecordsService,
    TaskEngineStartersService,
    TaskEngineDoerRulesService,
    TaskEnginePlanBoardService,
    TaskEngineTeamsService,
    TaskEngineMissingInfoService,
    TaskEngineGroupsService,
    TaskEngineLanguageService,
    TaskEngineScoreboardService,
    TaskEngineHelpSlipService,
    TaskEngineQuestionsService,
    TaskEngineChecklistService,
    TaskEngineDelegationService,
    TaskEngineDelegationFlowService,
    TaskEngineSettingsService,
    TaskEngineTemplatesService,
    TaskEngineHealthService,
    TaskEngineGroupOverviewService,
    TaskEngineBulkService,
    TaskEngineSetupHistoryService,
    TaskEngineService,
    TaskEngineBoardService,
    TaskEngineStepDataService,
    TaskEngineWorkService,
    TaskEngineEntryPointsService,
    TaskEngineActionButtonsService,
    TaskEnginePlanningService,
    TaskEngineFmsSearchService,
    TaskEngineOverviewService,
  ],
})
export class TaskEngineModule {}
