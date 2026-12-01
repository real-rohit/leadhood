import {
  Module,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { DatabaseModule } from '../../../core/database/database.module.js';
import { AuthModule } from '../../../shared/auth/auth.module.js';
import { CatalogKnowledgeModule } from '../catalog-knowledge/catalog-knowledge.module.js';
import { CatalogIndexService } from './catalog-index.service.js';
import { DiscoveryV2Controller } from './discovery-v2.controller.js';
import { discoveryV2Port } from './discovery-v2.port.js';
import { DiscoveryV2Repository } from './discovery-v2.repository.js';
import { DiscoveryV2Service } from './discovery-v2.service.js';
import { createDiscoveryV2EvalEngines } from './eval/discovery-v2.eval-engine.js';

/**
 * Discovery engine v2 (chat brain v3, package D3). Imports nothing from the products / AI / memory
 * graph: ProductsService, ProductEmbeddingService, AiCoreService and BuyerMindService are reached
 * lazily through ModuleRef, so this module adds no import cycle. On start it registers the engine
 * with the search_products port (used only for orgs with the setting on) and, when the discovery
 * test set (D6) is loaded, its engines with the test runner.
 */
@Module({
  imports: [DatabaseModule, AuthModule, CatalogKnowledgeModule],
  controllers: [DiscoveryV2Controller],
  providers: [DiscoveryV2Repository, DiscoveryV2Service, CatalogIndexService],
  exports: [DiscoveryV2Service, CatalogIndexService],
})
export class DiscoveryV2Module implements OnModuleInit, OnModuleDestroy {
  constructor(
    private readonly engine: DiscoveryV2Service,
    private readonly moduleRef: ModuleRef,
  ) {}

  onModuleInit() {
    discoveryV2Port.register(this.engine);
    createDiscoveryV2EvalEngines(this.engine, this.moduleRef);
  }

  onModuleDestroy() {
    if (discoveryV2Port.get() === this.engine) discoveryV2Port.register(null);
  }
}
