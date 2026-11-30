import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../../core/database/database.module.js';
import { AuthModule } from '../../../shared/auth/auth.module.js';
import { CatalogKnowledgeController } from './catalog-knowledge.controller.js';
import { CatalogKnowledgeLookupService } from './catalog-knowledge-lookup.service.js';
import { CatalogKnowledgeRefreshService } from './catalog-knowledge-refresh.service.js';
import { CatalogKnowledgeRepository } from './catalog-knowledge.repository.js';
import { CatalogKnowledgeService } from './catalog-knowledge.service.js';

/**
 * Catalog knowledge (chat brain v3, package D2): names not stocked, aliases, fit rules, with owner
 * approval. Other packages import this module and call CatalogKnowledgeLookupService.lookup().
 * The MCP module imports it for the catalog-knowledge tools.
 */
@Module({
  imports: [DatabaseModule, AuthModule],
  controllers: [CatalogKnowledgeController],
  providers: [
    CatalogKnowledgeRepository,
    CatalogKnowledgeService,
    CatalogKnowledgeLookupService,
    CatalogKnowledgeRefreshService,
  ],
  exports: [
    CatalogKnowledgeService,
    CatalogKnowledgeLookupService,
    CatalogKnowledgeRefreshService,
  ],
})
export class CatalogKnowledgeModule {}
