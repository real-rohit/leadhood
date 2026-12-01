import { ProductDiscoveryService } from './discovery/product-discovery.service.js';
import { ProductDiscoveryLabelsService } from './discovery/product-discovery-labels.service.js';
import { OrganizationsModule } from '../organizations/organizations.module.js';
import { Module, forwardRef } from '@nestjs/common';
import { EasyStoneLotService } from './easystone-lot.service.js';
import { EasyStoneBlockClient } from '../block-bot/easystone-block.client.js';
import { BullModule } from '@nestjs/bullmq';
import { DatabaseModule } from '../../core/database/database.module';
import { AuthModule } from '../../shared/auth/auth.module';
import { ProductsController } from './products.controller';
import { ProductsService } from './products.service';
import { CategoriesController } from './categories.controller';
import { CategoriesService } from './categories.service';
import { CatalogsController } from './catalogs.controller';
import { CatalogsService } from './catalogs.service';
import { CatalogAnalyticsController } from './catalog-analytics.controller';
import { CatalogAnalyticsService } from './catalog-analytics.service';
import { MediaController } from './media.controller';
import { MediaService } from './media.service';
import { ProductMediaGenerationService } from './product-media-generation.service.js';
import { CataloguePdfService } from './catalogue-pdf.service';
import { ProductEmbeddingService } from './product-embedding.service.js';
import { CatalogSyncService } from './catalog-sync.service.js';
import { ProductEmbedProcessor } from './product-embed.processor.js';
import { CatalogSyncProcessor } from './catalog-sync.processor.js';
import { ProductMediaMirrorService } from './product-media-mirror.service.js';
import { ProductMediaProcessor } from './product-media.processor.js';
import {
  CATALOG_SYNC_QUEUE,
  PRODUCT_EMBED_QUEUE,
  PRODUCT_MEDIA_QUEUE,
  DISCOVERY_REPAIR_QUEUE,
  isProductEmbeddingDisabled,
} from './product-embed.constants.js';
import { AiModule } from '../ai/ai.module.js';
import { DiscoveryRepairService } from './discovery/discovery-repair.service.js';
import { DiscoveryRepairProcessor } from './discovery/discovery-repair.processor.js';
import { DiscoveryRepairController } from './discovery/discovery-repair.controller.js';

const workerProviders =
  process.env.DISABLE_BACKGROUND_WORKERS === 'true'
    ? []
    : [
        ...(isProductEmbeddingDisabled()
          ? []
          : [ProductEmbedProcessor, DiscoveryRepairProcessor]),
        CatalogSyncProcessor,
        ProductMediaProcessor,
      ];

@Module({
  imports: [
    DatabaseModule,
    AuthModule,
    forwardRef(() => AiModule),
    OrganizationsModule,
    BullModule.registerQueue(
      { name: PRODUCT_EMBED_QUEUE },
      { name: CATALOG_SYNC_QUEUE },
      { name: PRODUCT_MEDIA_QUEUE },
      { name: DISCOVERY_REPAIR_QUEUE },
    ),
  ],
  controllers: [
    // Analytics first so /catalogs/analytics/* is not read as a catalogue id.
    CatalogAnalyticsController,
    ProductsController,
    CategoriesController,
    CatalogsController,
    MediaController,
    DiscoveryRepairController,
  ],
  providers: [
    EasyStoneLotService,
    EasyStoneBlockClient,
    ProductDiscoveryService,
    ProductDiscoveryLabelsService,
    ProductsService,
    CategoriesService,
    CatalogsService,
    CatalogAnalyticsService,
    MediaService,
    CataloguePdfService,
    ProductEmbeddingService,
    CatalogSyncService,
    ProductMediaMirrorService,
    ProductMediaGenerationService,
    DiscoveryRepairService,
    ...workerProviders,
  ],
  exports: [
    ProductDiscoveryLabelsService,
    EasyStoneLotService,
    ProductsService,
    CategoriesService,
    CatalogsService,
    CatalogAnalyticsService,
    MediaService,
    ProductMediaGenerationService,
    ProductEmbeddingService,
    CatalogSyncService,
    DiscoveryRepairService,
  ],
})
export class ProductsModule {}
