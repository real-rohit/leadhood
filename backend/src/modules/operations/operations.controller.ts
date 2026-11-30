import { Body, Controller, Get, Post, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../core/auth/rbac/permissions.js';
import { OperationsService } from './operations.service.js';
import { OpsFactoryTodayService } from './today/factory-today.service.js';

@Controller('operations')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
export class OperationsController {
  constructor(
    private readonly operationsService: OperationsService,
    private readonly factoryToday: OpsFactoryTodayService,
  ) {}

  @Post('media/upload')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  uploadMedia(
    @Req() req: any,
    @Body()
    body: {
      fileName?: string;
      mimeType?: string;
      fileData?: string;
      contextId?: string;
    },
  ) {
    return this.operationsService.uploadOpsMedia(req.user.organizationId, body);
  }

  @Get('flow-flags')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  flowFlags(@Req() req: any) {
    return this.operationsService.getFlowFlags(req.user.organizationId);
  }

  /** Desktop "Factory today": slips due / late / blocked today and low stock (counts only, read only). */
  @Get('factory-today')
  @RequirePermissions(Permission.VIEW_OPERATIONS)
  factoryTodaySummary(@Req() req: any) {
    return this.factoryToday.today(
      req.user.organizationId,
      req.user.userId ?? req.user.id,
      req.user.role,
    );
  }
}
