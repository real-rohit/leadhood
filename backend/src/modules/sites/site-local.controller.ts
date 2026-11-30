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
  UseGuards,
} from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../core/auth/rbac/permissions.js';
import { CurrentUser } from '../../shared/auth/decorators/current-user.decorator.js';
import { SiteLocalService } from './site-local.service.js';

export class CitiesDto {
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(80, { each: true })
  cities!: string[];
}

export class CreateLocalDto {
  @IsString() @MaxLength(80) city!: string;
  @IsUUID() @IsOptional() productId?: string | null;
}

export class LocalFaqDto {
  @IsString() @MaxLength(200) q!: string;
  @IsString() @MaxLength(1000) a!: string;
}

export class UpdateLocalDto {
  @IsString() @IsOptional() @MaxLength(160) title?: string;
  @IsString() @IsOptional() @MaxLength(4000) intro?: string;
  @IsString() @IsOptional() @MaxLength(4000) localWork?: string;
  @IsString() @IsOptional() @MaxLength(1500) deliveryNote?: string;
  @IsArray()
  @ArrayMaxSize(8)
  @ValidateNested({ each: true })
  @Type(() => LocalFaqDto)
  @IsOptional()
  faqs?: LocalFaqDto[];
}

/** G9.5: the cities a business serves and their local pages. */
@Controller('sites/me/local')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_MARKETING)
export class SiteLocalController {
  constructor(private readonly local: SiteLocalService) {}

  @Get()
  list(@CurrentUser('organizationId') orgId: string) {
    return this.local.list(orgId);
  }

  @Put('cities')
  cities(@CurrentUser('organizationId') orgId: string, @Body() dto: CitiesDto) {
    return this.local.setCities(orgId, dto.cities);
  }

  @Post('pages')
  create(
    @CurrentUser('organizationId') orgId: string,
    @Body() dto: CreateLocalDto,
  ) {
    return this.local.create(orgId, dto);
  }

  @Get('pages/:id')
  get(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.local.get(orgId, id);
  }

  @Patch('pages/:id')
  update(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateLocalDto,
  ) {
    return this.local.update(orgId, id, dto);
  }

  @Post('pages/:id/publish')
  publish(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.local.publish(orgId, userId ?? null, id);
  }

  @Post('pages/:id/unpublish')
  unpublish(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.local.unpublish(orgId, id);
  }

  @Delete('pages/:id')
  remove(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.local.remove(orgId, id);
  }
}
