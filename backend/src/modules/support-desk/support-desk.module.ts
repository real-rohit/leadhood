import { Module, forwardRef } from '@nestjs/common';
import { DatabaseModule } from '../../core/database/database.module.js';
import { RedisModule } from '../../core/redis/redis.module.js';
import { AuthModule } from '../../shared/auth/auth.module.js';
import { EvolutionModule } from '../evolution/evolution.module.js';
import { BlockBotModule } from '../block-bot/block-bot.module.js';
import { SupportDeskController } from './support-desk.controller.js';
import { SupportDeskService } from './support-desk.service.js';

/**
 * Support desk (Leadhood workspace): escalations, owner approvals, settings and FixBot controls.
 * Kept light (no MCP / AI imports) so the MCP module can use it; the support AI lives in SupportAgentModule.
 */
@Module({
  imports: [DatabaseModule, RedisModule, AuthModule, forwardRef(() => EvolutionModule), forwardRef(() => BlockBotModule)],
  controllers: [SupportDeskController],
  providers: [SupportDeskService],
  exports: [SupportDeskService],
})
export class SupportDeskModule {}
