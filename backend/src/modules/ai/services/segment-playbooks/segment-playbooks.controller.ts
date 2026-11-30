import {
  Body,
  Controller,
  Get,
  Param,
  Put,
  Request,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../../../core/auth/rbac/permissions.js';
import {
  SegmentPlaybooksService,
  type SegmentPlaybookInput,
} from './segment-playbooks.service.js';

/** Customer types (segments) and their playbooks — same guards/permission as the other AI config endpoints. */
@Controller('ai/segment-playbooks')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_WORKFLOWS)
export class SegmentPlaybooksController {
  constructor(private readonly playbooks: SegmentPlaybooksService) {}

  @Get()
  list(@Request() req: any) {
    return this.playbooks.list(req.organizationId);
  }

  @Put(':segmentId')
  upsert(
    @Request() req: any,
    @Param('segmentId') segmentId: string,
    @Body() body: SegmentPlaybookInput,
  ) {
    return this.playbooks.upsert(
      req.organizationId,
      segmentId,
      body || {},
      req.user?.id,
    );
  }
}
