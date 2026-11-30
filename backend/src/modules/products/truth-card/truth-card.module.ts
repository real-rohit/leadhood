import { Module, forwardRef } from '@nestjs/common';
import { DatabaseModule } from '../../../core/database/database.module.js';
import { AuthModule } from '../../../shared/auth/auth.module.js';
import { AiModule } from '../../ai/ai.module.js';
import { ProductsModule } from '../products.module.js';
import { TruthCardController } from './truth-card.controller.js';
import { TruthCardExtractionService } from './truth-card-extraction.service.js';
import { TruthCardRepository } from './truth-card.repository.js';
import { TruthCardService } from './truth-card.service.js';

/**
 * Product truth cards (discovery engine v2, package D1): attribute definitions per business,
 * one typed card per product with the standing of each fact, feed mapping, the photo reader,
 * review queue, REST under /products/truth-cards. Other packages read through TruthCardService.
 */
@Module({
  imports: [DatabaseModule, AuthModule, forwardRef(() => AiModule), forwardRef(() => ProductsModule)],
  controllers: [TruthCardController],
  providers: [TruthCardRepository, TruthCardService, TruthCardExtractionService],
  exports: [TruthCardService, TruthCardExtractionService],
})
export class TruthCardModule {}
