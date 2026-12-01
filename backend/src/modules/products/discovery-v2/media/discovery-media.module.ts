import { Module, OnModuleInit, forwardRef } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { DiscoveryEngineRegistry } from '../../../ai-eval/discovery/discovery-engine.registry.js';
import { D4MediaEvalEngine } from './discovery-media.eval-engine.js';
import { DatabaseModule } from '../../../../core/database/database.module.js';
import { AuthModule } from '../../../../shared/auth/auth.module.js';
import { AiModule } from '../../../ai/ai.module.js';
import { CatalogKnowledgeModule } from '../../catalog-knowledge/catalog-knowledge.module.js';
import { ProductsModule } from '../../products.module.js';
import { TruthCardModule } from '../../truth-card/truth-card.module.js';
import { DiscoveryMediaController } from './discovery-media.controller.js';
import { DiscoveryMediaJobsRepository } from './discovery-media-jobs.repository.js';
import { DiscoveryMediaService } from './discovery-media.service.js';
import { ProductVideoIndexService } from './product-video-index.service.js';

/**
 * Discovery engine v2, photo / voice note / video (package D4). Engine v2 (D3) imports this module
 * and calls DiscoveryMediaService.analyzeMessageMedia(); see contracts.ts.
 */
@Module({
  imports: [
    DatabaseModule,
    AuthModule,
    forwardRef(() => AiModule),
    forwardRef(() => ProductsModule),
    TruthCardModule,
    CatalogKnowledgeModule,
  ],
  controllers: [DiscoveryMediaController],
  providers: [
    DiscoveryMediaJobsRepository,
    DiscoveryMediaService,
    ProductVideoIndexService,
  ],
  exports: [DiscoveryMediaService, ProductVideoIndexService],
})
export class DiscoveryMediaModule implements OnModuleInit {
  constructor(
    private readonly moduleRef: ModuleRef,
    private readonly media: DiscoveryMediaService,
  ) {}

  /** Scored on the discovery test set (D6) as engine `d4-media` when that registry is in the app. */
  onModuleInit() {
    let registry: DiscoveryEngineRegistry | null = null;
    try {
      registry = this.moduleRef.get(DiscoveryEngineRegistry, { strict: false });
    } catch {
      return;
    }
    registry?.register(
      new D4MediaEvalEngine(this.media, () => registry?.get('today')),
    );
  }
}
