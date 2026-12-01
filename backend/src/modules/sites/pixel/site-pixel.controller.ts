import { Body, Controller, Get, HttpCode, Patch, Post, Query, Req, Request, UseGuards } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { JwtAuthGuard } from '../../../shared/auth/guards/jwt-auth.guard.js';
import { SitePixelService, type PixelActor } from './site-pixel.service.js';
import type { PixelSettingsInput } from './site-pixel.util.js';

const actorOf = (req: any): PixelActor => ({
  organizationId: req.user.organizationId,
  userId: req.user.userId || req.user.id || req.user.sub || null,
  role: req.user.role,
});

/**
 * Meta pixel settings, health and the page check (package M5). Read: owner / admin / manager;
 * change: owner / admin (checked in SitePixelService, shared with MCP).
 */
@Controller('sites/pixel')
@UseGuards(JwtAuthGuard)
export class SitePixelController {
  constructor(private readonly pixel: SitePixelService) {}

  @Get()
  settings(@Request() req: any) {
    return this.pixel.getSettings(actorOf(req));
  }

  @Patch()
  update(@Request() req: any, @Body() body: PixelSettingsInput) {
    return this.pixel.updateSettings(actorOf(req), body);
  }

  @Get('health')
  health(@Request() req: any, @Query('hours') hours?: string) {
    return this.pixel.health(actorOf(req), hours ? Number(hours) : 24);
  }

  @Post('check')
  check(@Request() req: any) {
    return this.pixel.checkPages(actorOf(req));
  }
}

/** Visitor IP behind the reverse proxy (first X-Forwarded-For hop). */
function clientIp(req: FastifyRequest): string | null {
  const fwd = req.headers['x-forwarded-for'];
  const first = (Array.isArray(fwd) ? fwd[0] : fwd || '').split(',')[0].trim();
  return first || req.ip || null;
}

/** Unauthenticated: what a hosted page loads, and the page's event beacons (only sent after consent). */
@Controller('public/pixel')
export class PublicSitePixelController {
  constructor(private readonly pixel: SitePixelService) {}

  @Get('config')
  config(@Query('kind') kind: string, @Query('ref') ref: string) {
    return this.pixel.config(String(kind || ''), String(ref || ''));
  }

  @Post('events')
  @HttpCode(202)
  events(@Body() body: unknown, @Req() req: FastifyRequest) {
    const ua = req.headers['user-agent'];
    return this.pixel.ingest(body, { ip: clientIp(req), userAgent: typeof ua === 'string' ? ua : null });
  }
}
