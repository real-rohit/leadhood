import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../../core/database/database.module.js';
import { AuthModule } from '../../../shared/auth/auth.module.js';
import { McpModule } from '../../mcp/mcp.module.js';
import { MemoryModule } from '../../memory/memory.module.js';
import { ONBOARDING_AGENT } from '../../mcp/mcp-onboarding-agent.executor.js';
import { OnboardingModule } from '../onboarding.module.js';
import { OnboardingAgentController } from './onboarding-agent.controller.js';
import { OnboardingAgentService } from './onboarding-agent.service.js';

/**
 * Agent-led onboarding (docs/agent-memory/CONTRACT.md). Imports McpModule (like
 * BrowserPlaybooksModule) to call tools as the person; the MCP executor reaches the service through
 * the ONBOARDING_AGENT token with ModuleRef, so McpModule does not import this module (no cycle).
 */
@Module({
  imports: [
    DatabaseModule,
    AuthModule,
    McpModule,
    MemoryModule,
    OnboardingModule,
  ],
  controllers: [OnboardingAgentController],
  providers: [
    OnboardingAgentService,
    { provide: ONBOARDING_AGENT, useExisting: OnboardingAgentService },
  ],
  exports: [OnboardingAgentService, ONBOARDING_AGENT],
})
export class OnboardingAgentModule {}
