import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { IsBoolean, IsString, MaxLength } from 'class-validator';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../core/auth/rbac/permissions.js';
import { CurrentUser } from '../../shared/auth/decorators/current-user.decorator.js';
import { SiteImportService } from './site-import.service.js';

export class StartSiteImportDto {
  @IsString()
  @MaxLength(500)
  url!: string;

  /** "This is my website, and I may use its text and photos." */
  @IsBoolean()
  consent!: boolean;
}

/**
 * G7.6: import the business's existing website into its Leadhood site. Seeing the last import
 * needs marketing access; checking ownership, importing and undoing are for the owner or an admin.
 */
@Controller('site-imports')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_MARKETING)
export class SiteImportController {
  constructor(private readonly imports: SiteImportService) {}

  @Get('latest')
  latest(@CurrentUser('organizationId') orgId: string) {
    return this.imports.latest(orgId);
  }

  @Get('ownership')
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  ownership(
    @CurrentUser('organizationId') orgId: string,
    @Query('url') url: string,
  ) {
    return this.imports.ownership(orgId, url ?? '');
  }

  @Post()
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  start(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: StartSiteImportDto,
  ) {
    return this.imports.start(orgId, userId, dto.url, dto.consent);
  }

  @Post(':id/undo')
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  undo(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.imports.undo(orgId, id);
  }
}
