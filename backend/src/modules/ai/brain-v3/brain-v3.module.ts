import { forwardRef, Module } from '@nestjs/common';
import { DatabaseModule } from '../../../core/database/database.module.js';
import { AuthModule } from '../../../shared/auth/auth.module.js';
import { BrainV3Controller } from './brain-v3.controller.js';
import { BrainV3SettingsService } from './brain-v3-settings.service.js';
import { BrainV3ReviewController } from './brain-v3-review.controller.js';
import { BrainV3ReviewService } from './brain-v3-review.service.js';
import { BrainV3SetupController } from './setup/brain-v3-setup.controller.js';
import { BrainV3SetupService } from './setup/brain-v3-setup.service.js';

/**
 * REST side of chat brain v3 (settings + turn list). The turn service itself (BrainV3Service) is
 * provided in AiModule, next to the reply path and the services its tools use.
 */
@Module({
  imports: [DatabaseModule, forwardRef(() => AuthModule)],
  controllers: [
    BrainV3Controller,
    BrainV3ReviewController,
    BrainV3SetupController,
  ],
  providers: [BrainV3SettingsService, BrainV3ReviewService, BrainV3SetupService],
  exports: [BrainV3SettingsService, BrainV3ReviewService, BrainV3SetupService],
})
export class BrainV3Module {}
