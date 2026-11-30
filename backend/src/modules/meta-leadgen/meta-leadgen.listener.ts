import { Injectable, Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { OnEvent } from '@nestjs/event-emitter';
import { Queue } from 'bullmq';
import {
  META_LEADGEN_RECEIVED,
  type MetaLeadgenReceivedEvent,
} from '../../shared/utils/meta-webhook-messaging.util.js';
import { META_LEADGEN_QUEUE } from './meta-leadgen.processor.js';

/**
 * `leadgen` webhook (Messenger webhook controller) and the hourly poll raise
 * `meta.leadgen.received`; each becomes one queue job. The job id is the leadgen id, so Meta's
 * webhook retries and the poll seeing the same lead add nothing while a job is waiting.
 */
@Injectable()
export class MetaLeadgenListener {
  private readonly logger = new Logger(MetaLeadgenListener.name);

  constructor(@InjectQueue(META_LEADGEN_QUEUE) private readonly queue: Queue) {}

  @OnEvent(META_LEADGEN_RECEIVED, { async: true })
  async onReceived(event: MetaLeadgenReceivedEvent) {
    if (!event?.leadgenId) return;
    try {
      await this.queue.add('ingest', event, {
        jobId: `leadgen-${event.organizationId ?? 'page'}-${event.leadgenId}`,
        attempts: 5,
        backoff: { type: 'exponential', delay: 5000 },
        removeOnComplete: true,
        removeOnFail: 200,
      });
    } catch (err: any) {
      this.logger.error(`Could not queue leadgen ${event.leadgenId}: ${err?.message || err}`);
    }
  }
}
