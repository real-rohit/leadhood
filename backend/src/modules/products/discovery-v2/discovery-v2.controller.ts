import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Patch,
  Post,
  Request,
  UseGuards,
} from '@nestjs/common';
import { PermissionsGuard } from '../../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../../core/auth/rbac/permissions.decorator.js';
import {
  hasEffectivePermission,
  Permission,
} from '../../../core/auth/rbac/permissions.js';
import { JwtAuthGuard } from '../../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../../shared/auth/guards/organization-role.guard.js';
import { CatalogIndexService } from './catalog-index.service.js';
import {
  TestDiscoveryV2Dto,
  UpdateDiscoveryV2SettingsDto,
} from './discovery-v2.dto.js';
import { DiscoveryV2Service } from './discovery-v2.service.js';
import { testInput } from './discovery-v2-test.util.js';

/** Engine v2 changes what customers are shown: owner / admin (or a member granted Manage settings). */
export function assertCanChangeDiscoveryV2(role: string, granted: unknown) {
  if (role === 'owner' || role === 'admin' || role === 'super_admin') return;
  if (hasEffectivePermission(role, granted, Permission.MANAGE_SETTINGS)) return;
  throw new ForbiddenException(
    'Only the owner or an admin can change product search engine v2 settings.',
  );
}

/**
 * Discovery engine v2 (D3): settings, the owner's "test a request" box and the catalog index.
 * Reading needs READ_PRODUCTS; changing settings owner / admin / Manage settings.
 */
@Controller('products/discovery-v2')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.READ_PRODUCTS)
export class DiscoveryV2Controller {
  constructor(
    private readonly engine: DiscoveryV2Service,
    private readonly index: CatalogIndexService,
  ) {}

  @Get('settings')
  settings(@Request() req: any) {
    return this.engine.getSettings(req.organizationId);
  }

  @Patch('settings')
  async update(
    @Request() req: any,
    @Body() body: UpdateDiscoveryV2SettingsDto,
  ) {
    assertCanChangeDiscoveryV2(
      String(req?.membership?.role || req?.user?.role || ''),
      req?.membership?.permissions,
    );
    const next = await this.engine.updateSettings(req.organizationId, body);
    this.index.invalidate(req.organizationId);
    return next;
  }

  /** Runs one request through engine v2 like the AI would (nothing is sent, the search is not logged). */
  @Post('test')
  test(@Request() req: any, @Body() body: TestDiscoveryV2Dto) {
    return this.engine.search(testInput(req.organizationId, body));
  }

  @Get('catalog-index')
  catalogIndex(@Request() req: any) {
    return this.index.getForPrompt(req.organizationId, { force: true });
  }
}
