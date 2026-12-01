import { Controller, ForbiddenException, Get, Query, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import {
  OrganizationRoleGuard,
  type OrgAuthenticatedRequest,
} from '../../shared/auth/guards/organization-role.guard.js';
import { PlatformAccessLogService } from './platform-access-log.service.js';

/** The org's own view: what Leadhood did in this organization (owner / admin). */
@Controller('platform-access-log')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard)
export class PlatformAccessController {
  constructor(private readonly log: PlatformAccessLogService) {}

  @Get()
  list(
    @Req() req: OrgAuthenticatedRequest,
    @Query('channel') channel?: string,
    @Query('before') before?: string,
    @Query('days') days?: string,
  ) {
    const user = req.user as { isSuperAdmin?: boolean } | undefined;
    const role = req.membership?.role ?? '';
    if (!user?.isSuperAdmin && role !== 'owner' && role !== 'admin') {
      throw new ForbiddenException('Only the owner or an admin can see Leadhood access.');
    }
    return this.log.list({
      organizationId: req.organizationId,
      channel,
      before,
      days: Number(days) || undefined,
    });
  }
}
