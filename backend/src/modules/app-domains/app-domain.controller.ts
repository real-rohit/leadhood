import {
  Body,
  Controller,
  Delete,
  Get,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { IsOptional, IsString, MaxLength, ValidateIf } from 'class-validator';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../core/auth/rbac/permissions.js';
import { CurrentUser } from '../../shared/auth/decorators/current-user.decorator.js';
import { AppDomainService } from './app-domain.service.js';

/** Branding of Leadhood on its own domain. null or '' clears a field. */
export class AppBrandDto {
  @ValidateIf((_o, v) => v !== null)
  @IsOptional()
  @IsString()
  @MaxLength(60)
  name?: string | null;

  @ValidateIf((_o, v) => v !== null)
  @IsOptional()
  @IsString()
  @MaxLength(16)
  primaryColor?: string | null;

  @ValidateIf((_o, v) => v !== null)
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  logoUrl?: string | null;

  @ValidateIf((_o, v) => v !== null)
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  faviconUrl?: string | null;
}

export class SetAppDomainDto extends AppBrandDto {
  @IsString()
  @MaxLength(300)
  domain!: string;
}

const brandOf = (dto: AppBrandDto) => ({
  name: dto.name,
  primaryColor: dto.primaryColor,
  logoUrl: dto.logoUrl,
  faviconUrl: dto.faviconUrl,
});

/** Settings → App domain: Leadhood on the business's own domain. Owner/admin change it. */
@Controller('organizations/me/app-domain')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_SETTINGS)
export class AppDomainController {
  constructor(private readonly domains: AppDomainService) {}

  @Get()
  get(@CurrentUser('organizationId') orgId: string) {
    return this.domains.status(orgId);
  }

  @Put()
  set(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('role') role: string,
    @Body() dto: SetAppDomainDto,
  ) {
    return this.domains.set(orgId, dto.domain, role, brandOf(dto));
  }

  @Patch('brand')
  brand(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('role') role: string,
    @Body() dto: AppBrandDto,
  ) {
    return this.domains.setBrand(orgId, role, brandOf(dto));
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

/** Unauthenticated: the frontend's proxy and login page ask which org a host is. */
@Controller('public/app-domains')
export class PublicAppDomainController {
  constructor(private readonly domains: AppDomainService) {}

  /** Branding (name, logo, colour, favicon) of an app domain, plus its verify token. */
  @Get('by-host')
  byHost(@Query('host') host: string) {
    return this.domains.byHost(host);
  }
}
