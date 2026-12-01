import { Body, Controller, Get, Post, Put, Query, UseGuards } from '@nestjs/common';
import {
  Equals,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../core/auth/rbac/permissions.js';
import { CurrentUser } from '../../shared/auth/decorators/current-user.decorator.js';
import { HeygenVideosService } from './heygen-videos.service.js';
import { MAX_SCRIPT_CHARS } from './heygen-videos.util.js';

export class WriteHeygenScriptDto {
  @ValidateIf((_, v) => v !== null) @IsUUID() @IsOptional() productId?: string | null;
  @ValidateIf((_, v) => v !== null) @IsString() @IsOptional() @MaxLength(600) idea?: string | null;
  @IsIn(['hinglish', 'hindi', 'english']) @IsOptional() language?: 'hinglish' | 'hindi' | 'english';
  @IsIn([15, 30, 60]) @IsOptional() seconds?: 15 | 30 | 60;
  @IsBoolean() @IsOptional() mentionPrice?: boolean;
  @ValidateIf((_, v) => v !== null) @IsString() @IsOptional() @MaxLength(2000) instructions?: string | null;
}

export class CreateHeygenVideoDto {
  @IsString() @MaxLength(200) lookId!: string;
  @ValidateIf((_, v) => v !== null) @IsString() @IsOptional() @MaxLength(200) voiceId?: string | null;
  @IsString() @MaxLength(MAX_SCRIPT_CHARS) script!: string;
  @IsIn(['9:16', '16:9', '1:1']) @IsOptional() aspect?: '9:16' | '16:9' | '1:1';
  @IsString() @IsOptional() @MaxLength(120) title?: string;
  @IsBoolean() @IsOptional() dryRun?: boolean;
}

export class TwinUploadLinkDto {
  @IsIn(['video/mp4', 'video/quicktime', 'video/webm']) contentType!: string;
  @IsInt() @Min(1) @Max(2 * 1024 * 1024 * 1024) sizeBytes!: number;
}

export class CreateTwinDto {
  @IsString() @MaxLength(60) name!: string;
  @IsString() @MaxLength(300) key!: string;
  @IsBoolean() @Equals(true) consent!: boolean;
  /** FR-29: consent record (POST /video-studio/consents); the service answers 400 without it. */
  @IsUUID() @IsOptional() consentId?: string;
}

export class CreatePhotoAvatarDto {
  @IsString() @MaxLength(60) name!: string;
  @IsString() @MaxLength(300) key!: string;
  @IsBoolean() @Equals(true) consent!: boolean;
  /** FR-29: consent record (POST /video-studio/consents); the service answers 400 without it. */
  @IsUUID() @IsOptional() consentId?: string;
}

/** HeyGen avatar videos (Social Media → Videos). Same access as Social Media + the HeyGen setting. */
@Controller('heygen-videos')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_MARKETING)
export class HeygenVideosController {
  constructor(private readonly videos: HeygenVideosService) {}

  @Get('options')
  options(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Query('refresh') refresh?: string,
  ) {
    return this.videos.options(orgId, { userId: userId ?? null, role }, { refresh: refresh === 'true' });
  }

  @Get()
  list(@CurrentUser('organizationId') orgId: string) {
    return this.videos.list(orgId);
  }

  /** AI-written script from your product data; nothing is made or charged on HeyGen. */
  @Post('script')
  script(@CurrentUser('organizationId') orgId: string, @Body() dto: WriteHeygenScriptDto) {
    return this.videos.writeScript(orgId, dto);
  }

  /** Digital twins (an avatar from about 2 min of video of a person talking) started here. */
  @Get('twins')
  twins(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
  ) {
    return this.videos.listTwins(orgId, { userId: userId ?? null, role });
  }

  @Post('twins/upload-link')
  twinUploadLink(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() dto: TwinUploadLinkDto,
  ) {
    return this.videos.twinUploadLink(orgId, { userId: userId ?? null, role }, dto);
  }

  /** Raw video bytes (application/octet-stream, up to 140 MB) when the direct upload link fails. */
  @Put('twins/upload')
  twinUpload(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Query('key') key: string,
    @Body() body: unknown,
  ) {
    return this.videos.twinUpload(orgId, { userId: userId ?? null, role }, String(key || ''), Buffer.isBuffer(body) ? body : null);
  }

  @Post('twins')
  createTwin(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() dto: CreateTwinDto,
  ) {
    return this.videos.createTwin(orgId, { userId: userId ?? null, role }, dto);
  }

  /** HeyGen photo avatars (one portrait → a lip-synced avatar) started here, with training status. */
  @Get('photo-avatars')
  photoAvatars(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
  ) {
    return this.videos.photoAvatars(orgId, { userId: userId ?? null, role });
  }

  /** Raw JPEG / PNG bytes (application/octet-stream, up to 10 MB). */
  @Put('photo-avatars/photo')
  photoUpload(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() body: unknown,
  ) {
    return this.videos.photoUpload(orgId, { userId: userId ?? null, role }, Buffer.isBuffer(body) ? body : null);
  }

  @Post('photo-avatars')
  createPhotoAvatar(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() dto: CreatePhotoAvatarDto,
  ) {
    return this.videos.createPhotoAvatar(orgId, { userId: userId ?? null, role }, dto);
  }

  @Post()
  create(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() dto: CreateHeygenVideoDto,
  ) {
    return this.videos.create(orgId, { userId: userId ?? null, role }, dto);
  }
}
