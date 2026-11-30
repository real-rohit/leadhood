import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AdminService } from './admin.service.js';
import { OnboardOrganizationDto } from './dto/onboard-organization.dto.js';
import { ResetPasswordDto } from './dto/reset-password.dto.js';
import { UpdateSubscriptionDto } from './dto/update-subscription.dto.js';
import { UpdateMobileAppPolicyDto } from './dto/update-mobile-app-policy.dto.js';
import {
  CreateMobileAppReleaseUploadDto,
  UploadMobileAppReleaseDto,
} from './dto/upload-mobile-app-release.dto.js';
import { MobileAppReleaseService } from './mobile-app-release.service.js';
import { MemberMergeService } from './member-merge.service.js';
import { MergeMembersDto } from './dto/merge-members.dto.js';
import { AdminConsoleService } from './admin-console.service.js';
import { OrgModulesService } from './org-modules.service.js';
import { SetWorkspaceTypeDto, UpdateOrgModulesDto } from './dto/update-org-modules.dto.js';
import {
  AdminAddMemberDto,
  AdminChangeRoleDto,
  AdminUserStatusDto,
} from './dto/admin-console.dto.js';
import { PlatformSettingsService } from '../../core/database/platform-settings.service.js';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { SuperAdminGuard } from '../../shared/auth/guards/super-admin.guard.js';
import { IsSuperAdmin } from '../../shared/auth/decorators/is-super-admin.decorator.js';

@Controller('admin')
@UseGuards(JwtAuthGuard, SuperAdminGuard)
@IsSuperAdmin()
export class AdminController {
  constructor(
    private readonly adminService: AdminService,
    private readonly platformSettings: PlatformSettingsService,
    private readonly mobileRelease: MobileAppReleaseService,
    private readonly memberMerge: MemberMergeService,
    private readonly console: AdminConsoleService,
    private readonly orgModules: OrgModulesService,
  ) {}

  @Get('stats')
  async getStats() {
    return this.adminService.getStats();
  }

  @Get('overview')
  async overview() {
    return this.console.overview();
  }

  @Get('organizations')
  async organizations() {
    return this.console.listOrganizations();
  }

  @Get('organizations/:id')
  async organization(@Param('id') id: string) {
    return this.console.organizationDetail(id);
  }

  @Post('organizations/:id/members')
  async addMember(@Param('id') id: string, @Body() dto: AdminAddMemberDto) {
    return this.console.addMember(id, dto.email, dto.role);
  }

  @Patch('organizations/:id/members/:userId')
  async changeMemberRole(
    @Param('id') id: string,
    @Param('userId') userId: string,
    @Body() dto: AdminChangeRoleDto,
  ) {
    return this.console.changeRole(id, userId, dto.role);
  }

  @Delete('organizations/:id/members/:userId')
  async removeMember(@Param('id') id: string, @Param('userId') userId: string) {
    return this.console.removeMember(id, userId);
  }

  @Get('users')
  async users(
    @Query('q') q?: string,
    @Query('status') status?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    return this.console.listUsers({
      q,
      status,
      limit: Number(limit) || undefined,
      offset: Number(offset) || undefined,
    });
  }

  @Post('users/:id/status')
  async setUserStatus(
    @Param('id') id: string,
    @Body() dto: AdminUserStatusDto,
  ) {
    return this.console.setUserStatus(id, dto.status);
  }

  /** Module switches of an organization (Vastu Map, Product enquiries, Operations extras…). */
  @Get('organizations/:id/modules')
  async organizationModules(@Param('id', ParseUUIDPipe) id: string) {
    return this.orgModules.list(id);
  }

  @Patch('organizations/:id/modules')
  async updateOrganizationModules(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateOrgModulesDto) {
    return this.orgModules.update(id, dto.modules);
  }

  /** Workspace type (business / colony): module preset, AI and default pages. */
  @Patch('organizations/:id/workspace-type')
  async setWorkspaceType(@Param('id', ParseUUIDPipe) id: string, @Body() dto: SetWorkspaceTypeDto) {
    return this.orgModules.setWorkspaceType(id, dto.workspaceType);
  }

  @Post('organizations/onboard')
  async onboardOrganization(@Body() dto: OnboardOrganizationDto) {
    return this.adminService.onboardOrganization(dto);
  }

  @Post('organizations/:id/subscription')
  async updateSubscription(
    @Param('id') id: string,
    @Body() dto: UpdateSubscriptionDto,
  ) {
    return this.adminService.updateOrganizationSubscription(id, dto);
  }

  /** Merge dialog: who is in this org (the old login is one of them). */
  @Get('organizations/:id/members')
  async organizationMembers(@Param('id') id: string) {
    return this.memberMerge.listMembers(id);
  }

  /** Merge dialog: find the login to keep, in any org. */
  @Get('users/search')
  async searchUsers(@Query('q') q?: string) {
    return this.memberMerge.searchUsers(q || '');
  }

  /** Merge a person's duplicate login into the one they keep, inside one org. */
  @Post('organizations/:id/merge-members')
  async mergeMembers(
    @Param('id') id: string,
    @Body() dto: MergeMembersDto,
    @Req() req: { user: { id: string } },
  ) {
    return this.memberMerge.merge({ organizationId: id, ...dto }, req.user.id);
  }

  @Post('users/reset-password')
  async resetPassword(@Body() dto: ResetPasswordDto) {
    return this.adminService.resetOrganizationOwnerPassword(dto);
  }

  /** One app binary serves every org, so the working-build list is global. */
  @Get('mobile-app-policy')
  async getMobileAppPolicy(@Req() req: { user: { id: string; isSuperAdmin?: boolean } }) {
    return this.platformSettings.getMobileAppPolicyForSuperAdmin(req.user.id, req.user.isSuperAdmin === true);
  }

  @Put('mobile-app-policy')
  async updateMobileAppPolicy(
    @Req() req: { user: { id: string; isSuperAdmin?: boolean } },
    @Body() dto: UpdateMobileAppPolicyDto,
  ) {
    return this.platformSettings.setMobileAppPolicyForSuperAdmin(
      dto,
      req.user.id,
      req.user.isSuperAdmin === true,
    );
  }

  @Get('mobile-app-release')
  async getMobileAppRelease() {
    return { release: await this.platformSettings.getMobileAppRelease() };
  }

  /**
   * A 30-minute link that takes the APK as a raw PUT (same as the MCP tool
   * create_mobile_app_release_upload). CI uses it: base64 in JSON hits the body limit.
   */
  @Post('mobile-app-release/upload-link')
  async createMobileAppReleaseUpload(
    @Req() req: { user: { id: string } },
    @Body() dto: CreateMobileAppReleaseUploadDto,
  ) {
    return this.mobileRelease.createUploadLink(req.user.id, dto);
  }

  /** Publish a signed APK; phones on an older build are offered it in-app. */
  @Post('mobile-app-release')
  async uploadMobileAppRelease(
    @Req() req: { user: { id: string } },
    @Body() dto: UploadMobileAppReleaseDto,
  ) {
    const release = await this.mobileRelease.publish(
      Buffer.from(dto.fileData || '', 'base64'),
      dto,
      req.user.id,
    );
    return { release };
  }
}
