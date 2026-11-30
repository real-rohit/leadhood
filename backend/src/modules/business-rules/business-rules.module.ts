import { Module, forwardRef } from '@nestjs/common';
import { DatabaseModule } from '../../core/database/database.module.js';
import { BusinessRulesController } from './business-rules.controller.js';
import { BusinessRulesService } from './business-rules.service.js';
import { BusinessRulesGenerationService } from './business-rules-generation.service.js';
import { AiModule } from '../ai/ai.module.js';

@Module({
  imports: [DatabaseModule, forwardRef(() => AiModule)],
  controllers: [BusinessRulesController],
  providers: [BusinessRulesService, BusinessRulesGenerationService],
  exports: [BusinessRulesService, BusinessRulesGenerationService],
})
export class BusinessRulesModule {}
