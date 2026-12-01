import {
  Body,
  Controller,
  Get,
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
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { JwtAuthGuard } from '../../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../../core/auth/rbac/permissions.js';
import { CurrentUser } from '../../../shared/auth/decorators/current-user.decorator.js';
import { CommentAssistService } from './comment-assist.service.js';
import { definedOnly } from '../../../shared/utils/defined-only.util.js';

class CommentAssistSettingsDto {
  @IsBoolean() @IsOptional() enabled?: boolean;
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @IsOptional()
  hashtags?: string[];
  @IsBoolean() @IsOptional() includeCompetitors?: boolean;
  @IsInt() @Min(5) @Max(40) @IsOptional() dailyLimit?: number;
  @IsString() @MaxLength(600) @IsOptional() guidance?: string;
}

class AddPostDto {
  @IsString() @MaxLength(2000) url!: string;
  @IsString() @MaxLength(3000) @IsOptional() caption?: string;
  @IsString() @MaxLength(255) @IsOptional() author?: string;
}

class MarkDto {
  @IsIn(['posted', 'skipped']) result!: 'posted' | 'skipped';
  @IsString() @MaxLength(1000) @IsOptional() text?: string;
  @IsString() @MaxLength(255) @IsOptional() author?: string;
}

class NextDto {
  @IsIn(['instagram', 'facebook']) @IsOptional() platform?:
    'instagram' | 'facebook';
}

/**
 * Social Media → Comment queue: other people's posts to comment on, with AI drafts. The person
 * posts each comment themselves (the extension only fills the comment box). Same service as MCP.
 */
@Controller('social/comment-assist')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_MARKETING)
export class CommentAssistController {
  constructor(private readonly assist: CommentAssistService) {}

  @Get()
  overview(@CurrentUser('organizationId') orgId: string) {
    return this.assist.overview(orgId);
  }

  @Get('items')
  list(
    @CurrentUser('organizationId') orgId: string,
    @Query('status') status?: string,
    @Query('limit') limit?: string,
  ) {
    return this.assist.list(orgId, {
      status,
      limit: Number(limit) || undefined,
    });
  }

  @Patch('settings')
  settings(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('role') role: string,
    @Body() body: CommentAssistSettingsDto,
  ) {
    return this.assist.updateSettings(orgId, role, definedOnly({ ...body }));
  }

  @Post('discover')
  discover(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('role') role: string,
  ) {
    return this.assist.discover(orgId, role);
  }

  @Post('items')
  add(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Body() body: AddPostDto,
  ) {
    return this.assist.add(orgId, userId, body);
  }

  @Post('next')
  next(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Body() body: NextDto,
  ) {
    return this.assist.next(orgId, userId, { platform: body?.platform });
  }

  @Post('items/:id/claim')
  claim(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.assist.claim(orgId, userId, id);
  }

  @Post('items/:id/redraft')
  redraft(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.assist.redraft(orgId, userId, id);
  }

  @Post('items/:id/mark')
  mark(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: MarkDto,
  ) {
    return this.assist.mark(orgId, userId, id, body);
  }
}
