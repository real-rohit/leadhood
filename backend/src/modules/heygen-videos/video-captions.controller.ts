import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Put, UseGuards } from '@nestjs/common';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../core/auth/rbac/permissions.js';
import { CurrentUser } from '../../shared/auth/decorators/current-user.decorator.js';
import { VideoCaptionsService } from '../videos/video-captions.service.js';
import { CAPTION_CORNERS, CAPTION_POSITIONS, CAPTION_STYLES } from '../videos/captions-align.util.js';
import { HeygenVideosService } from './heygen-videos.service.js';

const CAPTION_MANAGER_ROLES = new Set(['owner', 'admin', 'super_admin']);

export class UpdateCaptionSettingsDto {
  @IsBoolean() @IsOptional() autoCaptions?: boolean;
  @IsIn(CAPTION_STYLES) @IsOptional() style?: (typeof CAPTION_STYLES)[number];
  @IsIn(CAPTION_POSITIONS) @IsOptional() position?: (typeof CAPTION_POSITIONS)[number];
  @IsBoolean() @IsOptional() showLogo?: boolean;
  @IsIn(CAPTION_CORNERS) @IsOptional() logoCorner?: (typeof CAPTION_CORNERS)[number];
  /** null = no limit. */
  @ValidateIf((_, v) => v !== null) @IsInt() @Min(1) @Max(500) @IsOptional() monthlyLimit?: number | null;
}

export class AddCaptionsDto {
  @IsIn(CAPTION_STYLES) @IsOptional() style?: (typeof CAPTION_STYLES)[number];
  @IsIn(CAPTION_POSITIONS) @IsOptional() position?: (typeof CAPTION_POSITIONS)[number];
  @IsBoolean() @IsOptional() showLogo?: boolean;
  @IsString() @MaxLength(5000) @IsOptional() text?: string;
}

/** Animated captions on HeyGen videos (Social Media → Videos). Same access as making HeyGen videos. */
@Controller('videos')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_MARKETING)
export class VideoCaptionsController {
  constructor(
    private readonly captions: VideoCaptionsService,
    private readonly heygen: HeygenVideosService,
  ) {}

  /** Settings + this month's usage; canAdd / canEdit / hasLogo tell the page which buttons to show. */
  @Get('captions/settings')
  async settings(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
  ) {
    const who = { userId: userId ?? null, role };
    const [data, canAdd, hasLogo] = await Promise.all([
      this.captions.settingsWithUsage(orgId),
      this.heygen.mayMakeVideos(orgId, who),
      this.captions.hasLogo(orgId),
    ]);
    return { ...data, canAdd, hasLogo, canEdit: CAPTION_MANAGER_ROLES.has(String(role || '')) };
  }

  /** Partial update; owner/admin only (checked in the service). */
  @Put('captions/settings')
  updateSettings(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() dto: UpdateCaptionSettingsDto,
  ) {
    return this.captions.updateSettings(orgId, { userId: userId ?? null, role }, dto as Record<string, unknown>);
  }

  /** Free (no HeyGen credits): queues a captioned copy of a finished HeyGen video. */
  @Post('heygen/:id/captions')
  async add(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AddCaptionsDto,
  ) {
    await this.heygen.assertMayMakeVideos(orgId, { userId: userId ?? null, role });
    return this.captions.request(orgId, userId ?? null, id, dto);
  }
}
