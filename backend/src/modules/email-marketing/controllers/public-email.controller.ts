import { Body, Controller, Get, HttpCode, Param, Post, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { EmailTrackingService } from '../services/email-tracking.service.js';
import { publicAppBase } from '../utils/email-delivery.util.js';

/** 1x1 transparent GIF. */
const PIXEL = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');

/**
 * Unauthenticated endpoints in campaign mails: open pixel, click redirect and unsubscribe
 * (RFC 8058 one-click POST, plus the JSON the public /unsubscribe page reads). Tokens are random
 * per recipient; clicks only redirect to links stored on the campaign (no open redirect).
 */
@Controller('public/email')
export class PublicEmailController {
  constructor(private readonly tracking: EmailTrackingService) {}

  @Get('o/:file')
  async open(@Param('file') file: string, @Req() req: FastifyRequest, @Res() reply: FastifyReply) {
    const token = file.replace(/\.gif$/i, '');
    await this.tracking.open(token, String(req.headers['user-agent'] || '')).catch(() => undefined);
    reply.header('Content-Type', 'image/gif');
    reply.header('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    return reply.send(PIXEL);
  }

  @Get('c/:token/:index')
  async click(@Param('token') token: string, @Param('index') index: string, @Res() reply: FastifyReply) {
    const url = await this.tracking.click(token, Number.parseInt(index, 10)).catch(() => null);
    return reply.redirect(url || publicAppBase(), 302);
  }

  /** A person opening the List-Unsubscribe URL in a browser lands on the confirm page. */
  @Get('u/:token')
  async unsubscribeGet(@Param('token') token: string, @Res() reply: FastifyReply) {
    return reply.redirect(this.tracking.unsubscribePageUrl(token), 302);
  }

  /** RFC 8058 one-click: the mail app POSTs `List-Unsubscribe=One-Click`; no confirmation. */
  @Post('u/:token')
  @HttpCode(200)
  async oneClick(@Param('token') token: string) {
    await this.tracking.unsubscribe(token, 'one_click');
    return { ok: true };
  }

  @Get('unsubscribe/:token')
  info(@Param('token') token: string) {
    return this.tracking.unsubscribeInfo(token);
  }

  @Post('unsubscribe/:token')
  @HttpCode(200)
  confirm(@Param('token') token: string, @Body() body: { reason?: string }) {
    return this.tracking.unsubscribe(token, 'unsubscribe_link', body?.reason ? String(body.reason).slice(0, 300) : undefined);
  }
}
