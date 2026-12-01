import { Body, Controller, Delete, Get, Post, Put, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../../core/auth/rbac/permissions.js';
import { CurrentUser } from '../../../shared/auth/decorators/current-user.decorator.js';
import { MetaBusinessConnectionService } from './meta-business-connection.service.js';
import {
  MetaBusinessAssetsDto,
  MetaBusinessDiscoverDto,
  MetaBusinessSaveDto,
} from './social-accounts.dto.js';

/**
 * The org's one Meta connection ("Connect Meta business"): status for marketers, changes for
 * the owner or an admin (checked in the service). No route ever returns a token.
 */
@Controller('social/meta/business')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_MARKETING)
export class MetaBusinessConnectionController {
  constructor(private readonly connection: MetaBusinessConnectionService) {}

  @Get()
  status(@CurrentUser('organizationId') orgId: string) {
    return this.connection.status(orgId);
  }

  @Post('discover')
  discover(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() dto: MetaBusinessDiscoverDto,
  ) {
    return this.connection.discover(
      orgId,
      { userId: userId ?? null, role },
      { code: dto.code, accessToken: dto.accessToken, whatsappSignup: dto.whatsappSignup ?? null },
    );
  }

  @Post('save')
  save(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() dto: MetaBusinessSaveDto,
  ) {
    return this.connection.save(orgId, { userId: userId ?? null, role }, dto.sessionId, {
      businessId: dto.businessId ?? null,
      pages: dto.pages ?? [],
      instagram: dto.instagram ?? [],
      adAccounts: dto.adAccounts ?? [],
      whatsappNumbers: dto.whatsappNumbers ?? [],
      catalogs: dto.catalogs ?? [],
      datasets: dto.datasets ?? [],
    });
  }

  @Put('assets')
  updateAssets(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() dto: MetaBusinessAssetsDto,
  ) {
    // Only the lists that were sent change (unset DTO fields stay undefined).
    return this.connection.updateAssets(orgId, { userId: userId ?? null, role }, {
      adAccounts: dto.adAccounts,
      catalogs: dto.catalogs,
      datasets: dto.datasets,
      removePages: dto.removePages,
      removeWhatsappAccounts: dto.removeWhatsappAccounts,
    });
  }

  @Post('check')
  check(@CurrentUser('organizationId') orgId: string, @CurrentUser('role') role: string) {
    return this.connection.check(orgId, { role });
  }

  @Delete()
  disconnect(@CurrentUser('organizationId') orgId: string, @CurrentUser('role') role: string) {
    return this.connection.disconnect(orgId, { role });
  }
}
