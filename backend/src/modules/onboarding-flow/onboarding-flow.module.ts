import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../core/database/database.module.js';
import { AuthModule } from '../../shared/auth/auth.module.js';
import { AgentIdentityModule } from '../agent-identity/agent-identity.module.js';
import { OnboardingModule } from '../onboarding/onboarding.module.js';
import {
  OnboardingFlowAdminController,
  OnboardingFlowController,
} from './onboarding-flow.controller.js';
import { OnboardingFlowService } from './onboarding-flow.service.js';

/** Super Admin: the configurable onboarding flow Veda runs, and each workspace's run of it. */
@Module({
  imports: [DatabaseModule, AuthModule, AgentIdentityModule, OnboardingModule],
  controllers: [OnboardingFlowController, OnboardingFlowAdminController],
  providers: [OnboardingFlowService],
  exports: [OnboardingFlowService],
})
export class OnboardingFlowModule {}
