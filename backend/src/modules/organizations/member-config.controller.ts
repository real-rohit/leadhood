import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import { RequirePermissions } from '../../core/auth/rbac/permissions.decorator.js';
import { PermissionsGuard } from '../../core/auth/rbac/permissions.guard.js';
import { Permission } from '../../core/auth/rbac/permissions.js';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { type Actor, MemberConfigService } from './member-config.service.js';

function actorOf(req: any): Actor {
  return {
    organizationId: req.organizationId,
    userId: req.user?.id,
    role: req.membership?.role ?? req.user?.role,
    isSuperAdmin: Boolean(req.user?.isSuperAdmin),
  };
}

/**
 * Settings → Team: one member's whole setup (sections, upload access, what
 * the mobile app does), its preview, and reusable member templates. Same
 * permission as editing a member.
 */
@Controller('organizations')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_SETTINGS)
export class MemberConfigController {
  constructor(private readonly config: MemberConfigService) {}

  @Get('members/:userId/config')
  getMemberConfig(@Request() req: any, @Param('userId') userId: string) {
    return this.config.getMemberConfig(req.organizationId, userId);
  }

  @Put('members/:userId/config')
  saveMemberConfig(
    @Request() req: any,
    @Param('userId') userId: string,
    @Body() body: { config?: unknown },
  ) {
    return this.config.saveMemberConfig(actorOf(req), userId, body?.config ?? {});
  }

  /** Body: { config } = the unsaved draft. */
  @Post('members/:userId/app-preview')
  previewMember(
    @Request() req: any,
    @Param('userId') userId: string,
    @Body() body: { config?: unknown },
  ) {
    return this.config.previewMember(req.organizationId, userId, body?.config);
  }

  @Post('members/:userId/config/detach')
  detach(@Request() req: any, @Param('userId') userId: string) {
    return this.config.detach(actorOf(req), userId);
  }

  /** Body: { keys? } — default: every customised key. */
  @Post('members/:userId/config/reset')
  reset(
    @Request() req: any,
    @Param('userId') userId: string,
    @Body() body: { keys?: string[] },
  ) {
    return this.config.resetToTemplate(
      actorOf(req),
      userId,
      Array.isArray(body?.keys) ? body.keys : undefined,
    );
  }

  @Get('member-templates')
  listTemplates(@Request() req: any) {
    return this.config.listTemplates(req.organizationId);
  }

  /** Preview a template draft for a member of ?role= (default agent). */
  @Post('member-templates/preview')
  previewTemplate(@Body() body: { config?: unknown }, @Query('role') role?: string) {
    return this.config.previewTemplate(body?.config, role || 'agent');
  }

  @Get('member-templates/:id')
  getTemplate(@Request() req: any, @Param('id') id: string) {
    return this.config.getTemplate(req.organizationId, id);
  }

  /** Body: { name, description?, config?, fromUserId? (copy that member's setup) }. */
  @Post('member-templates')
  createTemplate(
    @Request() req: any,
    @Body()
    body: { name?: string; description?: string | null; config?: unknown; fromUserId?: string },
  ) {
    return this.config.createTemplate(actorOf(req), body ?? {});
  }

  @Put('member-templates/:id')
  updateTemplate(
    @Request() req: any,
    @Param('id') id: string,
    @Body() body: { name?: string; description?: string | null; config?: unknown },
  ) {
    return this.config.updateTemplate(actorOf(req), id, body ?? {});
  }

  @Delete('member-templates/:id')
  deleteTemplate(@Request() req: any, @Param('id') id: string) {
    return this.config.deleteTemplate(actorOf(req), id);
  }

  @Post('member-templates/:id/apply')
  applyTemplate(
    @Request() req: any,
    @Param('id') id: string,
    @Body() body: { userIds?: string[] },
  ) {
    return this.config.applyTemplate(
      actorOf(req),
      id,
      Array.isArray(body?.userIds) ? body.userIds : [],
    );
  }
}
