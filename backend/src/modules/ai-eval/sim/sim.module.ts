import { Module, forwardRef } from '@nestjs/common';
import { DatabaseModule } from '../../../core/database/database.module.js';
import { AuthModule } from '../../../shared/auth/auth.module.js';
import { AiModule } from '../../ai/ai.module.js';
import { AiEvalModule } from '../ai-eval.module.js';
import { SimController } from './sim.controller.js';
import { SimService } from './sim.service.js';

/**
 * Simulated customers (chat brain v3, P12): personas from real chat patterns, a multi-turn runner on
 * any P0 reply path, a whole-conversation grade. A filter for bad ideas, never proof of good ones.
 */
@Module({
  imports: [
    DatabaseModule,
    AuthModule,
    forwardRef(() => AiModule),
    AiEvalModule,
  ],
  controllers: [SimController],
  providers: [SimService],
  exports: [SimService],
})
export class SimModule {}
