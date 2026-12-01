import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../core/auth/rbac/permissions.js';
import { CurrentUser } from '../../shared/auth/decorators/current-user.decorator.js';
import {
  SCHEMA_TYPES,
  SiteBlogService,
  type RevisionReason,
} from './site-blog.service.js';
import { SitesService } from './sites.service.js';
import { MAX_BODY_CHARS } from './site-blog.util.js';

export class PostDto {
  @IsString() @IsOptional() @MaxLength(200) title?: string;
  @IsString() @IsOptional() @MaxLength(120) slug?: string;
  @IsString() @IsOptional() @MaxLength(400) excerpt?: string | null;
  @IsString() @IsOptional() @MaxLength(MAX_BODY_CHARS) bodyHtml?: string;
  @IsObject() @IsOptional() bodyJson?: Record<string, unknown> | null;
  @IsUUID() @IsOptional() coverMaterialId?: string | null;
  @IsString() @IsOptional() @MaxLength(300) coverAlt?: string | null;
  // G10.2 SEO settings
  @IsString() @IsOptional() @MaxLength(100) focusKeyphrase?: string | null;
  @IsArray()
  @ArrayMaxSize(4)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  @IsOptional()
  relatedKeyphrases?: string[];
  @IsString() @IsOptional() @MaxLength(100) ogTitle?: string | null;
  @IsString() @IsOptional() @MaxLength(200) ogDescription?: string | null;
  @IsUUID() @IsOptional() ogImageMaterialId?: string | null;
  @IsString() @IsOptional() @MaxLength(500) canonical?: string | null;
  @IsBoolean() @IsOptional() noindex?: boolean;
  @IsBoolean() @IsOptional() nofollow?: boolean;
  @IsBoolean() @IsOptional() cornerstone?: boolean;
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @IsOptional()
  tags?: string[];
  @IsString() @IsOptional() @MaxLength(120) authorName?: string | null;
  @IsString() @IsOptional() @MaxLength(120) seoTitle?: string | null;
  @IsString() @IsOptional() @MaxLength(300) seoDescription?: string | null;
  @IsDateString() @IsOptional() plannedFor?: string | null;
  // G10.3
  @IsUUID() @IsOptional() authorId?: string | null;
  @IsString() @IsOptional() @MaxLength(60) category?: string | null;
  @IsBoolean() @IsOptional() showToc?: boolean;
  @IsIn([...SCHEMA_TYPES]) @IsOptional() schemaType?: SchemaType | null;
}

type SchemaType = (typeof SCHEMA_TYPES)[number];
const REASONS = ['autosave', 'save', 'restore'] as const;

export class PublishPostDto {
  /** Later than now = scheduled; empty = now. */
  @IsDateString() @IsOptional() at?: string | null;
}

/** G9.1: the blog of the business's Leadhood site, for whoever runs its marketing. */
@Controller('sites/me/posts')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_MARKETING)
export class SiteBlogController {
  constructor(
    private readonly blog: SiteBlogService,
    private readonly sites: SitesService,
  ) {}

  @Get()
  list(@CurrentUser('organizationId') orgId: string) {
    return this.blog.list(orgId);
  }

  @Get(':id')
  get(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.blog.get(orgId, id);
  }

  @Post()
  create(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: PostDto,
  ) {
    return this.blog.create(orgId, userId ?? null, dto);
  }

  @Patch(':id')
  update(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PostDto,
    /** G10.3: autosave (drafts only) or restore of an earlier version; else a save. */
    @Query('reason') reason?: string,
  ) {
    return this.blog.update(orgId, id, dto, {
      userId: userId ?? null,
      reason: (REASONS as readonly string[]).includes(reason ?? '')
        ? (reason as RevisionReason)
        : 'save',
    });
  }

  /** G10.5: the post as it will look, with the editor's unsaved changes (nothing is saved). */
  @Post(':id/preview')
  @HttpCode(200)
  preview(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PostDto,
  ) {
    return this.sites.previewBlogPost(orgId, id, dto);
  }

  /** G10.5: a 7-day link to show the post to someone before it is published. */
  @Post(':id/share-preview')
  @HttpCode(200)
  sharePreview(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.blog.sharePreview(orgId, id);
  }

  @Delete(':id/share-preview')
  stopSharing(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.blog.stopSharingPreview(orgId, id);
  }

  @Post(':id/publish')
  @HttpCode(200)
  publish(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PublishPostDto,
  ) {
    return this.blog.publish(orgId, id, dto.at ?? null, userId ?? null);
  }

  @Post(':id/unpublish')
  @HttpCode(200)
  unpublish(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.blog.unpublish(orgId, id);
  }

  @Delete(':id')
  remove(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.blog.remove(orgId, id);
  }
}
