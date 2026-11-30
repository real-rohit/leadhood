import { Body, Controller, Get, Put, Request, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../../core/auth/rbac/permissions.js';
import { LeadFieldsService } from './lead-fields.service.js';

/** Lead Fields dictionary — AI Orchestration → Lead Fields. Read by any member, saved by config managers. */
@Controller('ai/lead-fields')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard)
export class LeadFieldsController {
  constructor(private readonly leadFields: LeadFieldsService) {}

  @Get()
  get(@Request() req: any) {
    return this.leadFields.get(req.organizationId);
  }

  @Put()
  @UseGuards(PermissionsGuard)
  @RequirePermissions(Permission.MANAGE_WORKFLOWS)
  save(@Request() req: any, @Body() body: { fields?: unknown }) {
    return this.leadFields.save(req.organizationId, body?.fields, req.user?.id);
  }
}
