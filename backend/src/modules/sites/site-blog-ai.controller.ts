import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../core/auth/rbac/permissions.js';
import { CurrentUser } from '../../shared/auth/decorators/current-user.decorator.js';
import { SiteBlogAiService } from './site-blog-ai.service.js';
import { BLOG_LANGUAGES } from './site-blog-ai.util.js';

export class IdeaDto {
  @IsString() @MaxLength(20) source!: string;
  @IsString() @MaxLength(200) title!: string;
  @IsString() @IsOptional() @MaxLength(200) target?: string;
}

export class BriefRequestDto {
  @ValidateNested() @Type(() => IdeaDto) idea!: IdeaDto;
  @IsIn(BLOG_LANGUAGES) @IsOptional() language?: string;
}

export class BriefDto {
  @IsString() @MaxLength(200) target!: string;
  @IsString() @IsOptional() @MaxLength(300) audience!: string;
  @IsString() @IsOptional() @MaxLength(300) angle!: string;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(8)
  @IsString({ each: true })
  @MaxLength(120, { each: true })
  outline!: string[];
}

export class DraftRequestDto {
  @ValidateNested() @Type(() => IdeaDto) idea!: IdeaDto;
  @ValidateNested() @Type(() => BriefDto) brief!: BriefDto;
  @IsIn(BLOG_LANGUAGES) @IsOptional() language?: string;
  @IsString() @IsOptional() @MaxLength(1500) experience?: string | null;
}

/** G9.2: AI blog ideas, briefs and drafts (drafts only; the owner publishes). */
@Controller('sites/me/blog-ai')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_MARKETING)
export class SiteBlogAiController {
  constructor(private readonly blogAi: SiteBlogAiService) {}

  @Get('ideas')
  ideas(@CurrentUser('organizationId') orgId: string) {
    return this.blogAi.ideas(orgId);
  }

  @Post('brief')
  brief(
    @CurrentUser('organizationId') orgId: string,
    @Body() dto: BriefRequestDto,
  ) {
    return this.blogAi.brief(orgId, dto.idea, dto.language);
  }

  @Post('draft')
  draft(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: DraftRequestDto,
  ) {
    return this.blogAi.draft(orgId, userId, dto);
  }
}
