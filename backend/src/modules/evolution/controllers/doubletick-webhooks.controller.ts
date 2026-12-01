import {
  Controller,
  Post,
  Get,
  Head,
  Body,
  Req,
  Param,
  Logger,
  Optional,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { Queue } from 'bullmq';
import { InjectQueue } from '@nestjs/bullmq';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  whatsappWebhookLogs,
  whatsappInstances,
} from '../../../core/database/schema/whatsapp.js';
import { eq } from 'drizzle-orm';
import { webhookJobPriority } from '../queues/inbound-priority.js';
import { WhatsappTemplatesService } from '../services/whatsapp-templates.service.js';
import { doubletickInboundMessageId } from '../normalization/doubletick-message.normalizer.js';

@Controller('webhooks/doubletick')
export class DoubletickWebhooksController {
  private readonly logger = new Logger(DoubletickWebhooksController.name);

  constructor(
    @InjectQueue('evolution-webhooks') private readonly webhooksQueue: Queue,
    private readonly db: DatabaseService,
    @Optional() private readonly templates?: WhatsappTemplatesService,
  ) {}

  /**
   * Health check and URL verification endpoints.
   * DoubleTick (or automated validators) send GET/HEAD to check endpoint reachability.
   * Returning 200 OK prevents DoubleTick from disabling the webhook.
   */
  @Get(['', ':providerInstanceId'])
  @Head(['', ':providerInstanceId'])
  @HttpCode(HttpStatus.OK)
  handleHealthCheck(@Param('providerInstanceId') pathInstanceId?: string) {
    return {
      status: 'ok',
      service: 'doubletick-webhook',
      instance: pathInstanceId || 'default',
    };
  }

  @Post(['', ':providerInstanceId'])
  @HttpCode(HttpStatus.OK)
  async handleWebhook(
    @Param('providerInstanceId') pathInstanceId: string,
    @Body() payload: any,
  ) {
    try {
      const p = payload || {};
      const providerInstanceId =
        pathInstanceId || p.to || 'unknown_doubletick_instance';

      // Template approval change (subscribed as TEMPLATE_UPDATE). Checked first: it carries a
      // status too and must not be read as a message status update.
      const isTemplateUpdate =
        p?.event === 'TEMPLATE_STATUS_UPDATE' ||
        !!(p?.templateName && p?.newStatus);
      // Id-less "conversation opened" copies of a message are ignored: the real event with
      // dtMessageId always comes too, and the copy would save the message twice.
      const isMessage =
        !isTemplateUpdate &&
        !!(p.message && p.from) &&
        !!doubletickInboundMessageId(p);
      const isStatusUpdate =
        !isTemplateUpdate &&
        (p.event === 'MESSAGE_STATUS_UPDATE' ||
          !!(p.messageId && p.status));

      // DoubleTick also posts a Meta-format copy ({object, entry}) of every message/status and
      // billing ({cost, externalMessageId}) events. The native events above already carry them,
      // so these were left 'pending' forever (570k rows) and re-scanned on every boot.
      const [log] = await this.db.db
        .insert(whatsappWebhookLogs)
        .values({
          providerInstanceId,
          eventType: 'doubletick_event',
          payload: p,
          ...(isMessage || isStatusUpdate
            ? {}
            : { processingStatus: isTemplateUpdate ? 'processed' : 'ignored' }),
        })
        .returning();

      if (isTemplateUpdate) {
        await this.templates?.applyStatusWebhook(providerInstanceId, p);
        return { status: 'ok' };
      }

      if (isMessage) {
        // Enqueue to be processed
        await this.webhooksQueue.add(
          'process-doubletick-webhook',
          {
            logId: log.id,
            payload: p,
            providerInstanceId, // Pass it along so processor doesn't guess
          },
          {
            priority: webhookJobPriority('messages.upsert'),
            removeOnComplete: { count: 2000 },
            removeOnFail: { count: 2000 },
          },
        );
      } else if (isStatusUpdate) {
        // Enqueue status update to record outbound templates
        await this.webhooksQueue.add(
          'process-doubletick-status-update',
          {
            logId: log.id,
            payload: p,
            providerInstanceId,
          },
          {
            priority: webhookJobPriority('messages.update'),
            removeOnComplete: { count: 2000 },
            removeOnFail: { count: 2000 },
          },
        );
      }

      return { status: 'ok' };
    } catch (error: any) {
      this.logger.error(
        `Failed to handle Doubletick webhook: ${error.message}`,
        error.stack,
      );
      return { status: 'error', message: error.message };
    }
  }
}
