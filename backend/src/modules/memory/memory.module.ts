import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../core/database/database.module.js';
import { RedisModule } from '../../core/redis/redis.module.js';
import { AuthModule } from '../../shared/auth/auth.module.js';
import { MemoryController } from './memory.controller.js';
import { MemoryService } from './memory.service.js';
import { MemoryStoreService } from './memory-store.service.js';
import { MemorySettingsService } from './memory-settings.service.js';
import { MemoryEmbedderService } from './memory-embedder.service.js';
import { MemoryBackfillService } from './memory-backfill.service.js';
import { MemoryRecallService } from './recall/memory-recall.service.js';
import { MemoryWriteService } from './ingest/memory-write.service.js';
import { MemoryIngestService } from './ingest/memory-ingest.service.js';
import { MemoryReflectService } from './ingest/memory-reflect.service.js';
import { MemorySchedulerService } from './ingest/memory-scheduler.service.js';
import { CustomerFileService } from './customer-file/customer-file.service.js';
import { BuyerMindService } from './customer-file/buyer-mind.service.js';
import { DealMemoryService } from './customer-file/deal-memory.service.js';
import { BusinessFactsController, CustomerFileController } from './customer-file/customer-file.controller.js';

const providers: any[] = [
  MemoryService,
  MemoryStoreService,
  MemorySettingsService,
  MemoryEmbedderService,
  MemoryBackfillService,
  MemoryRecallService,
  MemoryWriteService,
  MemoryIngestService,
  MemoryReflectService,
  // Chat brain v3 P5: customer file, buyer-mind state, deal memory.
  CustomerFileService,
  BuyerMindService,
  DealMemoryService,
];
// Debounced ingest + nightly reflect spend AI budget: local runs never start them.
if (process.env.DISABLE_BACKGROUND_WORKERS !== 'true') providers.push(MemorySchedulerService);

/**
 * Agent memory v2 (docs/agent-memory/CONTRACT.md). Imports nothing from the AI / assistant / MCP
 * graph: AiCoreService is reached lazily through ModuleRef, and MCP reaches MemoryService the same
 * way, so this module can be imported anywhere without a cycle.
 */
@Module({
  imports: [DatabaseModule, RedisModule, AuthModule],
  controllers: [MemoryController, CustomerFileController, BusinessFactsController],
  providers,
  exports: [
    MemoryService,
    MemoryStoreService,
    MemorySettingsService,
    MemoryRecallService,
    MemoryIngestService,
    MemoryWriteService,
    MemoryReflectService,
    CustomerFileService,
    BuyerMindService,
    DealMemoryService,
  ],
})
export class MemoryModule {}
