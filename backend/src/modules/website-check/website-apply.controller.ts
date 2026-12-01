import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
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
import { WebsiteApplyService } from './website-apply.service.js';
import { BlogExportService } from './blog-export.service.js';
import { BloggerOAuthService } from './blogger-oauth.service.js';

export class BloggerBlogDto {
  @IsString()
  @MaxLength(40)
  blogId!: string;
}

export class WebflowTokenDto {
  @IsString()
  @MaxLength(200)
  token!: string;
}

export class ConnectWebsiteDto {
  @IsIn(['wordpress', 'shopify', 'ghost', 'webflow'])
  platform!: 'wordpress' | 'shopify' | 'ghost' | 'webflow';

  @IsString()
  @MaxLength(64)
  @IsOptional()
  collectionId?: string;

  @IsString()
  @MaxLength(500)
  @IsOptional()
  siteUrl?: string;

  @IsString()
  @MaxLength(200)
  @IsOptional()
  username?: string;

  @IsString()
  @MaxLength(200)
  @IsOptional()
  password?: string;

  @IsString()
  @MaxLength(200)
  @IsOptional()
  shop?: string;

  @IsString()
  @MaxLength(300)
  @IsOptional()
  token?: string;
}

export class ApplyWebsiteChangesDto {
  @IsArray()
  @ArrayMaxSize(100)
  @IsUUID('all', { each: true })
  ids!: string[];
}

/**
 * G7.3: connect the business's own WordPress or Shopify site and make the fixes there. Seeing
 * and preparing changes needs marketing access; connecting, applying and undoing are for the
 * owner or an admin.
 */
@Controller()
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_MARKETING)
export class WebsiteApplyController {
  constructor(
    private readonly apply: WebsiteApplyService,
    private readonly blogExport: BlogExportService,
    private readonly blogger: BloggerOAuthService,
  ) {}

  /** G9.7: a blog post saved as a draft on the business's own WordPress or Shopify site. */
  @Post('website-connection/blog-drafts/:postId')
  sendBlogDraft(
    @CurrentUser('organizationId') orgId: string,
    @Param('postId', ParseUUIDPipe) postId: string,
  ) {
    return this.blogExport.send(orgId, postId);
  }

  /** G10.6: whether the copy on the business's site is still there and published. */
  @Get('website-connection/blog-drafts/:postId')
  blogDraftStatus(
    @CurrentUser('organizationId') orgId: string,
    @Param('postId', ParseUUIDPipe) postId: string,
  ) {
    return this.blogExport.status(orgId, postId);
  }

  @Get('website-connection')
  connection(@CurrentUser('organizationId') orgId: string) {
    return this.apply.connection(orgId);
  }

  @Put('website-connection')
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  connect(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: ConnectWebsiteDto,
  ) {
    return this.apply.connect(orgId, userId, dto);
  }

  /** G11.5: Google sign-in for Blogger (the browser goes there, then back to the blog). */
  @Get('website-connection/blogger/connect-url')
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  bloggerConnectUrl(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.blogger.connectUrl(orgId, userId);
  }

  /** G11.5: post on another of the Google account's blogs. */
  @Post('website-connection/blogger/blog')
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  bloggerPick(
    @CurrentUser('organizationId') orgId: string,
    @Body() dto: BloggerBlogDto,
  ) {
    return this.blogger.pickBlog(orgId, dto.blogId);
  }

  /** G11.5: a Webflow token's site and CMS collections, to pick the blog collection. */
  @Post('website-connection/webflow-collections')
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  webflowCollections(@Body() dto: WebflowTokenDto) {
    return this.apply.webflowCollections(dto.token);
  }

  /** G11.5: logs in again with the saved login and says whether it still works. */
  @Post('website-connection/test')
  test(@CurrentUser('organizationId') orgId: string) {
    return this.apply.test(orgId);
  }

  @Delete('website-connection')
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  disconnect(@CurrentUser('organizationId') orgId: string) {
    return this.apply.disconnect(orgId);
  }

  @Get('website-checks/:id/changes')
  list(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.apply.list(orgId, id);
  }

  @Post('website-checks/:id/changes')
  prepare(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.apply.prepare(orgId, id);
  }

  @Post('website-changes/apply')
  @HttpCode(200)
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  applyChanges(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: ApplyWebsiteChangesDto,
  ) {
    return this.apply.apply(orgId, userId, dto.ids);
  }

  @Post('website-changes/:id/undo')
  @HttpCode(200)
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  undo(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.apply.undo(orgId, userId, id);
  }
}

/** G11.5: where Google sends the browser after the Blogger sign-in (the state says who it is). */
@Controller('blogger/oauth')
export class BloggerCallbackController {
  constructor(private readonly blogger: BloggerOAuthService) {}

  @Get('callback')
  async callback(
    @Query() query: { code?: string; state?: string; error?: string },
    @Res() res: FastifyReply,
  ) {
    const str = (v: unknown) => (typeof v === 'string' ? v : undefined);
    const url = await this.blogger.handleCallback({
      code: str(query.code),
      state: str(query.state),
      error: str(query.error),
    });
    return res.redirect(url, 302);
  }
}
