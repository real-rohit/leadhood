import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { IsString, MaxLength } from 'class-validator';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../core/auth/rbac/permissions.js';
import { CurrentUser } from '../../shared/auth/decorators/current-user.decorator.js';
import { SiteRedirectsService } from './site-redirects.service.js';

export class RedirectDto {
  @IsString() @MaxLength(1000) fromPath!: string;
  @IsString() @MaxLength(1000) toPath!: string;
}

/** G9.4: the site's redirects and its not-found log, for whoever runs its marketing. */
@Controller('sites/me/redirects')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_MARKETING)
export class SiteRedirectsController {
  constructor(private readonly redirects: SiteRedirectsService) {}

  @Get()
  list(@CurrentUser('organizationId') orgId: string) {
    return this.redirects.list(orgId);
  }

  @Post()
  add(@CurrentUser('organizationId') orgId: string, @Body() dto: RedirectDto) {
    return this.redirects.add(orgId, dto.fromPath, dto.toPath);
  }

  @Delete('not-found/:id')
  dismiss(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.redirects.dismissNotFound(orgId, id);
  }

  @Delete(':id')
  remove(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.redirects.remove(orgId, id);
  }
}

/** Public: the site's server asks where a missing address goes (and it is logged if nowhere). */
@Controller('public/sites')
export class PublicRedirectsController {
  constructor(private readonly redirects: SiteRedirectsService) {}

  @Get(':subdomain/redirect')
  async resolve(
    @Param('subdomain') subdomain: string,
    @Query('path') path?: string,
  ) {
    return (
      (await this.redirects.resolve(subdomain, path || '/')) ?? { to: null }
    );
  }
}
