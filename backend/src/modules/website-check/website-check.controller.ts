import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ArrayMaxSize,
  IsArray,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../core/auth/rbac/permissions.js';
import { CurrentUser } from '../../shared/auth/decorators/current-user.decorator.js';
import { WebsiteCheckService } from './website-check.service.js';
import { WebsiteFixService } from './website-fix.service.js';

export class StartWebsiteCheckDto {
  @IsString()
  @MaxLength(500)
  url!: string;

  @IsArray()
  @ArrayMaxSize(3)
  @IsString({ each: true })
  @MaxLength(500, { each: true })
  @IsOptional()
  competitors?: string[];
}

/** G7.1: check any website (the business's own, or a competitor's) against the CRM. */
@Controller('website-checks')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_MARKETING)
export class WebsiteCheckController {
  constructor(
    private readonly checks: WebsiteCheckService,
    private readonly fixes: WebsiteFixService,
  ) {}

  @Post()
  start(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: StartWebsiteCheckDto,
  ) {
    return this.checks.start(
      orgId,
      userId ?? null,
      dto.url,
      dto.competitors ?? [],
    );
  }

  @Get()
  list(@CurrentUser('organizationId') orgId: string) {
    return this.checks.list(orgId);
  }

  /** G12.5: the latest AI readiness of the business's own website. */
  @Get('ai')
  ai(@CurrentUser('organizationId') orgId: string) {
    return this.checks.aiStatus(orgId);
  }

  @Get(':id')
  get(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.checks.get(orgId, id);
  }

  /** G7.2: write the fixes for a finished check (titles, answers, schema, button). */
  @Post(':id/fixes')
  writeFixes(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.fixes.generate(orgId, id);
  }
}
