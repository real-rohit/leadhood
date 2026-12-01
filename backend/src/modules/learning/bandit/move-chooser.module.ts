import { Global, Module } from '@nestjs/common';
import { DatabaseModule } from '../../../core/database/database.module.js';
import { AuthModule } from '../../../shared/auth/auth.module.js';
import { MoveChooserController } from './move-chooser.controller.js';
import { MoveChooserRepository } from './move-chooser.repository.js';
import { MoveChooserRewardsService } from './move-chooser-rewards.service.js';
import { MoveChooserService } from './move-chooser.service.js';
import { MoveChooserSettingsService } from './move-chooser-settings.service.js';
import { MOVE_CHOOSER } from './move-chooser.token.js';

/**
 * Move chooser (chat brain v3, P13). Uses the learning core (global LearningModule) through its public
 * services. Global so brain v3 can take `MOVE_CHOOSER` as an @Optional() dependency without an import.
 */
@Global()
@Module({
  imports: [DatabaseModule, AuthModule],
  controllers: [MoveChooserController],
  providers: [
    MoveChooserRepository,
    MoveChooserSettingsService,
    MoveChooserService,
    MoveChooserRewardsService,
    { provide: MOVE_CHOOSER, useExisting: MoveChooserService },
  ],
  exports: [
    MoveChooserService,
    MoveChooserSettingsService,
    MoveChooserRewardsService,
    MOVE_CHOOSER,
  ],
})
export class MoveChooserModule {}
