import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../core/database/database.module.js';
import { AuthModule } from '../../shared/auth/auth.module.js';
import { AgentReportsModule } from '../agent-reports/agent-reports.module.js';
import { WorkTargetsController } from './work-targets.controller.js';
import { WorkTargetsService } from './work-targets.service.js';

@Module({
  imports: [DatabaseModule, AuthModule, AgentReportsModule],
  controllers: [WorkTargetsController],
  providers: [WorkTargetsService],
  exports: [WorkTargetsService],
})
export class WorkTargetsModule {}
