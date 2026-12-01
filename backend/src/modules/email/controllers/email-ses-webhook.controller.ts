import { Controller, HttpCode, Post, Req } from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { EmailDeliverabilityService } from '../services/email-deliverability.service.js';

/**
 * Amazon SES → SNS → here: delivery, bounce and complaint events. No login: every message is
 * checked against the SNS signature (certificate from an SNS host) and the allowed topic ARNs
 * (EMAIL_SES_SNS_TOPIC_ARNS). SNS sends Content-Type text/plain with a JSON body.
 */
@Controller('email/ses')
export class EmailSesWebhookController {
  constructor(private readonly deliverability: EmailDeliverabilityService) {}

  @Post('sns')
  @HttpCode(200)
  sns(@Req() req: RawBodyRequest<FastifyRequest>) {
    const body =
      req.rawBody?.toString('utf8') ??
      (typeof req.body === 'string'
        ? req.body
        : JSON.stringify(req.body ?? {}));
    return this.deliverability.handleSns(body);
  }
}
