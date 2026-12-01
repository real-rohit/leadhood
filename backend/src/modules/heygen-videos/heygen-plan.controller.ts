import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Put, Query, UseGuards } from '@nestjs/common';
import { IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../core/auth/rbac/permissions.js';
import { CurrentUser } from '../../shared/auth/decorators/current-user.decorator.js';
import { HeygenPlanService } from './heygen-plan.service.js';
import { MAX_SCRIPT_CHARS } from './heygen-videos.util.js';
import { MAX_INSTRUCTIONS_CHARS } from './heygen-script.util.js';
import { MAX_MONTHLY_VIDEOS, MAX_VIDEOS_PER_RUN } from './heygen-plan.util.js';

export class SaveHeygenPlanDto {
  @IsBoolean() @IsOptional() enabled?: boolean;
  @IsArray() @IsOptional() days?: number[];
  @IsString() @IsOptional() @MaxLength(5) time?: string;
  @ValidateIf((_, v) => v !== null) @IsString() @IsOptional() @MaxLength(64) timezone?: string | null;
  @IsInt() @Min(1) @Max(MAX_VIDEOS_PER_RUN) @IsOptional() videosPerRun?: number;
  @IsIn(['new_products', 'tag', 'topics', 'offers']) @IsOptional() topicSource?: 'new_products' | 'tag' | 'topics' | 'offers';
  @ValidateIf((_, v) => v !== null) @IsString() @IsOptional() @MaxLength(80) tag?: string | null;
  @IsArray() @IsOptional() topics?: string[];
  @ValidateIf((_, v) => v !== null) @IsString() @IsOptional() @MaxLength(200) lookId?: string | null;
  @ValidateIf((_, v) => v !== null) @IsString() @IsOptional() @MaxLength(200) voiceId?: string | null;
  @IsIn(['hinglish', 'hindi', 'english']) @IsOptional() language?: 'hinglish' | 'hindi' | 'english';
  @IsIn([15, 30, 60]) @IsOptional() seconds?: 15 | 30 | 60;
  @IsIn(['9:16', '16:9', '1:1']) @IsOptional() aspect?: '9:16' | '16:9' | '1:1';
  @ValidateIf((_, v) => v !== null) @IsString() @IsOptional() @MaxLength(40) titlePrefix?: string | null;
  @ValidateIf((_, v) => v !== null) @IsString() @IsOptional() @MaxLength(MAX_INSTRUCTIONS_CHARS) instructions?: string | null;
  @IsIn(['approve', 'auto']) @IsOptional() approvalMode?: 'approve' | 'auto';
  @IsInt() @Min(1) @Max(MAX_MONTHLY_VIDEOS) @IsOptional() monthlyMaxVideos?: number;
}

export class ApproveHeygenDraftDto {
  @IsString() @IsOptional() @MaxLength(120) title?: string;
  @IsString() @IsOptional() @MaxLength(MAX_SCRIPT_CHARS) script?: string;
  @IsBoolean() @IsOptional() dryRun?: boolean;
}

/**
 * HeyGen auto video plan (Social Media → Videos → Avatar video → Auto plan). Same access as
 * Social Media; approving makes a video, so it also needs the HeyGen "who can make videos" setting.
 */
@Controller('heygen-videos/plan')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_MARKETING)
export class HeygenPlanController {
  constructor(private readonly plans: HeygenPlanService) {}

  @Get()
  get(@CurrentUser('organizationId') orgId: string) {
    return this.plans.getPlan(orgId);
  }

  @Put()
  save(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() dto: SaveHeygenPlanDto,
  ) {
    return this.plans.savePlan(orgId, { userId: userId ?? null, role }, dto);
  }

  @Get('drafts')
  drafts(
    @CurrentUser('organizationId') orgId: string,
    @Query('status') status?: string,
    @Query('limit') limit?: string,
  ) {
    return this.plans.listDrafts(orgId, { status: status || undefined, limit: Number(limit) || undefined });
  }

  /** Approve (optionally with an edited title/script) and make the HeyGen video now. */
  @Post('drafts/:id/approve')
  approve(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ApproveHeygenDraftDto,
  ) {
    return this.plans.approveDraft(orgId, { userId: userId ?? null, role }, id, dto);
  }

  @Post('drafts/:id/reject')
  reject(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.plans.rejectDraft(orgId, { userId: userId ?? null, role }, id);
  }

  /** Writes drafts now (AI scripts only; nothing is made on HeyGen until approved). */
  @Post('run-now')
  runNow(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
  ) {
    return this.plans.runNow(orgId, { userId: userId ?? null, role });
  }
}
