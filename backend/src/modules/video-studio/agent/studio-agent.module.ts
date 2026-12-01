import { Module, forwardRef } from '@nestjs/common';
import { DatabaseModule } from '../../../core/database/database.module.js';
import { AiModule } from '../../ai/ai.module.js';
import { McpModule } from '../../mcp/mcp.module.js';
import { VideoStudioModule } from '../video-studio.module.js';
import { StudioAgentController } from './studio-agent.controller.js';
import { StudioAgentService } from './studio-agent.service.js';

/**
 * The studio agent (Kiran by default): every Video Studio edit from chat. It runs the studio
 * tools through McpExecutorService, so it sits beside McpModule (forwardRef both ways: the MCP
 * studio_agent_* tools resolve StudioAgentService lazily).
 */
@Module({
  imports: [DatabaseModule, VideoStudioModule, forwardRef(() => AiModule), forwardRef(() => McpModule)],
  controllers: [StudioAgentController],
  providers: [StudioAgentService],
  exports: [StudioAgentService],
})
export class StudioAgentModule {}
