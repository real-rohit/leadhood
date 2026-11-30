import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../core/database/database.module.js';
import { AuthModule } from '../../shared/auth/auth.module.js';
import { AiEmployeesV2Module } from '../ai-employees/ai-employees-v2.module.js';
import { BotCommandCenterController } from './bot-command-center.controller.js';
import { BotCommandCenterService } from './bot-command-center.service.js';
import { BotFeedService } from './bot-feed.service.js';
import { BotLiveService } from './bot-live.service.js';
import { BotThreadsService } from './bot-threads.service.js';
import { BotWatchdogService } from './bot-watchdog.service.js';
import { PlatformOwnerGuard } from './platform-owner.guard.js';
import { FixbotLiveController } from './fixbot-live.controller.js';
import { FixbotLiveService } from './fixbot-live.service.js';

/** Bot Command Center (platform owner only): FixBot (Claude on the owner's PC) live + Leadhood AI employees: river, threads + agents, calendar, watchdog. */
@Module({
  imports: [DatabaseModule, AuthModule, AiEmployeesV2Module],
  controllers: [FixbotLiveController, BotCommandCenterController],
  providers: [
    BotCommandCenterService,
    BotFeedService,
    BotLiveService,
    BotThreadsService,
    BotWatchdogService,
    PlatformOwnerGuard,
    FixbotLiveService,
  ],
})
export class BotCommandCenterModule {}
