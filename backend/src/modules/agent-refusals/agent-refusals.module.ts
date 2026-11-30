import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../core/database/database.module.js';
import { AuthModule } from '../../shared/auth/auth.module.js';
import { AgentRefusalsAdminController } from './agent-refusals.controller.js';
import { AgentRefusalsService } from './agent-refusals.service.js';

/** AI Agent refusals log + the super admin page's API (self-improving loop). */
@Module({
  imports: [DatabaseModule, AuthModule],
  controllers: [AgentRefusalsAdminController],
  providers: [AgentRefusalsService],
  exports: [AgentRefusalsService],
})
export class AgentRefusalsModule {}
