import { Module, forwardRef } from '@nestjs/common';
import { DatabaseModule } from '../../core/database/database.module.js';
import { RedisModule } from '../../core/redis/redis.module.js';
import { QueueModule } from '../../core/queue/queue.module.js';
import { EvolutionModule } from '../evolution/evolution.module.js';
import { AiModule } from '../ai/ai.module.js';
import { McpModule } from '../mcp/mcp.module.js';
import { BlockBotModule } from '../block-bot/block-bot.module.js';
import { SupportDeskModule } from './support-desk.module.js';
import { SupportAgentService } from './support-agent.service.js';
import { SupportDeskProcessor } from './support-desk.processor.js';
import { BotReviewFeedService } from './bot-review-feed.service.js';
import { BotReviewActionsService } from './bot-review-actions.service.js';
import { BotReviewImageService } from './bot-review-image.service.js';
import { BotReviewController } from './bot-review.controller.js';
import { AuthModule } from '../../shared/auth/auth.module.js';

const workerProviders = process.env.DISABLE_BACKGROUND_WORKERS === 'true' ? [] : [SupportDeskProcessor];

/** The AI of "Provide support for organisation" groups and the approval-group worker (imported only by AppModule). */
@Module({
  imports: [
    DatabaseModule,
    RedisModule,
    QueueModule,
    SupportDeskModule,
    forwardRef(() => EvolutionModule),
    forwardRef(() => AiModule),
    forwardRef(() => McpModule),
    forwardRef(() => BlockBotModule),
    forwardRef(() => AuthModule),
  ],
  controllers: [BotReviewController],
  providers: [SupportAgentService, BotReviewFeedService, BotReviewActionsService, BotReviewImageService, ...workerProviders],
  exports: [BotReviewFeedService],
})
export class SupportAgentModule {}
