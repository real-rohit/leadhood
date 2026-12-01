import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import {
  IsBoolean,
  IsDateString,
  IsIn,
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
import { BlogPublishService } from './blog-publish.service.js';
import { BlogImportService } from './blog-import.service.js';

export class PublishEverywhereDto {
  /** Later than now = scheduled; empty = now. */
  @IsDateString() @IsOptional() at?: string | null;
  @IsBoolean() @IsOptional() website?: boolean;
  @IsIn(['draft', 'publish']) @IsOptional() websiteMode?: 'draft' | 'publish';
  @IsBoolean() @IsOptional() social?: boolean;
}

export class UnpublishEverywhereDto {
  @IsBoolean() @IsOptional() website?: boolean;
}

export class PublishingSettingsDto {
  @IsIn(['website', 'ventaiq']) @IsOptional() mainAddress?:
    'website' | 'ventaiq';
  @IsIn(['draft', 'publish']) @IsOptional() websiteMode?: 'draft' | 'publish';
  @IsBoolean() @IsOptional() redirectToWebsite?: boolean;
  @IsString() @IsOptional() @MaxLength(500) webhookUrl?: string | null;
  @IsBoolean() @IsOptional() newSecret?: boolean;
}

/** G11.4: one publish for every destination, and the business's publishing settings. */
@Controller('sites/me')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_MARKETING)
export class BlogPublishController {
  constructor(
    private readonly publish: BlogPublishService,
    private readonly imports: BlogImportService,
  ) {}

  /** G11.5: how bringing in the website's existing posts went (null = never run). */
  @Get('blog-import')
  importStatus(@CurrentUser('organizationId') orgId: string) {
    return this.imports.status(orgId);
  }

  /** G11.5: bring in the posts already on the connected WordPress / Shopify site. */
  @Post('blog-import')
  @HttpCode(202)
  importStart(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.imports.start(orgId, userId);
  }

  @Get('blog-publishing')
  settings(@CurrentUser('organizationId') orgId: string) {
    return this.publish.settings(orgId);
  }

  @Put('blog-publishing')
  updateSettings(
    @CurrentUser('organizationId') orgId: string,
    @Body() dto: PublishingSettingsDto,
  ) {
    return this.publish.updateSettings(orgId, dto);
  }

  @Post('blog-publishing/test-webhook')
  @HttpCode(200)
  testWebhook(@CurrentUser('organizationId') orgId: string) {
    return this.publish.testWebhook(orgId);
  }

  @Post('posts/:id/publish-everywhere')
  @HttpCode(200)
  publishEverywhere(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PublishEverywhereDto,
  ) {
    return this.publish.publishEverywhere(
      orgId,
      id,
      { userId: userId ?? null, role },
      dto,
    );
  }

  @Post('posts/:id/update-everywhere')
  @HttpCode(200)
  updateEverywhere(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.publish.updateEverywhere(orgId, id);
  }

  @Post('posts/:id/unpublish-everywhere')
  @HttpCode(200)
  unpublishEverywhere(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UnpublishEverywhereDto,
  ) {
    return this.publish.unpublishEverywhere(orgId, id, dto);
  }
}
