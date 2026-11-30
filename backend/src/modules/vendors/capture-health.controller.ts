import { Body, Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../core/auth/rbac/permissions.js';
import { CurrentUser } from '../../shared/auth/decorators/current-user.decorator.js';
import { CaptureHealthService, type CaptureRunInput } from './capture-health.service.js';

/**
 * Leadhood Capture health: the extension reports its runs, the Web capture page shows the lights.
 * MCP: report_capture_run, get_capture_health, list_capture_runs.
 */
@Controller('capture')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_LEADS)
export class CaptureHealthController {
  constructor(private readonly health: CaptureHealthService) {}

  @Post('runs')
  report(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Body() body: CaptureRunInput,
  ) {
    return this.health.report(orgId, userId, body ?? ({} as CaptureRunInput));
  }

  @Get('health')
  getHealth(@CurrentUser('organizationId') orgId: string, @Query('days') days?: string) {
    return this.health.health(orgId, Math.min(90, Math.max(1, Number(days) || 30)));
  }

  @Get('runs')
  runs(@CurrentUser('organizationId') orgId: string, @Query('limit') limit?: string) {
    return this.health.runs(orgId, Number(limit) || 50);
  }
}
