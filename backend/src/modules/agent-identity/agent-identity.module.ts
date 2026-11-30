import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../core/database/database.module.js';
import { AuthModule } from '../../shared/auth/auth.module.js';
import { AgentIdentityAdminController, AgentIdentityController } from './agent-identity.controller.js';
import { AgentIdentityService } from './agent-identity.service.js';

@Module({
  imports: [DatabaseModule, AuthModule],
  controllers: [AgentIdentityController, AgentIdentityAdminController],
  providers: [AgentIdentityService],
  exports: [AgentIdentityService],
})
export class AgentIdentityModule {}
