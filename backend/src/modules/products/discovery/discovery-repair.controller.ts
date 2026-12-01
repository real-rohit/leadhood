import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../../shared/auth/guards/jwt-auth.guard';
import { OrganizationRoleGuard } from '../../../shared/auth/guards/organization-role.guard';
import { PermissionsGuard } from '../../../core/auth/rbac/permissions.guard';
import { RequirePermissions } from '../../../core/auth/rbac/permissions.decorator';
import { Permission } from '../../../core/auth/rbac/permissions';
import { CurrentUser } from '../../../shared/auth/decorators/current-user.decorator';
import { DiscoveryRepairService } from './discovery-repair.service.js';

/** Discovery data repair (D0): report, re-embed run, dead-vector purge, colour tidy. Owner / admin. */
@Controller('products/discovery/repair')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
export class DiscoveryRepairController {
  constructor(private readonly repair: DiscoveryRepairService) {}

  @Get('report')
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  report(@CurrentUser('organizationId') orgId: string) {
    return this.repair.dataReport(orgId);
  }

  @Get('reembed/estimate')
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  estimate(@CurrentUser('organizationId') orgId: string) {
    return this.repair.estimateReembed(orgId);
  }

  @Get('reembed/runs')
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  runs(
    @CurrentUser('organizationId') orgId: string,
    @Query('limit') limit?: string,
  ) {
    return this.repair.listRuns(orgId, Number(limit) || 10);
  }

  @Get('reembed/runs/:id')
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  run(@CurrentUser('organizationId') orgId: string, @Param('id') id: string) {
    return this.repair.getRun(orgId, id);
  }

  @Post('reembed/start')
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  start(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() body: { confirm?: boolean; perMinute?: number },
  ) {
    return this.repair.startReembed(orgId, { userId, role }, body || {});
  }

  @Post('reembed/runs/:id/stop')
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  stop(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id') id: string,
  ) {
    return this.repair.stopReembed(orgId, { userId, role }, id);
  }

  @Post('reembed/runs/:id/resume')
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  resume(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id') id: string,
  ) {
    return this.repair.resumeReembed(orgId, { userId, role }, id);
  }

  @Post('purge-dead-vectors')
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  purge(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() body: { confirm?: boolean },
  ) {
    return this.repair.purgeDeadVectors(orgId, { userId, role }, body || {});
  }

  @Post('colours')
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  colours(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() body: { keep?: string; from?: string[]; confirm?: boolean },
  ) {
    return this.repair.fixColours(orgId, { userId, role }, body || {});
  }
}
