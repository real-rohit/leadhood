import { Module, forwardRef } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { DatabaseModule } from '../../core/database/database.module.js';
import { RedisModule } from '../../core/redis/redis.module.js';
import { ProductsModule } from '../products/products.module.js';
import { EvolutionModule } from '../evolution/evolution.module.js';
import { AiModule } from '../ai/ai.module.js';
import { OperationsModule } from '../operations/operations.module.js';
import { EasyStoneBlockClient } from './easystone-block.client.js';
import { GroupActionService } from './group-action.service.js';
import { GroupBotProcessor } from './group-bot.processor.js';
import { GroupTaskCaptureService } from './group-task-capture.service.js';
import { GroupCallRecordingService } from './group-call-recording.service.js';
import { GroupPackingCaptureService } from './group-packing-capture.service.js';
import { GroupVendorIntakeService } from './group-vendor-intake.service.js';
import { GroupItemUpdateService } from './group-item-update.service.js';
import { DocumentsModule } from '../documents/documents.module.js';
import { TaskEngineModule } from '../task-engine/task-engine.module.js';
import { GroupBotLanguageService } from './group-bot-language.service.js';
import { VendorsModule } from '../vendors/vendors.module.js';
import { GROUP_BOT_QUEUE } from './block-bot.constants.js';

const workerProviders =
  process.env.DISABLE_BACKGROUND_WORKERS === 'true' ? [] : [GroupBotProcessor];

/** Group actions: WhatsApp group messages → operations form / EasyStone block / tasks / packing list / vendor library. */
@Module({
  imports: [
    DatabaseModule,
    RedisModule,
    forwardRef(() => ProductsModule),
    forwardRef(() => EvolutionModule),
    forwardRef(() => AiModule),
    OperationsModule,
    forwardRef(() => TaskEngineModule),
    forwardRef(() => DocumentsModule),
    forwardRef(() => VendorsModule),
    BullModule.registerQueue({ name: GROUP_BOT_QUEUE }),
  ],
  providers: [
    GroupActionService,
    GroupBotLanguageService,
    GroupTaskCaptureService,
    GroupCallRecordingService,
    GroupPackingCaptureService,
    GroupVendorIntakeService,
    GroupItemUpdateService,
    EasyStoneBlockClient,
    ...workerProviders,
  ],
  exports: [GroupActionService, GroupBotLanguageService, BullModule],
})
export class BlockBotModule {}
