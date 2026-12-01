import { Body, Controller, Get, Put, Request, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../../shared/auth/guards/organization-role.guard.js';
import { SuperAdminGuard } from '../../../shared/auth/guards/super-admin.guard.js';
import { IsSuperAdmin } from '../../../shared/auth/decorators/is-super-admin.decorator.js';
import { PermissionsGuard } from '../../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../../core/auth/rbac/permissions.js';
import { CurrentUser } from '../../../shared/auth/decorators/current-user.decorator.js';
import { StudioVideoProviderRegistry } from '../providers/video-provider.registry.js';
import { StudioTiersService } from './studio-tiers.service.js';
import { TierVideoProvider } from './tier-video.provider.js';
import { TIER_PROVIDER_ID } from './studio-tiers.util.js';

const userIdOf = (req: any): string | null => req.user?.userId ?? req.user?.id ?? null;

/** Customer: the quality tiers this org can pick (no provider names, FR-07). */
@Controller('video-studio')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_MARKETING)
export class StudioTiersController {
  constructor(
    private readonly tiers: StudioTiersService,
    private readonly tierProvider: TierVideoProvider,
  ) {}

  /** [{ id, label, creditsPer5s, available }] */
  @Get('tiers')
  list(@CurrentUser('organizationId') orgId: string, @CurrentUser('id') userId: string) {
    return this.tiers.forOrg(orgId, (t) => this.tierProvider.modelAvailable(orgId, t.id, userId));
  }
}

/**
 * Super Admin → AI platform → Studio tiers (FR-21): tier editor, provider account status,
 * fallback rate per provider, studio usage per org (credits charged vs provider cost, margin).
 * SuperAdminGuard: a non-admin gets 403 even with the URL.
 */
@Controller('admin/ai-platform/studio-tiers')
@UseGuards(JwtAuthGuard, SuperAdminGuard)
@IsSuperAdmin()
export class AdminStudioTiersController {
  constructor(
    private readonly tiers: StudioTiersService,
    private readonly registry: StudioVideoProviderRegistry,
  ) {}

  /** Provider accounts as the platform sees them (the platform org view: keys set or not). */
  private async accounts(orgId: string | null) {
    const out: Array<{ id: string; label: string; available: boolean; reason: string | null }> = [];
    for (const id of this.registry.ids()) {
      if (id === TIER_PROVIDER_ID || id === 'mock') continue;
      const provider = this.registry.get(id);
      const reason = orgId
        ? await this.registry.unavailableReason(provider, orgId).catch(() => 'check failed')
        : null;
      out.push({ id, label: provider.label, available: orgId ? !reason : false, reason });
    }
    return out;
  }

  @Get()
  async view(@CurrentUser('organizationId') orgId: string | null) {
    return this.tiers.adminView(await this.accounts(orgId || null));
  }

  /** { tiers: [{ id, enabled?, creditsPer5s?, plans?, engines?: [{ provider, model, enabled }] }] } */
  @Put()
  async save(
    @Request() req: any,
    @CurrentUser('organizationId') orgId: string | null,
    @Body() body: Record<string, unknown>,
  ) {
    await this.tiers.saveConfig(body ?? {}, userIdOf(req));
    return this.tiers.adminView(await this.accounts(orgId || null));
  }
}
