import {
  Controller,
  Get,
  Post,
  Body,
  Query,
  Req,
  Res,
  Headers,
  Logger,
} from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { Queue } from 'bullmq';
import { InjectQueue } from '@nestjs/bullmq';
import { DatabaseService } from '../../../core/database/database.service.js';
import { whatsappWebhookLogs } from '../../../core/database/schema/whatsapp.js';
import { webhookJobPriority } from '../queues/inbound-priority.js';
import { isValidMetaSignature } from '../utils/meta-cloud-signature.util.js';
import {
  metaAppSecret,
  metaWebhookVerifyToken,
} from '../providers/meta-cloud-env.js';

/**
 * One app-level webhook for every client number connected through the
 * Leadhood Meta app (WhatsApp Cloud API). Routing is by
 * `value.metadata.phone_number_id`, which is the instance's providerInstanceId.
 */
@Controller('webhooks/meta-whatsapp')
export class MetaCloudWebhooksController {
  private readonly logger = new Logger(MetaCloudWebhooksController.name);

  constructor(
    @InjectQueue('evolution-webhooks') private readonly webhooksQueue: Queue,
    private readonly db: DatabaseService,
  ) {}

  @Get()
  verify(
    @Query('hub.mode') mode: string,
    @Query('hub.verify_token') token: string,
    @Query('hub.challenge') challenge: string,
    @Res() res: FastifyReply,
  ) {
    const expected = metaWebhookVerifyToken();
    if (mode === 'subscribe' && expected && token === expected) {
      return res.status(200).send(challenge);
    }
    this.logger.warn('Meta webhook verification failed (bad verify token)');
    return res.status(403).send();
  }

  @Post()
  async receive(
    @Req() req: RawBodyRequest<FastifyRequest>,
    @Headers('x-hub-signature-256') signature: string | undefined,
    @Body() payload: any,
    @Res() res: FastifyReply,
  ) {
    if (!isValidMetaSignature(req.rawBody, signature, metaAppSecret())) {
      this.logger.warn('Rejected Meta webhook with missing/invalid signature');
      return res.status(401).send();
    }

    try {
      await this.enqueue(payload);
    } catch (error: any) {
      // Still answer 200: Meta retries non-2xx for days, and the payload is logged.
      this.logger.error(`Failed to enqueue Meta webhook: ${error.message}`);
    }
    return res.status(200).send('EVENT_RECEIVED');
  }

  private async enqueue(payload: any) {
    if (payload?.object !== 'whatsapp_business_account') return;

    for (const entry of payload.entry || []) {
      for (const change of entry.changes || []) {
        if (change?.field && change.field !== 'messages') {
          await this.enqueueAccountEvent(String(entry?.id || ''), String(change.field), change.value || {});
          continue;
        }
        if (change?.field !== 'messages') continue;
        const value = change.value || {};
        const providerInstanceId = String(
          value.metadata?.phone_number_id || 'unknown_meta_cloud_number',
        );

        const [log] = await this.db.db
          .insert(whatsappWebhookLogs)
          .values({
            providerInstanceId,
            eventType: 'meta_cloud_event',
            payload: value,
          })
          .returning();

        const jobs: Array<[string, string]> = [];
        if (Array.isArray(value.messages) && value.messages.length) {
          jobs.push(['process-meta-cloud-webhook', 'messages.upsert']);
        }
        if (Array.isArray(value.statuses) && value.statuses.length) {
          jobs.push(['process-meta-cloud-status-update', 'messages.update']);
        }
        for (const [name, event] of jobs) {
          await this.webhooksQueue.add(
            name,
            { logId: log.id, payload: value, providerInstanceId },
            {
              priority: webhookJobPriority(event),
              removeOnComplete: { count: 2000 },
              removeOnFail: { count: 2000 },
            },
          );
        }
      }
    }
  }

  /**
   * Template status / quality / category, number quality and name, account updates and alerts.
   * `entry.id` is the WhatsApp account (WABA) id; the worker finds the numbers by it.
   */
  private async enqueueAccountEvent(wabaId: string, field: string, value: any) {
    if (!wabaId) return;
    const payload = { field, wabaId, value };
    const [log] = await this.db.db
      .insert(whatsappWebhookLogs)
      .values({
        providerInstanceId: `waba:${wabaId}`.slice(0, 255),
        eventType: 'meta_cloud_account_event',
        payload,
      })
      .returning();
    await this.webhooksQueue.add(
      'process-meta-cloud-account-event',
      { logId: log.id, payload, providerInstanceId: `waba:${wabaId}` },
      {
        priority: webhookJobPriority('connection.update'),
        removeOnComplete: { count: 2000 },
        removeOnFail: { count: 2000 },
      },
    );
  }
}
