import { Body, Controller, Get, HttpCode, Ip, Post, Put, Query, Request, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import type { DeskActor } from '../tenants/tenants.service.js';
import { SiteAnalyticsService } from './site-analytics.service.js';
import type { RawSiteBatch } from './site-analytics.util.js';

function actorOf(req: any): DeskActor {
  return {
    userId: req.user?.userId ?? req.user?.id,
    organizationId: req.organizationId ?? null,
    role: req.membership?.role ?? req.user?.role ?? null,
    isSuperAdmin: req.user?.isSuperAdmin === true,
  };
}

/** The website tracker (no login): batched, rate-limited, anonymous events. */
@Controller('public/site-events')
export class PublicSiteEventsController {
  constructor(private readonly analytics: SiteAnalyticsService) {}

  @Post()
  @HttpCode(200)
  ingest(@Body() body: RawSiteBatch | string, @Ip() ip: string) {
    // navigator.sendBeacon sends text/plain: parse it here.
    let batch: RawSiteBatch = {};
    if (typeof body === 'string') {
      try {
        batch = JSON.parse(body.slice(0, 64_000)) as RawSiteBatch;
      } catch {
        batch = {};
      }
    } else if (body && typeof body === 'object') {
      batch = body;
    }
    return this.analytics.ingest(batch, ip);
  }
}

/** Leadhood workspace → Website analytics (owners / admins of the Leadhood workspace, super admins). */
@Controller('site-analytics')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard)
export class SiteAnalyticsController {
  constructor(private readonly analytics: SiteAnalyticsService) {}

  @Get('access')
  async access(@Request() req: any) {
    return { allowed: await this.analytics.canRead(actorOf(req)) };
  }

  @Get()
  stats(@Request() req: any, @Query('days') days?: string) {
    return this.analytics.stats(actorOf(req), days);
  }

  /** { enabled: boolean } */
  @Put('settings')
  saveSettings(@Request() req: any, @Body() body: { enabled?: unknown }) {
    return this.analytics.saveSettings(actorOf(req), body ?? {});
  }
}
