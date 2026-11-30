import {
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Param,
  UseGuards,
  Request,
} from '@nestjs/common';
import { TeamService } from './team.service.js';
import { InviteUserDto } from './dto/invite-user.dto.js';
import { PermissionsGuard } from '../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../core/auth/rbac/permissions.js';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';

import { AcceptInviteDto } from './dto/accept-invite.dto.js';

@Controller('team')
export class TeamController {
  constructor(private readonly teamService: TeamService) {}

  @Get()
  @UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
  // Any team member can usually see other team members
  listUsers(@Request() req: any) {
    const orgId = req.organizationId;
    return this.teamService.listUsers(orgId, {
      userId: req.user?.id,
      role: req.membership?.role ?? req.user?.role,
    });
  }

  @Post('invite')
  @UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
  @RequirePermissions(Permission.INVITE_USERS)
  inviteUser(@Request() req: any, @Body() inviteUserDto: InviteUserDto) {
    const orgId = req.organizationId;
    const userId = req.user.id;
    return this.teamService.inviteUser(orgId, userId, inviteUserDto);
  }

  @Patch(':id/role')
  @UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
  @RequirePermissions(Permission.MANAGE_TEAM)
  updateRole(
    @Request() req: any,
    @Param('id') id: string,
    @Body('role') role: string,
  ) {
    const orgId = req.organizationId;
    const userId = req.user.id;
    return this.teamService.updateRole(orgId, userId, id, role);
  }

  @Patch(':id/suspend')
  @UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
  @RequirePermissions(Permission.SUSPEND_USERS)
  suspendUser(@Request() req: any, @Param('id') id: string) {
    const orgId = req.organizationId;
    const userId = req.user.id;
    return this.teamService.suspendUser(orgId, userId, id);
  }

  @Get('activity')
  @UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
  @RequirePermissions(Permission.MANAGE_TEAM)
  listActivity(@Request() req: any) {
    const orgId = req.organizationId;
    return this.teamService.listActivityLogs(orgId);
  }

  @Get('invites/:token')
  // Public: the join page shows who invited them and prefills the name.
  getInvite(@Param('token') token: string) {
    return this.teamService.getInvite(token);
  }

  @Post('invites/accept')
  // Public endpoint
  acceptInvite(@Body() dto: AcceptInviteDto) {
    return this.teamService.acceptInvite(dto);
  }
}
