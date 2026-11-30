import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../../../core/database/database.module.js';
import { AuthModule } from '../../../../shared/auth/auth.module.js';
import { DiscoveryFeedbackController } from './discovery-feedback.controller.js';
import { DiscoveryFeedbackEngineHook } from './discovery-feedback-engine.hook.js';
import { DiscoveryFeedbackRepository } from './discovery-feedback.repository.js';
import { DiscoveryFeedbackService } from './discovery-feedback.service.js';
import { DiscoveryFeedbackSignalsService } from './discovery-feedback-signals.service.js';

/**
 * Teach product search (chat brain v3, package D5). Imports nothing from the products / AI graph:
 * engine v2, truth cards (D1), catalog knowledge (D2) and ProductsService are reached lazily through
 * ModuleRef, so this module adds no import cycle. On bootstrap it puts the correction step after
 * engine v2's search (DiscoveryFeedbackEngineHook).
 */
@Module({
  imports: [DatabaseModule, AuthModule],
  controllers: [DiscoveryFeedbackController],
  providers: [
    DiscoveryFeedbackRepository,
    DiscoveryFeedbackService,
    DiscoveryFeedbackSignalsService,
    DiscoveryFeedbackEngineHook,
  ],
  exports: [DiscoveryFeedbackService, DiscoveryFeedbackSignalsService],
})
export class DiscoveryFeedbackModule {}
