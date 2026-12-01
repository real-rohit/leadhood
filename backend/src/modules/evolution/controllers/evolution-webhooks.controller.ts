import { Controller, Post, Body, Headers, HttpCode } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { DatabaseService } from '../../../core/database/database.service.js';
import { whatsappWebhookLogs } from '../../../core/database/schema/whatsapp.js';
import {
  StatusOnlyNumbersService,
  allowedForStatusOnly,
} from '../services/status-only-numbers.service.js';
import {
  isBullCustomIdColonError,
  safeBullJobId,
  webhookJobPriority,
} from '../queues/inbound-priority.js';
import { stripWebhookSecrets } from '../utils/webhook-secrets.util.js';

@Controller('webhooks/evolution')
export class EvolutionWebhooksController {
  constructor(
    @InjectQueue('evolution-webhooks')
    private readonly evolutionWebhooksQueue: Queue,
    private readonly db: DatabaseService,
    private readonly statusOnly: StatusOnlyNumbersService,
  ) {}

  @Post()
  @HttpCode(200)
  async handleWebhook(@Body() rawPayload: any, @Headers() headers: any) {
    // Evolution's API key rides in every body; it is never needed here and must not be stored.
    const payload = stripWebhookSecrets(rawPayload ?? {});
    const eventType = payload.event || 'UNKNOWN';
    const providerInstanceId = payload.instance || 'UNKNOWN';

    // 0. A status-only number's messages never enter the CRM: not logged, not queued.
    if (!allowedForStatusOnly(eventType) && (await this.statusOnly.isStatusOnly(providerInstanceId))) {
      return { status: 'ignored' };
    }

    // 1. Store webhook log
    const [log] = await this.db.db
      .insert(whatsappWebhookLogs)
      .values({
        providerInstanceId,
        eventType,
        payload,
      })
      .returning();

    // 2. Enqueue for processing — upserts jump ahead of acks/connection noise.
    // BullMQ custom ids cannot contain `:`; never 500 Evolution or inbound is lost.
    const jobData = { logId: log.id, payload };
    const jobOpts = {
      jobId: safeBullJobId('evo', log.id),
      priority: webhookJobPriority(eventType),
      removeOnComplete: { count: 2000 },
      removeOnFail: { count: 2000 },
    };
    try {
      await this.evolutionWebhooksQueue.add('process-webhook', jobData, jobOpts);
    } catch (err) {
      if (!isBullCustomIdColonError(err)) throw err;
      const { jobId: _ignored, ...withoutId } = jobOpts;
      await this.evolutionWebhooksQueue.add(
        'process-webhook',
        jobData,
        withoutId,
      );
    }

    // 3. Immediately ACK
    return { status: 'received' };
  }
}
