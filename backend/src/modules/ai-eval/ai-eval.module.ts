import { Module, forwardRef } from '@nestjs/common';
import { DatabaseModule } from '../../core/database/database.module.js';
import { AuthModule } from '../../shared/auth/auth.module.js';
import { AiModule } from '../ai/ai.module.js';
import { ProductsModule } from '../products/products.module.js';
import { AiEvalController } from './ai-eval.controller.js';
import { AiEvalRepository } from './ai-eval.repository.js';
import { AiEvalService } from './ai-eval.service.js';
import { EvalReplyPathRegistry } from './reply-path.registry.js';
import { ReplayDraftReplyPath } from './reply-paths/replay-draft.reply-path.js';
import { DiscoveryEngineRegistry } from './discovery/discovery-engine.registry.js';
import { DiscoveryEvalController } from './discovery/discovery-eval.controller.js';
import { DiscoveryEvalService } from './discovery/discovery-eval.service.js';
import { TodayDiscoveryEngine } from './discovery/engines/today.engine.js';

/**
 * Golden-set evaluation of the sales chat (chat brain v3, package P0): fixtures, grader, runner,
 * `evaluations` table, REST under /ai/evals. The MCP module imports AiEvalService for its tools;
 * brain v3 registers its reply path in EvalReplyPathRegistry. Product search tests (D6,
 * discovery/) live here too: same tables (kind = discovery), REST under /ai/evals/discovery;
 * discovery engine v2 registers itself in DiscoveryEngineRegistry.
 */
@Module({
  imports: [
    DatabaseModule,
    AuthModule,
    forwardRef(() => AiModule),
    forwardRef(() => ProductsModule),
  ],
  controllers: [AiEvalController, DiscoveryEvalController],
  providers: [
    AiEvalRepository,
    AiEvalService,
    EvalReplyPathRegistry,
    ReplayDraftReplyPath,
    TodayDiscoveryEngine,
    DiscoveryEngineRegistry,
    DiscoveryEvalService,
  ],
  exports: [
    AiEvalService,
    EvalReplyPathRegistry,
    DiscoveryEvalService,
    DiscoveryEngineRegistry,
  ],
})
export class AiEvalModule {}
