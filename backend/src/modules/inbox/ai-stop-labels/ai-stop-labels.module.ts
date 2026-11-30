import { Global, Module } from '@nestjs/common';
import { AiStopLabelsService } from './ai-stop-labels.service.js';

/** Global: the AI reply path, follow-ups, escalations and the inbox all check it. */
@Global()
@Module({
  providers: [AiStopLabelsService],
  exports: [AiStopLabelsService],
})
export class AiStopLabelsModule {}
