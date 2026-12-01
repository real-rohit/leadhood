import { Module, type Provider } from '@nestjs/common';
import { DatabaseModule } from '../../core/database/database.module.js';
import { RedisModule } from '../../core/redis/redis.module.js';
import { AuthModule } from '../../shared/auth/auth.module.js';
import { LeadsModule } from '../leads/leads.module.js';
import { SalesModule } from '../sales/sales.module.js';
import { DataHealthService } from './checks/data-health.service.js';
import { DataQualityController } from './data-quality.controller.js';
import { DqSchedulerService } from './dq-scheduler.service.js';
import { DqSettingsService } from './dq-settings.service.js';
import { StructuringService } from './structuring/structuring.service.js';
import { ValueListsService } from './value-lists/value-lists.service.js';

const providers: Provider[] = [
  DataHealthService,
  ValueListsService,
  StructuringService,
  DqSettingsService,
];
// The nightly jobs can spend AI budget: local runs with DISABLE_BACKGROUND_WORKERS never start them.
if (process.env.DISABLE_BACKGROUND_WORKERS !== 'true')
  providers.push(DqSchedulerService);

/**
 * Clean data (package S4). Imports Leads (notes) and Sales (S1: confirmed sales); the AI service is
 * reached through ModuleRef at call time, like P7, so this module adds no import cycle.
 */
@Module({
  imports: [DatabaseModule, RedisModule, AuthModule, LeadsModule, SalesModule],
  controllers: [DataQualityController],
  providers,
  exports: [
    DataHealthService,
    ValueListsService,
    StructuringService,
    DqSettingsService,
  ],
})
export class DataQualityModule {}
