import { Body, Controller, Get, HttpCode, Param, Post, Req } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { PitchesService } from './pitches.service.js';

/** Visitor IP behind the reverse proxy (first X-Forwarded-For hop), for rate limits and view counts only. */
function clientIp(req: FastifyRequest): string {
  const fwd = req.headers['x-forwarded-for'];
  const first = (Array.isArray(fwd) ? fwd[0] : fwd || '').split(',')[0].trim();
  return first || req.ip || 'unknown';
}

/** Pitch links: no login, read-only, 404 unless the pitch is live. */
@Controller('pitches/public')
export class PublicPitchesController {
  constructor(private readonly service: PitchesService) {}

  @Get(':slug')
  view(@Param('slug') slug: string, @Req() req: FastifyRequest) {
    return this.service.publicView(slug, clientIp(req));
  }

  @Post(':slug/view')
  @HttpCode(200)
  recordView(@Param('slug') slug: string, @Req() req: FastifyRequest) {
    return this.service.recordView(slug, clientIp(req));
  }

  /** Reading beacon (time per section, scroll, clicks) for one visit. */
  @Post(':slug/track')
  @HttpCode(200)
  track(@Param('slug') slug: string, @Req() req: FastifyRequest, @Body() body: unknown) {
    return this.service.track(slug, clientIp(req), body);
  }
}
