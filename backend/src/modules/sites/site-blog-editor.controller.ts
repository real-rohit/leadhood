import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../core/auth/rbac/permissions.js';
import { CurrentUser } from '../../shared/auth/decorators/current-user.decorator.js';
import { SiteBlogEditorService } from './site-blog-editor.service.js';
import { SiteBlogHealthService } from './site-blog-health.service.js';
import { SiteBlogService } from './site-blog.service.js';

export class AuthorDto {
  @IsString() @IsOptional() @MaxLength(120) name?: string;
  @IsString() @IsOptional() @MaxLength(120) jobTitle?: string | null;
  @IsString() @IsOptional() @MaxLength(600) bio?: string | null;
  @IsUUID() @IsOptional() photoMaterialId?: string | null;
}

/** G10.3: authors, version history and link targets for the blog editor; G10.7: measuring. */
@Controller('sites/me/blog-editor')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_MARKETING)
export class SiteBlogEditorController {
  constructor(
    private readonly editor: SiteBlogEditorService,
    private readonly health: SiteBlogHealthService,
    private readonly blog: SiteBlogService,
  ) {}

  /** G11.2: older posts that should link to this one, with the sentence. */
  @Get('posts/:id/inbound-links')
  inboundLinks(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.blog.inboundSuggestions(orgId, id);
  }

  /** G11.2: adds the link in one older post (approved by the owner). */
  @Post('posts/:id/inbound-links/:fromId')
  addInboundLink(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('fromId', ParseUUIDPipe) fromId: string,
  ) {
    return this.blog.addInboundLink(orgId, id, fromId, userId ?? null);
  }

  /** G10.7: older posts that need work, and links in and out of every post. */
  @Get('health')
  blogHealth(@CurrentUser('organizationId') orgId: string) {
    return this.health.health(orgId);
  }

  /** G10.7: one post's Google numbers by week, results and links. */
  @Get('posts/:id/performance')
  performance(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.health.performance(orgId, id);
  }

  @Get('authors')
  authors(@CurrentUser('organizationId') orgId: string) {
    return this.editor.authors(orgId);
  }

  @Post('authors')
  createAuthor(
    @CurrentUser('organizationId') orgId: string,
    @Body() dto: AuthorDto,
  ) {
    return this.editor.createAuthor(orgId, dto);
  }

  @Patch('authors/:id')
  updateAuthor(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AuthorDto,
  ) {
    return this.editor.updateAuthor(orgId, id, dto);
  }

  @Delete('authors/:id')
  removeAuthor(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.editor.removeAuthor(orgId, id);
  }

  @Get('posts/:id/revisions')
  revisions(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.editor.revisions(orgId, id);
  }

  @Get('posts/:id/revisions/:revisionId')
  revision(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('revisionId', ParseUUIDPipe) revisionId: string,
  ) {
    return this.editor.revision(orgId, id, revisionId);
  }

  @Get('link-targets')
  linkTargets(
    @CurrentUser('organizationId') orgId: string,
    @Query('postId') postId?: string,
  ) {
    return this.editor.linkTargets(
      orgId,
      postId && /^[0-9a-f-]{36}$/i.test(postId) ? postId : undefined,
    );
  }

  @Get('products')
  products(@CurrentUser('organizationId') orgId: string) {
    return this.editor.productChoices(orgId);
  }
}
