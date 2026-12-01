import { AgentIdentityModule } from '../agent-identity/agent-identity.module.js';
import { AgentRefusalsModule } from '../agent-refusals/agent-refusals.module.js';
import { OnboardingFlowModule } from '../onboarding-flow/onboarding-flow.module.js';
import { OrganizationsModule } from '../organizations/organizations.module.js';
import { Module, forwardRef } from '@nestjs/common';
import { DatabaseModule } from '../../core/database/database.module.js';
import { AuthModule } from '../../shared/auth/auth.module.js';
import { AiModule } from '../ai/ai.module.js';
import { McpModule } from '../mcp/mcp.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { WorkTargetsModule } from '../work-targets/work-targets.module.js';
import { AssistantAgentService } from './assistant-agent.service.js';
import { OnboardingModule } from '../onboarding/onboarding.module.js';
import { AssistantAutopilotService } from './assistant-autopilot.service.js';
import { AssistantBriefingService } from './assistant-briefing.service.js';
import { AssistantCoreModule } from './assistant-core.module.js';
import { AssistantDraftsService } from './assistant-drafts.service.js';
import { AssistantEditionService } from './assistant-edition.service.js';
import { AssistantMemoryService } from './assistant-memory.service.js';
import { AssistantAssistController } from './assistant-assist.controller.js';
import { AssistantController } from './assistant.controller.js';
import { FollowupsModule } from '../followups/followups.module.js';
import { LeadsModule } from '../leads/leads.module.js';
import { AssistantBrainController } from './assistant-brain.controller.js';
import { AssistantBriefController } from './assistant-brief.controller.js';
import { AssistantBrainService } from './assistant-brain.service.js';
import { AssistantHealthService } from './assistant-health.service.js';
import { AssistantHistoryService } from './assistant-history.service.js';
import { AssistantCallController } from './assistant-call.controller.js';
import { AssistantCoachingController } from './assistant-coaching.controller.js';
import { AssistantCoachingService } from './assistant-coaching.service.js';
import { AssistantPowerHourController } from './assistant-power-hour.controller.js';
import { AssistantPowerHourService } from './assistant-power-hour.service.js';
import { AssistantPrepService } from './assistant-prep.service.js';
import { AssistantHealthController } from './assistant-health.controller.js';
import { AssistantEmployeesController } from './assistant-employees.controller.js';

/** AI Agent (staff assistant) — the screen's API. docs/ai-agent/CONTRACT.md. */
@Module({
  imports: [
    DatabaseModule,
    AuthModule,
    AgentIdentityModule,
    // Refusal / no-answer turns for the super admin "Agent refusals" page.
    AgentRefusalsModule,
    // Super Admin onboarding flow Veda follows (onboarding-flow).
    OnboardingFlowModule,
    forwardRef(() => AiModule),
    McpModule,
    AssistantCoreModule,
    NotificationsModule,
    WorkTargetsModule,
    forwardRef(() => LeadsModule),
    forwardRef(() => FollowupsModule),
    OrganizationsModule,
    // Agent-led onboarding reads the setup checklist (OnboardingModule only needs Database + Auth).
    OnboardingModule,
  ],
  controllers: [
    AssistantController,
    AssistantAssistController,
    AssistantBrainController,
    AssistantBriefController,
    AssistantCallController,
    AssistantPowerHourController,
    AssistantCoachingController,
    AssistantHealthController,
    AssistantEmployeesController,
  ],
  // AssistantBudgetService comes from AssistantCoreModule (one instance, so its
  // ai.usage.logged listener counts each call once).
  providers: [
    AssistantAgentService,
    AssistantBriefingService,
    AssistantEditionService,
    AssistantMemoryService,
    AssistantDraftsService,
    AssistantAutopilotService,
    AssistantHistoryService,
    AssistantHealthService,
    AssistantBrainService,
    AssistantPrepService,
    AssistantPowerHourService,
    AssistantCoachingService,
  ],
})
export class AssistantModule {}
