import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Post,
  Query,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { createHash, timingSafeEqual } from 'crypto';
import {
  EmailInboundService,
  type InboundEmailPayload,
} from '../services/email-inbound.service.js';
import { mailServerConfig } from '../utils/mail-server-config.util.js';

/**
 * Only for infra/mail-inbound (our SMTP service). Not behind JWT — it carries
 * x-email-ingest-secret = EMAIL_INGEST_SECRET. Unset secret = these routes are off.
 */
@Controller('internal/email')
export class EmailInternalController {
  constructor(private readonly inbound: EmailInboundService) {}

  /** RCPT TO: is this one of our mailboxes? */
  @Get('recipient')
  async recipient(
    @Headers('x-email-ingest-secret') secret: string,
    @Query('address') address: string,
  ) {
    assertSecret(secret);
    return this.inbound.checkRecipient(address || '');
  }

  @Post('inbound')
  @HttpCode(200)
  async ingest(
    @Headers('x-email-ingest-secret') secret: string,
    @Body() body: InboundEmailPayload,
  ) {
    assertSecret(secret);
    return this.inbound.ingest(body);
  }
}

export function assertSecret(given: string | undefined) {
  const expected = mailServerConfig().ingestSecret;
  if (!expected)
    throw new ServiceUnavailableException('Email ingest is not configured');
  const a = createHash('sha256')
    .update(given || '')
    .digest();
  const b = createHash('sha256').update(expected).digest();
  if (!timingSafeEqual(a, b)) throw new UnauthorizedException();
}
