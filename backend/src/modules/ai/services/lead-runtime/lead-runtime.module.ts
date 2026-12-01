import { Module, forwardRef } from '@nestjs/common';
import { RuntimeStateService } from './runtime-state.service.js';
import { ActionRegistryService } from './action-registry.service.js';
import { BusinessActionDispatcherService } from './business-action-dispatcher.service.js';
import { GoalExtractionService } from './goal-extraction.service.js';
import { EscalationDiagnosisService } from '../escalation-diagnosis.service.js';
import { DeterministicPreFlagsService } from '../escalation-arbiter/deterministic-pre-flags.service.js';
import { StateCorrectionService } from '../escalation-arbiter/state-correction.service.js';
import { EscalationArbiterService } from '../escalation-arbiter/escalation-arbiter.service.js';
import { AgentGuidanceService } from '../escalation-arbiter/agent-guidance.service.js';
import { AiModule } from '../../ai.module.js';
import { InboxModule } from '../../../inbox/inbox.module.js';
import { LeadsModule } from '../../../leads/leads.module.js';

@Module({
  imports: [
    forwardRef(() => AiModule),
    forwardRef(() => InboxModule),
    forwardRef(() => LeadsModule),
  ],
  providers: [
    RuntimeStateService,
    ActionRegistryService,
    BusinessActionDispatcherService,
    GoalExtractionService,
    EscalationDiagnosisService,
    DeterministicPreFlagsService,
    StateCorrectionService,
    EscalationArbiterService,
    AgentGuidanceService,
  ],
  exports: [
    RuntimeStateService,
    ActionRegistryService,
    BusinessActionDispatcherService,
    GoalExtractionService,
    EscalationDiagnosisService,
    DeterministicPreFlagsService,
    StateCorrectionService,
    EscalationArbiterService,
    AgentGuidanceService,
  ],
})
export class LeadRuntimeModule {}
