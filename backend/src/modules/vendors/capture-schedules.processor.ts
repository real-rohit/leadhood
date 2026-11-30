import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { CAPTURE_SCHEDULES_QUEUE, CaptureSchedulesService } from './capture-schedules.service.js';
import { vendorWorkersDisabled } from './vendor-suite.types.js';

/**
 * The 5-minute capture schedule tick. Registered only when background workers run (vendors.module.ts),
 * so DISABLE_BACKGROUND_WORKERS=true starts nothing; orgs with scheduleOn off are skipped in the tick.
 */
@Processor(CAPTURE_SCHEDULES_QUEUE, { concurrency: 1 })
export class CaptureSchedulesProcessor extends WorkerHost {
  private readonly logger = new Logger(CaptureSchedulesProcessor.name);

  constructor(private readonly schedules: CaptureSchedulesService) {
    super();
  }

  async process(): Promise<void> {
    if (vendorWorkersDisabled()) return;
    const r = await this.schedules.tick();
    if (r.started || r.missed || r.moved) this.logger.log(`capture schedules: started=${r.started} missed=${r.missed} moved=${r.moved}`);
  }
}
