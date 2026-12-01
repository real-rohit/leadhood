import {
  Body,
  Controller,
  BadRequestException,
  Delete,
  ForbiddenException,
  Query,
  Patch,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  IsInt,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../core/auth/rbac/permissions.js';
import { CurrentUser } from '../../shared/auth/decorators/current-user.decorator.js';
import { VideosService } from './videos.service.js';
import { VideoMusicService } from './video-music.service.js';
import {
  VIDEO_ASPECTS,
  VIDEO_STYLES,
  VIDEO_LOOKS,
  VIDEO_TEMPLATES,
  VIDEO_TRANSITIONS,
} from './video-plan.util.js';

class VideoOptionsDto {
  @IsArray() @IsUUID('all', { each: true }) @IsOptional() productIds?: string[];
  @IsArray()
  @IsUUID('all', { each: true })
  @IsOptional()
  materialIds?: string[];
  @IsString() @MaxLength(120) @IsOptional() headline?: string;
  @IsString() @MaxLength(200) @IsOptional() text?: string;
  @IsString() @MaxLength(40) @IsOptional() ctaText?: string;
  @IsNumber() @Min(2) @Max(5) @IsOptional() secondsPerScene?: number;
  @IsIn(VIDEO_LOOKS) @IsOptional() look?: (typeof VIDEO_LOOKS)[number];
  @IsIn(VIDEO_STYLES) @IsOptional() style?: (typeof VIDEO_STYLES)[number];
  @IsIn(VIDEO_TRANSITIONS)
  @IsOptional()
  transition?: (typeof VIDEO_TRANSITIONS)[number];
  @IsBoolean() @IsOptional() showPrice?: boolean;
  @IsBoolean() @IsOptional() showLogo?: boolean;
  @IsBoolean() @IsOptional() outro?: boolean;
}

class VideoDesignDto {
  @IsArray() @IsIn(VIDEO_LOOKS, { each: true }) @IsOptional() looks?: string[];
  @IsIn(['smart', 'rotate', 'single']) @IsOptional() mode?: string;
  @IsIn([...VIDEO_LOOKS, null]) @IsOptional() singleLook?: string | null;
  @IsString() @IsOptional() brandBg1?: string | null;
  @IsString() @IsOptional() brandBg2?: string | null;
  @IsString() @IsOptional() brandAccent?: string | null;
  @IsString() @IsOptional() logoCardColor?: string | null;
  @IsInt() @Min(0) @Max(100) @IsOptional() logoCardTransparency?: number;
  @IsString() @IsOptional() @MaxLength(24) ctaWhatsappNumber?: string | null;
}

class CreateVideoDto {
  @IsIn(VIDEO_TEMPLATES) template!: string;
  @IsIn(VIDEO_ASPECTS) aspect!: string;
  @ValidateNested()
  @Type(() => VideoOptionsDto)
  @IsOptional()
  options?: VideoOptionsDto;
}

/** Template videos; finished files land in the marketing library. */
@Controller('videos')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_MARKETING)
export class VideosController {
  constructor(
    private readonly videos: VideosService,
    private readonly music: VideoMusicService,
  ) {}

  /** Video design → Music: tracks, on/off, volume. */
  @Get('music')
  getMusic(@CurrentUser('organizationId') orgId: string) {
    return this.music.get(orgId);
  }

  @Patch('music')
  updateMusic(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() body: { enabled?: boolean; volume?: number; trackLooks?: Record<string, string[]> },
  ) {
    return this.music.update(orgId, { userId: userId ?? null, role }, {
      enabled: typeof body?.enabled === 'boolean' ? body.enabled : undefined,
      volume: body?.volume !== undefined ? Number(body.volume) : undefined,
      trackLooks: body?.trackLooks && typeof body.trackLooks === 'object' ? body.trackLooks : undefined,
    });
  }

  @Post('music/tracks')
  addMusicTrack(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() body: { fileName: string; mimeType: string; fileData: string; name?: string },
  ) {
    return this.music.addTrack(orgId, { userId: userId ?? null, role }, body ?? ({} as any));
  }

  @Get('music/search')
  searchMusic(@CurrentUser('organizationId') orgId: string, @Query('q') q?: string) {
    return this.music.search(orgId, q || '');
  }

  @Post('music/import')
  importMusic(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() body: { previewUrl: string; title: string; creator?: string | null; license?: string; pageUrl?: string | null; source?: string; looks?: string[] },
  ) {
    return this.music.importTrack(orgId, { userId: userId ?? null, role }, body ?? ({} as any));
  }

  @Post('music/starter')
  starterMusic(@CurrentUser('organizationId') orgId: string, @CurrentUser('id') userId: string, @CurrentUser('role') role: string) {
    return this.music.addStarterTracks(orgId, { userId: userId ?? null, role });
  }

  @Put('music/freesound-key')
  freesoundKey(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() body: { key?: string | null },
  ) {
    return this.music.setFreesoundKey(orgId, { userId: userId ?? null, role }, body?.key ?? null);
  }

  @Delete('music/tracks/:trackId')
  removeMusicTrack(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('trackId') trackId: string,
  ) {
    return this.music.removeTrack(orgId, { userId: userId ?? null, role }, trackId);
  }

  @Get()
  list(@CurrentUser('organizationId') orgId: string) {
    return this.videos.list(orgId);
  }

  /** Templates with the inputs each uses and the allowed aspects, styles and transitions. */
  @Get('templates')
  templates() {
    return this.videos.templates();
  }

  /** Product video design: which looks, rotate or one look, "My brand" colours. */
  @Get('design')
  design(@CurrentUser('organizationId') orgId: string) {
    return this.videos.designSettings(orgId);
  }

  @Put('design')
  updateDesign(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() dto: VideoDesignDto,
  ) {
    return this.videos.updateDesignSettings(orgId, { userId: userId ?? null, role: String(role || '') }, dto);
  }

  /** The composition as a looping page for the maker's preview; nothing is rendered. */
  @Post('preview')
  preview(
    @CurrentUser('organizationId') orgId: string,
    @Body() dto: CreateVideoDto,
  ) {
    return this.videos.preview(orgId, dto);
  }

  @Post()
  create(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: CreateVideoDto,
  ) {
    return this.videos.create(orgId, userId ?? null, dto);
  }

  /** Make a finished video again with today's settings (look, logo, music, CTA number). */
  @Post(':id/regenerate')
  regenerate(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.videos.regenerate(orgId, userId ?? null, id);
  }

  /** Make every older product video again (as far as today's limit allows). Owner / admin. */
  @Post('regenerate-all')
  regenerateAll(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() body: { confirm?: boolean },
  ) {
    if (!['owner', 'admin', 'super_admin'].includes(role)) throw new ForbiddenException('Only an owner or admin can remake all videos');
    if (body?.confirm !== true) throw new BadRequestException('Confirm first');
    return this.videos.regenerateAll(orgId, userId ?? null);
  }

  @Post(':id/retry')
  retry(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.videos.retry(orgId, id);
  }

  @Delete(':id')
  remove(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.videos.remove(orgId, id);
  }
}
