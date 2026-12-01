import {
  Controller,
  Get,
  NotFoundException,
  Param,
  Req,
  Res,
} from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { MarketingLinksService } from './marketing-links.service.js';

/** Public: a tracked "chat on WhatsApp" link from a post. Counts the click and opens WhatsApp. */
@Controller('r')
export class MarketingLinksController {
  constructor(private readonly links: MarketingLinksService) {}

  @Get(':code')
  async open(
    @Param('code') code: string,
    @Req() req: FastifyRequest,
    @Res() res: FastifyReply,
  ) {
    const target = await this.links.click(code, {
      ip: req.ip,
      userAgent: req.headers['user-agent'] ?? null,
    });
    if (!target) throw new NotFoundException('This link is no longer active');
    return res.redirect(target, 302);
  }
}
