import { Body, Controller, HttpCode, Logger, Param, Post } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { IndiamartConnectionsService } from './indiamart-connections.service.js';

@Controller('webhooks/indiamart')
export class IndiamartWebhooksController {
  private readonly logger = new Logger(IndiamartWebhooksController.name);

  constructor(
    private readonly connectionsService: IndiamartConnectionsService,
    @InjectQueue('indiamart-pull') private readonly indiamartQueue: Queue,
  ) {}

  @Post(':token')
  @HttpCode(200)
  async handlePush(@Param('token') token: string, @Body() payload: any) {
    // IndiaMART requires HTTP 200 or they retry / deactivate after 48h failures.
    // Use Nest return values (Fastify) — do not call Express-only res.json().
    const connection = await this.connectionsService.findByWebhookToken(token);
    if (!connection) {
      this.logger.warn(`IndiaMART push with unknown token`);
      return { ok: false, reason: 'unknown_token' };
    }

    if (!connection.enabled) {
      this.logger.warn(
        `IndiaMART push for disabled org ${connection.organizationId}`,
      );
      return { ok: false, reason: 'disabled' };
    }

    try {
      await this.indiamartQueue.add(
        'process-push',
        {
          organizationId: connection.organizationId,
          payload,
        },
        {
          removeOnComplete: true,
          removeOnFail: false,
        },
      );
    } catch (err: any) {
      this.logger.error(
        `Failed to enqueue IndiaMART push: ${err.message}`,
        err.stack,
      );
    }

    return { ok: true };
  }
}
