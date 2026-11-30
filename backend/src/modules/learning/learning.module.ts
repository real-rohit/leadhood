import { Global, Module } from '@nestjs/common';
import { DatabaseModule } from '../../core/database/database.module.js';
import { AuthModule } from '../../shared/auth/auth.module.js';
import { APPLICABLE_PLAYBOOK, BRAIN_CONFIG_PROVIDER } from './contracts.js';
import { LearningBriefingEditorService } from './learning-briefing-editor.service.js';
import { LearningCandidatesService } from './learning-candidates.service.js';
import { LearningClassifierService } from './learning-classifier.service.js';
import { LearningController } from './learning.controller.js';
import { LearningLegacyService } from './learning-legacy.service.js';
import { LearningProvidersService } from './learning-providers.service.js';
import { LearningSettingsService } from './learning-settings.service.js';
import { LearningStatsService } from './learning-stats.service.js';
import { LearningVersionsService } from './learning-versions.service.js';

/**
 * Learning core (chat brain v3 P9). Global so the coaching service and brain v3 (P4) can take these
 * services as @Optional() dependencies without an import cycle. It imports nothing from the AI graph:
 * the classifier reaches AiCoreService through ModuleRef at call time.
 */
@Global()
@Module({
  imports: [DatabaseModule, AuthModule],
  controllers: [LearningController],
  providers: [
    LearningSettingsService,
    LearningVersionsService,
    LearningClassifierService,
    LearningCandidatesService,
    LearningProvidersService,
    LearningLegacyService,
    LearningStatsService,
    LearningBriefingEditorService,
    { provide: BRAIN_CONFIG_PROVIDER, useExisting: LearningProvidersService },
    { provide: APPLICABLE_PLAYBOOK, useExisting: LearningProvidersService },
  ],
  exports: [
    LearningSettingsService,
    LearningVersionsService,
    LearningCandidatesService,
    LearningProvidersService,
    LearningLegacyService,
    LearningBriefingEditorService,
    BRAIN_CONFIG_PROVIDER,
    APPLICABLE_PLAYBOOK,
  ],
})
export class LearningModule {}
