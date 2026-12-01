import { Module, forwardRef } from '@nestjs/common';
import { AiModule } from '../ai/ai.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { PitchesController } from './pitches.controller.js';
import { PublicPitchesController } from './public-pitches.controller.js';
import { PitchesService } from './pitches.service.js';
import { PitchWebsiteService } from './pitch-website.service.js';

@Module({
  imports: [NotificationsModule, forwardRef(() => AiModule)],
  // Public controller first so "public" is not read as a pitch id.
  controllers: [PublicPitchesController, PitchesController],
  providers: [PitchesService, PitchWebsiteService],
  exports: [PitchesService, PitchWebsiteService],
})
export class PitchesModule {}
