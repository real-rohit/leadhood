import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { IsIn, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../core/auth/rbac/permissions.js';
import { CurrentUser } from '../../shared/auth/decorators/current-user.decorator.js';
import { SiteBlogAssistService } from './site-blog-assist.service.js';
import { ASSIST_ACTIONS, type AssistAction } from './site-blog-assist.util.js';
import { BLOG_LANGUAGES } from './site-blog-ai.util.js';

export class AssistDto {
  @IsIn(ASSIST_ACTIONS) action!: AssistAction;
  @IsString() @IsOptional() @MaxLength(8000) text?: string;
  @IsString() @IsOptional() @MaxLength(200) title?: string;
  @IsString() @IsOptional() @MaxLength(30000) body?: string;
  @IsString() @IsOptional() @MaxLength(100) focusKeyphrase?: string;
  @IsIn(BLOG_LANGUAGES) @IsOptional() language?: string;
  @IsString() @IsOptional() @MaxLength(300) instruction?: string;
}

export class AltTextDto {
  @IsUUID() materialId!: string;
  @IsString() @IsOptional() @MaxLength(200) title?: string;
  @IsString() @IsOptional() @MaxLength(100) focusKeyphrase?: string;
}

export class LinkSuggestDto {
  @IsString() @MaxLength(30000) text!: string;
}

/** G10.4: the writing assistant in the blog editor (results only; nothing is saved). */
@Controller('sites/me/blog-assist')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_MARKETING)
export class SiteBlogAssistController {
  constructor(private readonly assist: SiteBlogAssistService) {}

  @Get('usage')
  usage(@CurrentUser('organizationId') orgId: string) {
    return this.assist.usage(orgId);
  }

  @Post()
  @HttpCode(200)
  run(@CurrentUser('organizationId') orgId: string, @Body() dto: AssistDto) {
    return this.assist.assist(orgId, dto);
  }

  @Post('alt-text')
  @HttpCode(200)
  alt(@CurrentUser('organizationId') orgId: string, @Body() dto: AltTextDto) {
    return this.assist.altText(orgId, dto.materialId, dto);
  }

  @Post('posts/:id/links')
  @HttpCode(200)
  links(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: LinkSuggestDto,
  ) {
    return this.assist.linkSuggestions(orgId, id, dto.text);
  }
}
