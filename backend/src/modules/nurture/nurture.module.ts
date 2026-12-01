import { Module, forwardRef } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { DatabaseModule } from '../../core/database/database.module.js';
import { AiModule } from '../ai/ai.module.js';
import { NurtureVocabService } from './services/nurture-vocab.service.js';
import { NurtureChannelSettingsService } from './services/nurture-channel-settings.service.js';
import { NurtureClassifierService } from './services/nurture-classifier.service.js';
import { NurturePlaybookService } from './services/nurture-playbook.service.js';
import { NurtureEvolutionBridgeService } from './services/nurture-evolution-bridge.service.js';
import { SegmentCriteriaSuggestService } from './services/segment-criteria-suggest.service.js';
import { SegmentReplayService } from './services/segment-replay.service.js';
import { SegmentSourceBackfillService } from './services/segment-source-backfill.service.js';
import { RULE_REPLAY_QUEUE } from '../ai/services/rule-replay.service.js';
import { NurtureController } from './nurture.controller.js';
import { LeadsModule } from '../leads/leads.module.js';
import { ProductsModule } from '../products/products.module.js';
import { FollowupsModule } from '../followups/followups.module.js';
import { InboxModule } from '../inbox/inbox.module.js';

@Module({
  imports: [
    DatabaseModule,
    BullModule.registerQueue({ name: 'followups' }),
    // Segment replays share the rule-replay queue (job name 'segment'; one run at a time).
    BullModule.registerQueue({ name: RULE_REPLAY_QUEUE }),
    forwardRef(() => AiModule),
    forwardRef(() => LeadsModule),
    forwardRef(() => ProductsModule),
    forwardRef(() => FollowupsModule),
    forwardRef(() => InboxModule),
  ],
  controllers: [NurtureController],
  providers: [
    NurtureVocabService,
    NurtureChannelSettingsService,
    NurtureClassifierService,
    NurturePlaybookService,
    NurtureEvolutionBridgeService,
    SegmentCriteriaSuggestService,
    SegmentReplayService,
    SegmentSourceBackfillService,
  ],
  exports: [
    NurtureVocabService,
    NurtureChannelSettingsService,
    NurtureClassifierService,
    NurturePlaybookService,
    NurtureEvolutionBridgeService,
    SegmentCriteriaSuggestService,
    SegmentReplayService,
    SegmentSourceBackfillService,
  ],
})
export class NurtureModule {}
