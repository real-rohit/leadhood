import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../core/auth/rbac/permissions.js';
import { CurrentUser } from '../../shared/auth/decorators/current-user.decorator.js';
import { WhatsappStatusService } from './whatsapp-status.service.js';

export class SaveStatusPlanDto {
  @IsBoolean() @IsOptional() enabled?: boolean;
  @IsArray() @IsOptional() times?: string[];
  @IsArray() @IsOptional() days?: number[];
  @ValidateIf((_, v) => v !== null) @IsString() @IsOptional() @MaxLength(64) timezone?: string | null;
  @IsArray() @IsOptional() materialTags?: string[];
  @IsArray() @IsOptional() mediaTypes?: Array<'image' | 'video'>;
  @IsIn(['none', 'name', 'description']) @IsOptional() captionMode?: 'none' | 'name' | 'description';
  @IsBoolean() @IsOptional() prioritizeHeygen?: boolean;
  @IsBoolean() @IsOptional() alsoInstagramStory?: boolean;
  @IsBoolean() @IsOptional() alsoFacebookStory?: boolean;
  @IsBoolean() @IsOptional() alsoReels?: boolean;
  @IsBoolean() @IsOptional() autoNewStock?: boolean;
  @IsArray() @IsOptional() newStockCategoryIds?: string[];
  @ValidateIf((_, v) => v !== null) @IsString() @IsOptional() @MaxLength(255) newStockCaption?: string | null;
}

export class AddStatusPostDto {
  @IsUUID() whatsappInstanceId!: string;
  @IsISO8601() @IsOptional() scheduledAt?: string;
  @ValidateIf((_, v) => v !== null) @IsUUID() @IsOptional() materialId?: string | null;
  @IsIn(['image', 'video', 'text']) @IsOptional() type?: 'image' | 'video' | 'text';
  @ValidateIf((_, v) => v !== null) @IsString() @IsOptional() @MaxLength(700) text?: string | null;
  @ValidateIf((_, v) => v !== null) @IsString() @IsOptional() @MaxLength(16) backgroundColor?: string | null;
}

export class UpdateStatusPostDto {
  @ValidateIf((_, v) => v !== null) @IsUUID() @IsOptional() materialId?: string | null;
  @ValidateIf((_, v) => v !== null) @IsString() @IsOptional() @MaxLength(700) text?: string | null;
  @IsISO8601() @IsOptional() scheduledAt?: string;
}

/** WhatsApp Status planner (Social Media → WhatsApp Status). Same access as Social Media. */
@Controller('whatsapp-status')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_MARKETING)
export class WhatsappStatusController {
  constructor(private readonly status: WhatsappStatusService) {}

  @Get()
  overview(@CurrentUser('organizationId') orgId: string) {
    return this.status.overview(orgId);
  }

  @Put('plans/:instanceId')
  savePlan(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('instanceId', ParseUUIDPipe) instanceId: string,
    @Body() dto: SaveStatusPlanDto,
  ) {
    return this.status.savePlan(orgId, userId ?? null, instanceId, dto, role);
  }

  @Get('posts')
  posts(
    @CurrentUser('organizationId') orgId: string,
    @Query('whatsappInstanceId') whatsappInstanceId?: string,
    @Query('upcoming') upcoming?: string,
    @Query('limit') limit?: string,
  ) {
    return this.status.listPosts(orgId, {
      whatsappInstanceId: whatsappInstanceId || undefined,
      upcoming: upcoming === 'true',
      limit: Number(limit) || 50,
    });
  }

  @Post('posts')
  addPost(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: AddStatusPostDto,
  ) {
    return this.status.addPost(orgId, userId ?? null, dto);
  }

  @Patch('posts/:id')
  updatePost(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateStatusPostDto,
  ) {
    return this.status.updatePost(orgId, id, dto);
  }

  @Post('posts/:id/post-now')
  postNow(@CurrentUser('organizationId') orgId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.status.postNow(orgId, id);
  }

  @Post('posts/:id/skip')
  skip(@CurrentUser('organizationId') orgId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.status.skipPost(orgId, id);
  }

  @Get('replies')
  replies(
    @CurrentUser('organizationId') orgId: string,
    @Query('whatsappInstanceId') whatsappInstanceId?: string,
    @Query('statusPostId') statusPostId?: string,
    @Query('limit') limit?: string,
  ) {
    return this.status.listReplies(orgId, {
      whatsappInstanceId: whatsappInstanceId || undefined,
      statusPostId: statusPostId || undefined,
      limit: Number(limit) || 50,
    });
  }
}
