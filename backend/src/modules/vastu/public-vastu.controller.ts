import { Controller, Get, Param, Req } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { VastuService } from './vastu.service.js';

/** Visitor IP behind the reverse proxy (first X-Forwarded-For hop), for rate limits only. */
function clientIp(req: FastifyRequest): string {
  const fwd = req.headers['x-forwarded-for'];
  const first = (Array.isArray(fwd) ? fwd[0] : fwd || '').split(',')[0].trim();
  return first || req.ip || 'unknown';
}

/** Share links of Vastu projects: no login, read-only, 404 unless the link is live. */
@Controller('vastu/public')
export class PublicVastuController {
  constructor(private readonly service: VastuService) {}

  @Get(':token')
  view(@Param('token') token: string, @Req() req: FastifyRequest) {
    return this.service.publicView(token, clientIp(req));
  }
}
