import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../core/auth/rbac/permissions.js';
import { CurrentUser } from '../../shared/auth/decorators/current-user.decorator.js';
import { SiteDomainService } from './site-domain.service.js';

export class SetSiteDomainDto {
  @IsString()
  @MaxLength(300)
  domain!: string;

  /** host: blog.company.com (the whole site); path: company.com/blog (the blog only). */
  @IsIn(['host', 'path'])
  @IsOptional()
  mode?: 'host' | 'path';
}

/** G11.6: the website on the business's own domain. Owner/admin change it. */
@Controller('sites/me/domain')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_MARKETING)
export class SiteDomainController {
  constructor(private readonly domains: SiteDomainService) {}

  @Get()
  get(@CurrentUser('organizationId') orgId: string) {
    return this.domains.status(orgId);
  }

  @Put()
  set(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('role') role: string,
    @Body() dto: SetSiteDomainDto,
  ) {
    return this.domains.set(orgId, dto.domain, role, dto.mode ?? 'host');
  }

  @Post('check')
  check(@CurrentUser('organizationId') orgId: string) {
    return this.domains.check(orgId);
  }

  @Delete()
  remove(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('role') role: string,
  ) {
    return this.domains.remove(orgId, role);
  }
}

/** Unauthenticated: the frontend's proxy and Traefik ask these. */
@Controller('public/sites')
export class PublicSiteDomainController {
  constructor(private readonly domains: SiteDomainService) {}

  /** Which site a host name serves (custom domains). */
  @Get('by-host')
  byHost(@Query('host') host: string) {
    return this.domains.byHost(host);
  }

  /** Traefik dynamic configuration (HTTP provider) for the businesses' own domains. */
  @Get('traefik-config')
  traefik(@Query('token') token?: string) {
    return this.domains.traefik(token);
  }

  /** The site's live own domain and its domain token (served as /ventaiq-domain.txt). */
  @Get(':subdomain/domain')
  domain(@Param('subdomain') subdomain: string) {
    return this.domains.publicDomain(subdomain);
  }
}
