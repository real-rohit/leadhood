import {
  Controller,
  Get,
  Put,
  Param,
  Body,
  UseGuards,
  Req,
} from '@nestjs/common';
import { ApprovalsService } from './approvals.service.js';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../core/auth/rbac/permissions.js';

@Controller('v1/approvals')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_WORKFLOWS)
export class ApprovalsController {
  constructor(private readonly approvalsService: ApprovalsService) {}

  @Get()
  async getPendingApprovals(@Req() req: any) {
    const orgId = req.user.organizationId;
    return this.approvalsService.getPendingApprovals(orgId);
  }

  @Put(':id/approve')
  async approveRequest(@Req() req: any, @Param('id') id: string) {
    const orgId = req.user.organizationId;
    const userId = req.user.id;
    return this.approvalsService.approveRequest(orgId, id, userId);
  }

  @Put(':id/reject')
  async rejectRequest(
    @Req() req: any,
    @Param('id') id: string,
    @Body() body: { reason?: string },
  ) {
    const orgId = req.user.organizationId;
    const userId = req.user.id;
    return this.approvalsService.rejectRequest(orgId, id, userId, body.reason);
  }

  @Put(':id/counter')
  async counterRequest(
    @Req() req: any,
    @Param('id') id: string,
    @Body() body: { newDiscountPercent: number; reason?: string },
  ) {
    const orgId = req.user.organizationId;
    const userId = req.user.id;
    return this.approvalsService.counterRequest(
      orgId,
      id,
      userId,
      body.newDiscountPercent,
      body.reason,
    );
  }
}
