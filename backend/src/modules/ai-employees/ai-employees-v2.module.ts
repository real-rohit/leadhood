import { Global, Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { AiEmployeesV2FlagService } from './ai-employees-v2-flag.service.js';
import {
  AI_EMPLOYEE_DISPATCH_QUEUE,
  AI_EMPLOYEE_REAPER_QUEUE,
  AI_EMPLOYEE_RUNS_QUEUE,
  AI_EMPLOYEE_RUN_JOB_OPTIONS,
} from './contracts.js';
import { DEVICE_CONTROLLERS, DEVICE_PROVIDERS, DEVICE_SERVICE_PROVIDERS } from './device/device.providers.js';
import { DiaryService } from './diary/diary.service.js';
import { EmployeeBudgetService } from './engine/employee-budget.service.js';
import { EnginePortsRegistry } from './engine/engine-ports.js';
import { ReaperService } from './engine/reaper.service.js';
import {
  ReaperProcessor,
  RunEngineProcessor,
} from './engine/run-engine.processor.js';
import { StaffCapsService } from './engine/staff-caps.service.js';
import { ErasureService } from './erasure/erasure.service.js';
import { OwnerDigestService } from './diary/owner-digest.service.js';
import { PromotionService } from './promotion/promotion.service.js';
import { MemoryService } from './memory/memory.service.js';
import { ProbationService } from './probation/probation.service.js';
import { WakeupsService } from './wakeups/wakeups.service.js';
import { RunEngineService } from './engine/run-engine.service.js';
import { DomainEventsService } from './events/domain-events.service.js';
import { AiEmployeeEventsController } from './events/ai-employee-events.controller.js';
import { EventDispatchProcessor } from './events/event-dispatch.processor.js';
import { EventDispatcherService } from './events/event-dispatcher.service.js';
import { SubscriptionsService } from './events/subscriptions.service.js';
import { HoldsService } from './holds/holds.service.js';
import { JournalService } from './journal/journal.service.js';
import { JournalVerifyService } from './journal/journal-verify.service.js';
import { PolicyGateService } from './policy/policy-gate.service.js';
import { CustomerSendGuardService } from './send-guard/customer-send-guard.service.js';
import { NumberHealthService } from './send-guard/number-health.service.js';
import { SendGuardCountersService } from './send-guard/send-guard-counters.service.js';
import { SendGuardFactsService } from './send-guard/send-guard-facts.service.js';

const providers = [
  AiEmployeesV2FlagService,
  PolicyGateService,
  JournalService,
  JournalVerifyService,
  CustomerSendGuardService,
  SendGuardFactsService,
  SendGuardCountersService,
  NumberHealthService,
  DomainEventsService,
  EventDispatcherService,
  SubscriptionsService,
  RunEngineService,
  HoldsService,
  DiaryService,
  EnginePortsRegistry,
  EmployeeBudgetService,
  StaffCapsService,
  WakeupsService,
  MemoryService,
  ProbationService,
  ErasureService,
  ReaperService,
  PromotionService,
  OwnerDigestService,
];

/** The run, reaper and event-dispatch workers spend AI budget and change data: off under DISABLE_BACKGROUND_WORKERS. */
/** AI_EMPLOYEE_RUN_WORKERS=on keeps them on under DISABLE_BACKGROUND_WORKERS (local tests only). */
const workerProviders =
  process.env.NODE_ENV === 'test' ||
  (process.env.DISABLE_BACKGROUND_WORKERS === 'true' &&
    process.env.AI_EMPLOYEE_RUN_WORKERS !== 'on')
    ? []
    : [RunEngineProcessor, ReaperProcessor, EventDispatchProcessor];

/**
 * AI Employees v2 (docs/ai-agent/ai-employees-v2-plan.md), behind the `aiEmployeesV2` module switch.
 *
 * Global on purpose: the MCP executor, the assistant, inbox and the queue processors all inject
 * these services, and none of them should have to import this module (that is how import cycles
 * start). Rule for everything under ai-employees/: import only core/, shared/ and pure util files of
 * other modules. Never import AssistantModule, McpModule, assistant-agent.service or the MCP
 * executor here; a service that must call a tool gets the executor through `ModuleRef` at run time.
 */
@Global()
@Module({
  imports: [
    BullModule.registerQueue(
      // attempts: 1 — the reaper owns retries (a retried step could send a message twice).
      {
        name: AI_EMPLOYEE_RUNS_QUEUE,
        defaultJobOptions: { ...AI_EMPLOYEE_RUN_JOB_OPTIONS },
      },
      { name: AI_EMPLOYEE_DISPATCH_QUEUE },
      { name: AI_EMPLOYEE_REAPER_QUEUE },
    ),
  ],
  // R8: WS8 browser hands (device pairing, pulled commands, screenshots, side panel); routes stay
  // inert behind the browserHands module + settings.browserHands.enabled (DEVICE_GATE_READY is on since R1). The presence sweeper follows DISABLE_BACKGROUND_WORKERS.
  controllers: [AiEmployeeEventsController, ...DEVICE_CONTROLLERS],
  providers: [...providers, ...DEVICE_PROVIDERS, ...workerProviders],
  exports: [...providers, ...DEVICE_SERVICE_PROVIDERS, BullModule],
})
export class AiEmployeesV2Module {}
