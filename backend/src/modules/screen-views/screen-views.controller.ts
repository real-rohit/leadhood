import { Body, Controller, Get, HttpCode, Post, Query, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import {
  OrganizationRoleGuard,
  type OrgAuthenticatedRequest,
} from '../../shared/auth/guards/organization-role.guard.js';
import { ScreenViewsService } from './screen-views.service.js';

function roleOf(req: OrgAuthenticatedRequest): string {
  const user = req.user as { isSuperAdmin?: boolean; role?: string } | undefined;
  if (user?.isSuperAdmin) return 'super_admin';
  return req.membership?.role ?? user?.role ?? 'agent';
}

/** App usage: which screens members open and for how long (route patterns only). */
@Controller('screen-views')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard)
export class ScreenViewsController {
  constructor(private readonly screenViews: ScreenViewsService) {}

  /** Body: { views: [{ route, shell: classic|desktop, startedAt, seconds }] }, up to 50 rows. */
  @Post()
  @HttpCode(200)
  record(@Req() req: OrgAuthenticatedRequest, @Body() body: unknown) {
    return this.screenViews.record(req.organizationId, req.user!.id, body);
  }

  /** Owner / admin: per-screen opens, time, members, desktop share, per-day opens. */
  @Get('summary')
  summary(
    @Req() req: OrgAuthenticatedRequest,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('role') role?: string,
    @Query('userId') userId?: string,
    @Query('shell') shell?: string,
  ) {
    return this.screenViews.summary(req.organizationId, roleOf(req), {
      from,
      to,
      role,
      userId,
      shell,
    });
  }
}
