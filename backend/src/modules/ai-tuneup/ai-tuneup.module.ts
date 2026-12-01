import { Module, forwardRef } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { DatabaseModule } from '../../core/database/database.module.js';
import { RedisModule } from '../../core/redis/redis.module.js';
import { AuthModule } from '../../shared/auth/auth.module.js';
import { AiModule } from '../ai/ai.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { AiTuneupHealthService } from './ai-tuneup-health.service.js';
import { AiTuneupSchedulerService } from './ai-tuneup-scheduler.service.js';
import { AiTuneupController } from './ai-tuneup.controller.js';
import { AiTuneupService } from './ai-tuneup.service.js';

const providers: any[] = [AiTuneupHealthService, AiTuneupService];
// The scheduler only ticks when background workers are on; registering it under
// DISABLE_BACKGROUND_WORKERS is harmless (onModuleInit returns), but keeps parity with AiModule.
if (process.env.DISABLE_BACKGROUND_WORKERS !== 'true') providers.push(AiTuneupSchedulerService);

/**
 * Weekly AI Tune-up: run + task rows, SQL-only checks, nightly health snapshot, Monday
 * notification, REST under /ai/tuneup. The MCP module imports AiTuneupService for its tools.
 */
@Module({
  imports: [
    DatabaseModule,
    RedisModule,
    AuthModule,
    NotificationsModule,
    forwardRef(() => AiModule),
    BullModule.registerQueue({ name: 'outbound-messages' }),
  ],
  controllers: [AiTuneupController],
  providers,
  exports: [AiTuneupService, AiTuneupHealthService],
})
export class AiTuneupModule {}
