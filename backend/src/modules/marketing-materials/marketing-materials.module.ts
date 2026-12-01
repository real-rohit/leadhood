import { Module, forwardRef } from '@nestjs/common';
import { AiModule } from '../ai/ai.module.js';
import { InboxModule } from '../inbox/inbox.module.js';
import { MarketingMaterialsController } from './marketing-materials.controller.js';
import { MarketingMaterialsService } from './marketing-materials.service.js';

@Module({
  imports: [forwardRef(() => AiModule), forwardRef(() => InboxModule)],
  controllers: [MarketingMaterialsController],
  providers: [MarketingMaterialsService],
  exports: [MarketingMaterialsService],
})
export class MarketingMaterialsModule {}
