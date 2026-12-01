import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { DatabaseModule } from '../../core/database/database.module.js';
import { AuthModule } from '../../shared/auth/auth.module.js';
import { OnboardingController } from './onboarding.controller.js';
import { AdminSignupTrialController } from './signup-trial.controller.js';
import { OnboardingService } from './onboarding.service.js';
import { SignupFeaturesService } from './signup-features.service.js';
import { TrialExpiredInterceptor } from './trial-expired.interceptor.js';

@Module({
  imports: [DatabaseModule, AuthModule],
  controllers: [OnboardingController, AdminSignupTrialController],
  providers: [
    OnboardingService,
    SignupFeaturesService,
    {
      provide: APP_INTERCEPTOR,
      useClass: TrialExpiredInterceptor,
    },
  ],
  exports: [OnboardingService],
})
export class OnboardingModule {}
