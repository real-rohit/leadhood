import { Global, Module } from '@nestjs/common';
import { DatabaseModule } from '../../core/database/database.module.js';
import { RedisModule } from '../../core/redis/redis.module.js';
import { AuthModule } from '../../shared/auth/auth.module.js';
import {
  CUSTOMERS_LIKE_YOU_PROVIDER,
  QUIET_PREP_PROVIDER,
} from './contracts.js';
import { CustomersLikeYouService } from './customers-like-you.service.js';
import { EpisodeBuilderService } from './episode-builder.service.js';
import { EpisodeSettingsService } from './episode-settings.service.js';
import { EpisodesController } from './episodes.controller.js';
import { EpisodesSchedulerService } from './episodes-scheduler.service.js';
import { EpisodesService } from './episodes.service.js';
import { MorningListService } from './morning-list.service.js';
import { QuietPrepService } from './quiet-prep.service.js';

const providers: any[] = [
  EpisodeSettingsService,
  EpisodeBuilderService,
  CustomersLikeYouService,
  QuietPrepService,
  MorningListService,
  EpisodesService,
  { provide: QUIET_PREP_PROVIDER, useExisting: QuietPrepService },
  {
    provide: CUSTOMERS_LIKE_YOU_PROVIDER,
    useExisting: CustomersLikeYouService,
  },
];
// The jobs spend AI budget: local runs with DISABLE_BACKGROUND_WORKERS never start them.
if (process.env.DISABLE_BACKGROUND_WORKERS !== 'true')
  providers.push(EpisodesSchedulerService);

/**
 * Episodes and background thinking (chat brain v3 P7). Global so brain v3 can take
 * QUIET_PREP_PROVIDER / CUSTOMERS_LIKE_YOU_PROVIDER as @Optional() @Inject(...) without an import
 * cycle. Imports nothing from the AI or memory graphs: AiCoreService and the P5 services are reached
 * through ModuleRef at call time.
 */
@Global()
@Module({
  imports: [DatabaseModule, RedisModule, AuthModule],
  controllers: [EpisodesController],
  providers,
  exports: [
    EpisodeSettingsService,
    EpisodeBuilderService,
    CustomersLikeYouService,
    QuietPrepService,
    MorningListService,
    EpisodesService,
    QUIET_PREP_PROVIDER,
    CUSTOMERS_LIKE_YOU_PROVIDER,
  ],
})
export class EpisodesModule {}
