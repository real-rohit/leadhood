import { Module } from '@nestjs/common';
import { KnowledgeSourcesService } from './knowledge-sources.service.js';
import { KnowledgeSourcesController } from './knowledge-sources.controller.js';
import { AiModule } from '../ai/ai.module.js';

@Module({
  imports: [AiModule],
  controllers: [KnowledgeSourcesController],
  providers: [KnowledgeSourcesService],
  exports: [KnowledgeSourcesService],
})
export class KnowledgeSourcesModule {}
