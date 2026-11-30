import {
  Controller,
  Get,
  Post,
  Patch,
  Put,
  Delete,
  Body,
  UseGuards,
  Request,
  Param,
  Query,
  BadRequestException,
} from '@nestjs/common';
import { OrganizationsService } from './organizations.service.js';
import { TaskLoadService } from './task-load.service.js';
import { EscalationRoutingService } from './escalation-routing.service.js';
import { OrgPhoneNumbersService } from './org-phone-numbers.service.js';
import { UpdateSettingsDto } from './dto/update-settings.dto.js';
import { redactOrgSettingsSecrets } from '../../shared/utils/org-settings-secrets.util.js';
import { ResetPasswordDto } from './dto/reset-password.dto.js';
import { ChangeRoleDto } from './dto/change-role.dto.js';
import { UpdateMemberDto, UpdateMyAppSettingsDto } from './dto/update-member.dto.js';
import { DeleteMemberDto } from './dto/delete-member.dto.js';
import { PermissionsGuard } from '../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../core/auth/rbac/permissions.decorator.js';
import { Permission, effectivePermissions } from '../../core/auth/rbac/permissions.js';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';

@Controller('organizations')
export class OrganizationsController {
  constructor(
    private readonly organizationsService: OrganizationsService,
    private readonly escalationRouting: EscalationRoutingService,
    private readonly orgPhoneNumbers: OrgPhoneNumbersService,
    private readonly taskLoad: TaskLoadService,
  ) {}

  @Get('settings')
  @UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
  async getSettings(@Request() req: any) {
    const orgId = req.organizationId;
    // AI / product API keys never go to the browser (masked hint + hasApiKey instead).
    return redactOrgSettingsSecrets(await this.organizationsService.getSettings(orgId));
  }

  @Patch('settings')
  @UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  async updateSettings(
    @Request() req: any,
    @Body() updateSettingsDto: UpdateSettingsDto,
  ) {
    const orgId = req.organizationId;
    return redactOrgSettingsSecrets(
      await this.organizationsService.updateSettings(orgId, updateSettingsDto, {
        source: 'web',
        userId: req.user?.userId ?? req.user?.id ?? req.user?.sub ?? null,
      }),
    );
  }

  /** Who is in the escalation pool right now: manual pool + today's callers (auto pool). */
  /** Settings → Organization Phone Numbers (team, connected WhatsApp, extra numbers). */
  @Get('phone-numbers')
  @UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  listPhoneNumbers(@Request() req: any) {
    return this.orgPhoneNumbers.list(req.organizationId);
  }

  /** Replace the extra organization numbers: { numbers: [{ phone, label? }] }. */
  @Put('phone-numbers')
  @UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  setPhoneNumbers(
    @Request() req: any,
    @Body() body: { numbers?: Array<{ phone?: unknown; label?: unknown }> },
  ) {
    return this.orgPhoneNumbers.setExtra(
      req.organizationId,
      body?.numbers ?? [],
      req.user?.id ?? null,
    );
  }

  /**
   * Hide the existing chats, leads and tasks of every current org number (team, connected
   * WhatsApp, extra). { dryRun: true } only counts.
   */
  @Post('phone-numbers/cleanup')
  @UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  cleanupPhoneNumbers(@Request() req: any, @Body() body: { dryRun?: unknown }) {
    return this.orgPhoneNumbers.cleanupExisting(
      req.organizationId,
      req.user?.id ?? null,
      body?.dryRun === true || body?.dryRun === 'true',
    );
  }

  /** Audit R8: daily task cap settings + today's load, overflow and fallback counts. */
  @Get('task-load')
  @UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  getTaskLoad(@Request() req: any) {
    return this.taskLoad.getTodayLoad(req.organizationId);
  }

  /** Org default cap / hours and per-member overrides; members merge by user id (null removes one). */
  @Patch('task-load')
  @UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  async updateTaskLoad(@Request() req: any, @Body() body: Record<string, unknown>) {
    try {
      await this.taskLoad.updateSettings(req.organizationId, body || {});
    } catch (err: any) {
      throw new BadRequestException(err?.message || 'Invalid task load settings');
    }
    return this.taskLoad.getTodayLoad(req.organizationId);
  }

  @Get('escalation-pool/today')
  @UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  async getTodayEscalationPool(@Request() req: any) {
    const [pool, queue] = await Promise.all([
      this.escalationRouting.getTodayPool(req.organizationId),
      this.escalationRouting.getSilentQueueStats(req.organizationId),
    ]);
    return {
      manual: pool.manual,
      auto: pool.auto,
      dayStart: pool.dayStart,
      settings: pool.autoPool,
      queued: queue.queued,
      openByAgent: queue.openByAgent,
    };
  }

  @Post('logo')
  @UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  uploadLogo(
    @Request() req: any,
    @Body()
    body: { fileName: string; mimeType: string; base64Data: string },
  ) {
    const orgId = req.organizationId;
    return this.organizationsService.uploadLogo(
      orgId,
      body.fileName || 'logo.png',
      body.mimeType || 'image/png',
      body.base64Data,
    );
  }

  @Get('members')
  @UseGuards(JwtAuthGuard, OrganizationRoleGuard)
  getMembers(@Request() req: any) {
    const orgId = req.organizationId;
    return this.organizationsService.getMembers(orgId, {
      userId: req.user?.id,
      role: req.membership?.role ?? req.user?.role,
    });
  }

  // Any org member can read the list of agents (id + name only). Used by the
  // default escalation agent to distribute leads to colleagues.
  @Get('assignable-agents')
  @UseGuards(JwtAuthGuard, OrganizationRoleGuard)
  getAssignableAgents(@Request() req: any) {
    const orgId = req.organizationId;
    return this.organizationsService.getAssignableAgents(orgId, {
      userId: req.user?.id,
      role: req.membership?.role ?? req.user?.role,
    });
  }

  @Get('members/:userId/whatsapp-instances')
  @UseGuards(JwtAuthGuard, OrganizationRoleGuard)
  getMemberWhatsappInstances(
    @Request() req: any,
    @Param('userId') userId: string,
  ) {
    const orgId = req.organizationId;
    return this.organizationsService.getMemberWhatsappInstances(
      orgId,
      {
        userId: req.user?.id,
        role: req.membership?.role ?? req.user?.role,
      },
      userId,
    );
  }

  /**
   * A member's own AI Agent switches (addendum B2): Sounds, Animations, Voice, the 7-day
   * "Fewer like this" quiet and "Skip prep today" — any role, own membership only.
   */
  @Patch('members/me')
  @UseGuards(JwtAuthGuard, OrganizationRoleGuard)
  updateMyAppSettings(@Request() req: any, @Body() body: UpdateMyAppSettingsDto) {
    return this.organizationsService.updateMyAppSettings(
      req.organizationId,
      req.user?.id,
      req.membership?.role ?? req.user?.role,
      body?.app,
    );
  }

  @Patch('members/:userId')
  @UseGuards(JwtAuthGuard, OrganizationRoleGuard)
  updateMember(
    @Request() req: any,
    @Param('userId') userId: string,
    @Body() updateDto: UpdateMemberDto,
  ) {
    const orgId = req.organizationId;
    const requesterRole = req.membership?.role ?? req.user?.role;
    const requesterUserId = req.user?.id;
    // Settings access (owner / admin) edits everything below; a manager may only set the AI Agent
    // schedule / quiet overrides of their own team (the service checks the set and the keys).
    const canManage =
      Boolean(req.user?.isSuperAdmin) ||
      requesterRole === 'owner' ||
      effectivePermissions(requesterRole, req.membership?.permissions).includes(Permission.MANAGE_SETTINGS);
    if (!canManage) {
      return this.organizationsService.updateMemberAsManager(
        orgId,
        { userId: requesterUserId, role: requesterRole },
        userId,
        updateDto as Record<string, unknown>,
      );
    }
    return this.organizationsService.updateMember(
      orgId,
      requesterRole,
      requesterUserId,
      userId,
      updateDto,
      Boolean(req.user?.isSuperAdmin),
    );
  }

  /** Block access to this org (data stays). Body: { reason? }. */
  @Post('members/:userId/block')
  @UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  blockMember(
    @Request() req: any,
    @Param('userId') userId: string,
    @Body() body: { reason?: string },
  ) {
    return this.organizationsService.blockMember(
      req.organizationId,
      req.membership?.role ?? req.user?.role,
      req.user?.id,
      userId,
      body?.reason,
    );
  }

  @Post('members/:userId/unblock')
  @UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  unblockMember(@Request() req: any, @Param('userId') userId: string) {
    return this.organizationsService.unblockMember(
      req.organizationId,
      req.membership?.role ?? req.user?.role,
      req.user?.id,
      userId,
    );
  }

  @Put('members/:userId/whatsapp-instances')
  @UseGuards(JwtAuthGuard, OrganizationRoleGuard)
  setMemberWhatsappInstances(
    @Request() req: any,
    @Param('userId') userId: string,
    @Body() body: { instanceIds?: string[] },
  ) {
    const orgId = req.organizationId;
    return this.organizationsService.setMemberWhatsappInstances(
      orgId,
      {
        userId: req.user?.id,
        role: req.membership?.role ?? req.user?.role,
      },
      userId,
      Array.isArray(body?.instanceIds) ? body.instanceIds : [],
    );
  }

  @Delete('members/:userId')
  @UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  deleteMember(
    @Request() req: any,
    @Param('userId') userId: string,
    @Query() query: DeleteMemberDto,
  ) {
    const orgId = req.organizationId;
    const requesterRole = req.membership?.role ?? req.user?.role;
    const requesterUserId = req.user?.id;
    return this.organizationsService.deleteMember(
      orgId,
      requesterRole,
      requesterUserId,
      userId,
      query.mode,
    );
  }

  @Patch('members/:userId/password')
  @UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  resetMemberPassword(
    @Request() req: any,
    @Param('userId') userId: string,
    @Body() dto: ResetPasswordDto,
  ) {
    const orgId = req.organizationId;
    const requesterRole = req.membership?.role ?? req.user?.role;
    return this.organizationsService.resetMemberPassword(
      orgId,
      requesterRole,
      userId,
      dto.password,
      Boolean(req.user?.isSuperAdmin),
    );
  }

  @Patch('members/:userId/role')
  @UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  changeMemberRole(
    @Request() req: any,
    @Param('userId') userId: string,
    @Body() dto: ChangeRoleDto,
  ) {
    const orgId = req.organizationId;
    const requesterRole = req.membership?.role ?? req.user?.role;
    const requesterUserId = req.user?.id;
    return this.organizationsService.changeMemberRole(
      orgId,
      requesterRole,
      requesterUserId,
      userId,
      dto.role,
    );
  }

  @Get('members/lookup')
  @UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  findUserByEmail(@Request() req: any, @Query('email') email: string) {
    return this.organizationsService.findUserByEmail(req.organizationId, email);
  }

  /** Quick add: many people from name + phone (designation / manager optional), one password. */
  @Post('members/bulk')
  @UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  bulkAddMembers(
    @Request() req: any,
    @Body()
    dto: {
      role?: string;
      password?: string;
      members: { name?: string; phone?: string; designation?: string | null; reportsToUserId?: string | null }[];
    },
  ) {
    return this.organizationsService.bulkAddMembers(req.organizationId, dto, {
      userId: req.user?.id,
      role: req.membership?.role ?? req.user?.role,
    });
  }

  @Post('members')
  @UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  addMember(
    @Request() req: any,
    @Body()
    dto: {
      name: string;
      email: string;
      password?: string;
      whatsappNumber?: string;
      role: any;
      reportsToUserId?: string | null;
    },
  ) {
    const orgId = req.organizationId;
    return this.organizationsService.addMember(orgId, dto, {
      userId: req.user?.id,
      role: req.membership?.role ?? req.user?.role,
    });
  }
}
