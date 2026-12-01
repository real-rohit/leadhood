import { Body, Controller, Delete, Get, Param, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../core/auth/rbac/permissions.js';
import { CurrentUser } from '../../shared/auth/decorators/current-user.decorator.js';
import { CaptureSourcesService, type ProposeRecipeInput } from './capture-sources.service.js';

/**
 * Recipes for other directory sites (Web capture page). MCP: list_capture_sources, save_capture_source,
 * delete_capture_source, test_capture_recipe, extract_capture_page, propose_capture_repair,
 * propose_capture_recipe.
 */
@Controller('capture/sources')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_LEADS)
export class CaptureSourcesController {
  constructor(private readonly sources: CaptureSourcesService) {}

  @Get()
  list(@CurrentUser('organizationId') orgId: string, @CurrentUser('role') role: string) {
    return this.sources.list(orgId, role);
  }

  @Post()
  save(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() body: { recipe: unknown; status?: string },
  ) {
    return this.sources.save(orgId, userId, role, body?.recipe, body?.status);
  }

  @Post('test')
  test(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('role') role: string,
    @Body() body: { key?: string; recipe?: unknown; url: string; detailUrls?: unknown[] },
  ) {
    return this.sources.test(orgId, role, body);
  }

  /** Write a recipe with AI from sample pages (owner, admin or manager); nothing is saved. */
  @Post('propose')
  propose(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() body: ProposeRecipeInput,
  ) {
    return this.sources.propose(orgId, userId, role, body ?? ({} as ProposeRecipeInput));
  }

  @Post('repair')
  repair(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('role') role: string,
    @Body() body: { key: string; url: string },
  ) {
    return this.sources.proposeRepair(orgId, role, body);
  }

  @Delete(':key')
  remove(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('role') role: string,
    @Param('key') key: string,
  ) {
    return this.sources.remove(orgId, role, key);
  }
}
