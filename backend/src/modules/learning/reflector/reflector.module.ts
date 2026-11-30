import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../../core/database/database.module.js';
import { AuthModule } from '../../../shared/auth/auth.module.js';
import { BriefingTunerService } from './briefing-tuner.service.js';
import { ReflectorController } from './reflector.controller.js';
import { DbReflectorDataSource } from './reflector-db.source.js';
import { ReflectorRepository } from './reflector.repository.js';
import { ReflectorScheduler } from './reflector.scheduler.js';
import { ReflectorService } from './reflector.service.js';
import { ReflectorSettingsService } from './reflector-settings.service.js';

/**
 * Reflector, lesson tests, briefing-improvement run (chat brain v3, P12). Uses the learning core
 * (global LearningModule) through its public services; reaches the eval runner and brain v3 through
 * ModuleRef at call time, so this module imports nothing from the AI graph.
 */
@Module({
  imports: [DatabaseModule, AuthModule],
  controllers: [ReflectorController],
  providers: [
    ReflectorSettingsService,
    ReflectorRepository,
    DbReflectorDataSource,
    ReflectorService,
    BriefingTunerService,
    ReflectorScheduler,
  ],
  exports: [ReflectorService, BriefingTunerService, ReflectorSettingsService],
})
export class ReflectorModule {}
