import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Request, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { SuperAdminGuard } from '../../shared/auth/guards/super-admin.guard.js';
import { IsSuperAdmin } from '../../shared/auth/decorators/is-super-admin.decorator.js';
import { McpDashboardLiveUpgradeService, type LiveUpgradeOptions } from './mcp-dashboard-live-upgrade.service.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Options from a request body, typed and bounded (the service clamps limit / concurrency). */
export function liveUpgradeOptions(body: Record<string, unknown> | undefined): LiveUpgradeOptions {
  const b = body ?? {};
  const org = typeof b.organizationId === 'string' && UUID.test(b.organizationId) ? b.organizationId : undefined;
  const ids = Array.isArray(b.dashboardIds) ? b.dashboardIds.filter((x): x is string => typeof x === 'string' && UUID.test(x)) : undefined;
  return {
    organizationId: org,
    dashboardIds: ids?.length ? ids : undefined,
    limit: typeof b.limit === 'number' ? b.limit : undefined,
    concurrency: typeof b.concurrency === 'number' ? b.concurrency : undefined,
    force: b.force === true,
  };
}

/**
 * Super Admin: make existing custom dashboards live (SDK v2). Dry-run first:
 *   POST /api/admin/custom-dashboards/live-upgrade/dry-run  { organizationId?, dashboardIds?, limit? }
 *   POST /api/admin/custom-dashboards/live-upgrade/run      { organizationId?, dashboardIds?, limit?, concurrency?, force? }
 *   GET  /api/admin/custom-dashboards/live-upgrade/:jobId
 * Same as the MCP tool upgrade_custom_dashboards_live.
 */
@Controller('admin/custom-dashboards/live-upgrade')
@UseGuards(JwtAuthGuard, SuperAdminGuard)
@IsSuperAdmin()
export class McpDashboardLiveUpgradeController {
  constructor(private readonly upgrade: McpDashboardLiveUpgradeService) {}

  @Post('dry-run')
  @HttpCode(200)
  dryRun(@Body() body: Record<string, unknown>) {
    return this.upgrade.dryRun(liveUpgradeOptions(body));
  }

  @Post('run')
  @HttpCode(202)
  run(@Request() req: { user?: { id?: string; userId?: string } }, @Body() body: Record<string, unknown>) {
    return this.upgrade.start(liveUpgradeOptions(body), req.user?.id ?? req.user?.userId ?? null);
  }

  @Get(':jobId')
  status(@Param('jobId', ParseUUIDPipe) jobId: string) {
    return this.upgrade.status(jobId);
  }
}
