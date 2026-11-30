import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../core/database/database.module.js';
import { AuthModule } from '../../shared/auth/auth.module.js';
import { AgentReportsModule } from '../agent-reports/agent-reports.module.js';
import { AgentHealthController } from './agent-health.controller.js';
import { AgentHealthService } from './agent-health.service.js';
import { AgentDiagnosticsController } from './agent-diagnostics.controller.js';
import { AgentDiagnosticsService } from './agent-diagnostics.service.js';

@Module({
  imports: [DatabaseModule, AuthModule, AgentReportsModule],
  controllers: [AgentHealthController, AgentDiagnosticsController],
  providers: [AgentHealthService, AgentDiagnosticsService],
  exports: [AgentHealthService, AgentDiagnosticsService],
})
export class AgentHealthModule {}
