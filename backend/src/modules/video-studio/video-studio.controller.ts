import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
  BadRequestException,
  NotFoundException,
  StreamableFile,
  Inject,
  forwardRef,
} from '@nestjs/common';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import { createReadStream } from 'node:fs';
import {
  ArrayMaxSize,
  ArrayMinSize,
  Equals,
  IsArray,
  IsBoolean,
  IsIn,
  IsISO8601,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../core/auth/rbac/permissions.js';
import { CurrentUser } from '../../shared/auth/decorators/current-user.decorator.js';
import { BROLL_SWAP_KINDS } from './studio-broll-plan.util.js';
import { STUDIO_VIDEO_PROVIDER_IDS } from './studio-settings.util.js';
import {
  STUDIO_BUILD_PRESETS_LIST,
  STUDIO_PRESENTERS,
  STUDIO_SCENE_SOURCES,
  STUDIO_VOICE_SOURCES,
  STUDIO_ASPECTS,
  STUDIO_MAX_TAKE_BYTES,
  STUDIO_MAX_TAKE_SECONDS,
  STUDIO_PROJECT_MODES,
  type StudioAspect,
  type StudioBrollKind,
  type StudioVideoProviderId,
} from './studio.types.js';
import type { StudioVeoInput } from './studio-broll.service.js';
import { StudioVoicesService } from './studio-voices.service.js';
import { StudioAvatarsService } from './studio-avatars.service.js';
import { StudioConsentsService } from './studio-consents.service.js';
import { StudioDictionaryService } from './studio-dictionary.service.js';
import { StudioCaptionScriptService } from './studio-caption-script.service.js';
import { StudioWhatsappService } from './studio-whatsapp.service.js';
import { STUDIO_AVATAR_KINDS } from './studio-avatar.util.js';
import { STOCK_AVATAR_IDS } from './avatar/avatar-take.util.js';
import { StudioRateLimit, StudioRateLimitGuard } from './credits/studio-rate-limit.guard.js';
import {
  STUDIO_PROCESS_STEPS,
  VideoStudioService,
  type StudioActor,
} from './video-studio.service.js';

const TTS_PROVIDER_IDS = ['tier', 'gemini', 'elevenlabs', 'mock'];
const VOICE_ID = /^[A-Za-z0-9._:-]{1,120}$/;

class ProjectVoiceDto {
  @IsString() @Matches(VOICE_ID) @IsOptional() voiceId?: string;
  @IsIn(TTS_PROVIDER_IDS) @IsOptional() provider?: string;
  @IsString() @MaxLength(80) @IsOptional() model?: string;
  @IsUUID() @IsOptional() studioVoiceId?: string;
  @IsNumber() @Min(0) @Max(1) @IsOptional() stability?: number;
  @IsNumber() @Min(0) @Max(1) @IsOptional() similarity?: number;
  @IsNumber() @Min(0.7) @Max(1.2) @IsOptional() speed?: number;
}

class CreateVoiceDto {
  @IsString() @MinLength(1) @MaxLength(120) name!: string;
  @IsBoolean() @Equals(true) consent!: boolean;
  @IsString() @MinLength(20) @MaxLength(4000) consentText!: string;
  @IsNumber() @Min(1) @Max(900) durationSec!: number;
  @IsObject() @IsOptional() checks?: Record<string, unknown>;
}

/** Rename and / or make the default (a voice or an avatar). */
class StudioItemPatchDto {
  @IsString() @MinLength(1) @MaxLength(120) @IsOptional() name?: string;
  @IsBoolean() @Equals(true) @IsOptional() isDefault?: boolean;
}

/** Photo pixels; a point a little outside the photo (face at its edge) is moved onto it. */
class AvatarPointDto {
  @IsNumber() @Min(-20000) @Max(20000) x!: number;
  @IsNumber() @Min(-20000) @Max(20000) y!: number;
}

class AvatarLandmarksDto {
  @ValidateNested() @Type(() => AvatarPointDto) leftEye!: AvatarPointDto;
  @ValidateNested() @Type(() => AvatarPointDto) rightEye!: AvatarPointDto;
  @ValidateNested() @Type(() => AvatarPointDto) mouth!: AvatarPointDto;
  @IsNumber() @Min(0) @Max(20000) mouthWidth!: number;
}

class CreateAvatarDto {
  @IsString() @MinLength(1) @MaxLength(120) name!: string;
  @IsIn(STUDIO_AVATAR_KINDS as unknown as string[]) kind!: string;
  @IsIn(STOCK_AVATAR_IDS as unknown as string[]) @IsOptional() stockId?: string;
  @ValidateNested() @Type(() => AvatarLandmarksDto) @IsOptional()
  landmarks?: AvatarLandmarksDto;
  @IsBoolean() @IsOptional() consent?: boolean;
  /** FR-29: consent record (POST /video-studio/consents); required for photo / VRM avatars. */
  @IsUUID() @IsOptional() consentId?: string;
}

class CreateConsentDto {
  @IsString() @MinLength(2) @MaxLength(120) personName!: string;
  @IsString() @MinLength(3) @MaxLength(500) purpose!: string;
  @IsIn(['avatar', 'twin', 'voice']) @IsOptional() subjectKind?: string;
}

class TransferAvatarDto {
  @IsUUID() @IsOptional() toUserId?: string;
}

class StudioDictionaryEntryDto {
  @IsString() @MinLength(1) @MaxLength(60) word!: string;
  @IsString() @MaxLength(120) @IsOptional() say?: string;
  @IsArray() @ArrayMaxSize(12) @IsString({ each: true }) @MaxLength(60, { each: true }) @IsOptional()
  heard?: string[];
}

class StudioDictionaryDto {
  @IsArray() @ArrayMaxSize(300) @ValidateNested({ each: true }) @Type(() => StudioDictionaryEntryDto)
  entries!: StudioDictionaryEntryDto[];
}

class FixCaptionWordDto {
  @IsString() @MinLength(1) @MaxLength(120) from!: string;
  @IsString() @MinLength(1) @MaxLength(60) to!: string;
  @IsBoolean() @IsOptional() remember?: boolean;
}

class ShareLogDto {
  @IsIn(['web_share', 'wa_link', 'download']) method!: string;
}

/** The avatar of an avatar video: one of stockId / avatarId; both null clears the choice. */
class ProjectAvatarDto {
  @IsIn(STOCK_AVATAR_IDS as unknown as string[]) @IsOptional() stockId?: string | null;
  @IsUUID() @IsOptional() avatarId?: string | null;
}

class AvatarTakeWordDto {
  @IsString() @MaxLength(60) text!: string;
  @IsNumber() @Min(0) startMs!: number;
  @IsNumber() @Min(0) endMs!: number;
}

class AvatarTakeDto {
  @IsString() @MaxLength(500) takeKey!: string;
  @IsNumber()
  @Min(500)
  @Max(STUDIO_MAX_TAKE_SECONDS * 1000)
  durationMs!: number;
  @IsArray()
  @ArrayMaxSize(3000)
  @ValidateNested({ each: true })
  @Type(() => AvatarTakeWordDto)
  words!: AvatarTakeWordDto[];
}

const PROJECT_STATUSES = [
  'draft',
  'ready_to_record',
  'recorded',
  'processing',
  'editing',
  'rendering',
  'rendered',
  'posted',
  'failed',
];
const LANGUAGE = /^[A-Za-z]{2,10}([-_][A-Za-z]{2,4})?$/;
const SLOT_ID = /^[A-Za-z0-9_-]{1,60}$/;
/** Paid AI B-roll for one video never costs more than this (see BROLL_MAX_AI_USD). */
const MAX_CONFIRM_USD = 1000;

class CreateProjectDto {
  @IsString() @MaxLength(200) @IsOptional() title?: string;
  @IsIn(STUDIO_ASPECTS) @IsOptional() aspect?: string;
  @IsIn(STUDIO_PROJECT_MODES) @IsOptional() mode?: string;
  @IsString() @Matches(LANGUAGE) @MaxLength(10) @IsOptional() language?: string;
  /** What the video is about (StudioScriptSource); cleaned by the service. */
  @IsObject() @IsOptional() source?: Record<string, unknown>;
  /** Faceless / avatar: the voice (same shape as PUT /projects/:id/voice). */
  @ValidateNested()
  @Type(() => ProjectVoiceDto)
  @IsOptional()
  voice?: ProjectVoiceDto;
  /** A ready-made start: on_camera | faceless | avatar | pure_ai | custom. */
  @IsIn(STUDIO_BUILD_PRESETS_LIST) @IsOptional() preset?: string;
  /** Custom choices (presenter, voice, scenes, sceneTool); checked by the service. */
  @IsObject() @IsOptional() build?: Record<string, unknown>;
}

/** How a video is made (PUT /projects/:id/build). Every key is optional; checked by the service. */
class ProjectBuildDto {
  @IsIn(STUDIO_BUILD_PRESETS_LIST) @IsOptional() preset?: string;
  @IsIn(STUDIO_PRESENTERS) @IsOptional() presenter?: string;
  @IsIn(STUDIO_VOICE_SOURCES) @IsOptional() voice?: string;
  @IsIn(STUDIO_SCENE_SOURCES) @IsOptional() scenes?: string;
  @IsString() @MaxLength(160) @IsOptional() sceneTool?: string;
}

class UpdateProjectDto {
  @IsString() @MinLength(1) @MaxLength(200) @IsOptional() title?: string;
  @IsIn(STUDIO_ASPECTS) @IsOptional() aspect?: string;
  @IsString() @Matches(LANGUAGE) @MaxLength(10) @IsOptional() language?: string;
  /** Project overrides of the Studio settings; checked key by key by the service. */
  @IsObject() @IsOptional() settings?: Record<string, unknown>;
  /** The whole script (StudioScript); cleaned by the service. */
  @IsObject() @IsOptional() script?: Record<string, unknown>;
}

class GenerateScriptDto {
  @IsObject() @IsOptional() source?: Record<string, unknown>;
}

class RewriteLineDto {
  @IsString() @MinLength(1) @MaxLength(20) lineId!: string;
  @IsString() @MaxLength(500) @IsOptional() instruction?: string;
}

class StartTakeDto {
  @IsString() @MaxLength(120) mimeType!: string;
  @IsNumber() @Min(1) @Max(STUDIO_MAX_TAKE_BYTES) totalBytes!: number;
  @IsString() @MaxLength(20) @IsOptional() device?: string;
  @IsObject() @IsOptional() checks?: Record<string, unknown>;
}

class ProcessDto {
  @IsIn(STUDIO_PROCESS_STEPS) @IsOptional() fromStep?: string;
  /** One key per confirmed run (made when the person pressed the button). */
  @IsString() @MaxLength(120) @IsOptional() idempotencyKey?: string;
  @IsNumber()
  @Min(0)
  @Max(MAX_CONFIRM_USD)
  @IsOptional()
  confirmCostUsd?: number;
}

class SaveTimelineDto {
  /** Timeline v1; checked in full by validateTimelineV1. */
  @IsObject() timeline!: Record<string, unknown>;
}

class SwapBrollDto {
  @IsIn(BROLL_SWAP_KINDS) kind!: string;
  @IsUUID() @IsOptional() productId?: string;
  @IsUUID() @IsOptional() assetId?: string;
  @IsString() @MaxLength(1200) @IsOptional() prompt?: string;
  @IsString() @MaxLength(2000) @IsOptional() mediaUrl?: string;
}

class VeoInputDto {
  @IsIn(['text', 'ingredients', 'frames', 'extend'])
  @IsOptional()
  mode?: string;
  @IsArray()
  @ArrayMaxSize(3)
  @IsString({ each: true })
  @MaxLength(2000, { each: true })
  @IsOptional()
  referenceUrls?: string[];
  @IsString() @MaxLength(2000) @IsOptional() firstFrameUrl?: string;
  @IsString() @MaxLength(2000) @IsOptional() lastFrameUrl?: string;
  @IsUUID() @IsOptional() extendFromAssetId?: string;
}

class GenerateWithDto {
  @IsString() @MaxLength(200) tool!: string;
  @IsString() @MaxLength(120) @IsOptional() idempotencyKey?: string;
  @IsString() @MaxLength(1200) @IsOptional() prompt?: string;
  @IsUUID() @IsOptional() productId?: string;
  @IsString() @MaxLength(2000) @IsOptional() mediaUrl?: string;
  @IsIn(['photo', 'video']) @IsOptional() mediaKind?: 'photo' | 'video';
  @ValidateNested() @Type(() => VeoInputDto) @IsOptional() veo?: VeoInputDto;
  @IsNumber()
  @Min(0)
  @Max(MAX_CONFIRM_USD)
  @IsOptional()
  confirmCostUsd?: number;
}

class RegenerateBrollDto {
  @IsString() @MaxLength(120) @IsOptional() idempotencyKey?: string;
  @IsString() @MaxLength(1200) @IsOptional() prompt?: string;
  @IsIn(STUDIO_VIDEO_PROVIDER_IDS) @IsOptional() provider?: string;
  @IsString() @MaxLength(120) @IsOptional() model?: string;
  @ValidateNested() @Type(() => VeoInputDto) @IsOptional() veo?: VeoInputDto;
  @IsNumber()
  @Min(0)
  @Max(MAX_CONFIRM_USD)
  @IsOptional()
  confirmCostUsd?: number;
}

class RenderDto {
  @IsIn(['preview', 'final']) @IsOptional() quality?: 'preview' | 'final';
  @IsString() @MaxLength(120) @IsOptional() idempotencyKey?: string;
}

class HandoffDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(3)
  @IsIn(['facebook', 'instagram', 'whatsapp_status'], { each: true })
  channels!: string[];
  @IsIn(['feed', 'reel', 'story']) @IsOptional() placement?: string;
  @IsString() @MaxLength(2200) @IsOptional() caption?: string;
  @IsISO8601() @IsOptional() scheduleAt?: string | null;
  @IsBoolean() @IsOptional() publishNow?: boolean;
}

/**
 * AI + Human Video Studio (plan §7). Every route is gated on the Super Admin flag inside
 * VideoStudioService; only GET /config answers while the studio is off. The two byte routes of a
 * take upload live in StudioUploadController.
 */
@Controller('video-studio')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard, StudioRateLimitGuard)
@RequirePermissions(Permission.MANAGE_MARKETING)
export class VideoStudioController {
  constructor(
    private readonly studio: VideoStudioService,
    private readonly voices: StudioVoicesService,
    private readonly avatars: StudioAvatarsService,
    @Inject(forwardRef(() => AiCoreService)) private readonly ai: AiCoreService,
    private readonly consents: StudioConsentsService,
    private readonly dictionary: StudioDictionaryService,
    private readonly whatsapp: StudioWhatsappService,
    private readonly captionScript: StudioCaptionScriptService,
  ) {}

  // ---------------------------------------------------------------- config + settings

  @Get('config')
  config(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
  ) {
    return this.studio.config(orgId, actor(userId, role));
  }

  /**
   * Settings → AI models: the models each Studio job can use now, what Automatic runs on, and
   * the cost of one typical job per model (USD; the web shows credits).
   */
  @Get('model-options')
  modelOptions(@CurrentUser('organizationId') orgId: string) {
    return this.ai.studioModelOptions(orgId);
  }

  /** Org defaults (owner / admin). Send only the keys to change. */
  @Put('settings')
  updateSettings(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.studio.updateSettings(orgId, actor(userId, role), body ?? {});
  }

  @Get('video-providers')
  videoProviders(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.studio.videoProviders(orgId, userId);
  }

  // ---------------------------------------------------------------- voices (faceless)

  @Get('tts-providers')
  ttsProviders(@CurrentUser('organizationId') orgId: string) {
    return this.studio.ttsProviders(orgId);
  }

  /** Stock voices of the provider plus the org members' ready clones. */
  @Get('tts-voices')
  ttsVoices(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Query('provider') provider?: string,
  ) {
    if (provider !== undefined && !TTS_PROVIDER_IDS.includes(provider)) {
      throw new BadRequestException(
        `provider must be one of: ${TTS_PROVIDER_IDS.join(', ')}`,
      );
    }
    return this.voices.ttsVoices(orgId, provider, userId);
  }

  /** A short sample of a stock voice (made once, then shared), to hear it before picking. */
  @Get('tts-voices/:provider/:voiceId/sample')
  ttsVoiceSample(
    @CurrentUser('organizationId') orgId: string,
    @Param('provider') provider: string,
    @Param('voiceId') voiceId: string,
  ) {
    return this.voices.voiceSample(orgId, provider, voiceId);
  }

  /** The caller's own voice; owner / admin get every member's. */
  @Get('voices')
  listVoices(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
  ) {
    return this.voices.list(orgId, actor(userId, role));
  }

  @Post('voices')
  createVoice(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() dto: CreateVoiceDto,
  ) {
    return this.voices.create(orgId, actor(userId, role), dto);
  }

  /** The sample as raw bytes (Content-Type: application/octet-stream, ≤ 25 MB); clones the voice. */
  @Put('voices/:id/sample')
  @HttpCode(HttpStatus.OK)
  uploadVoiceSample(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('mimeType') mimeType: string,
    @Body() body: unknown,
  ) {
    return this.voices.uploadSample(
      orgId,
      actor(userId, role),
      id,
      body,
      mimeType,
    );
  }

  /** Rename a voice and / or make it the member's default. Own voice; owner / admin any. */
  @Patch('voices/:id')
  updateVoice(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: StudioItemPatchDto,
  ) {
    return this.voices.update(orgId, actor(userId, role), id, dto);
  }

  @Delete('voices/:id')
  deleteVoice(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.voices.remove(orgId, actor(userId, role), id);
  }

  // ---------------------------------------------------------------- saved avatars (avatar mode)

  /** The org's saved avatars (every member's ready ones, the caller's own first). */
  @Get('avatars')
  listAvatars(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Query('mine') mine?: string,
  ) {
    return this.avatars.list(orgId, actor(userId, role), { mine: mine === 'true' });
  }

  /** FR-23 "Take it in my name": owner / admin moves an avatar (consent goes with it). */
  @Post('avatars/:id/transfer')
  @HttpCode(HttpStatus.OK)
  transferAvatar(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: TransferAvatarDto,
  ) {
    return this.avatars.transfer(orgId, actor(userId, role), id, dto);
  }

  // ---------------------------------------------------------------- consent records (FR-29)

  @Get('consents')
  listConsents(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
  ) {
    return this.consents.list(orgId, actor(userId, role));
  }

  /** Who agreed and for what; the consent file follows with PUT consents/:id/file. */
  @Post('consents')
  createConsent(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() dto: CreateConsentDto,
  ) {
    return this.consents.create(orgId, actor(userId, role), dto);
  }

  /** The consent photo / PDF / video / voice note as raw bytes, `?mimeType=`. */
  @Put('consents/:id/file')
  @HttpCode(HttpStatus.OK)
  uploadConsentFile(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('mimeType') mimeType: string,
    @Body() body: unknown,
  ) {
    return this.consents.uploadFile(orgId, actor(userId, role), id, body, mimeType);
  }

  @Get('consents/:id/file')
  async consentFile(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const obj = await this.consents.file(orgId, actor(userId, role), id);
    const opts = {
      type: obj.mimeType,
      disposition: `attachment; filename="${obj.name.replace(/[^A-Za-z0-9._-]/g, '')}"`,
    };
    if (obj.buffer) return new StreamableFile(obj.buffer, opts);
    if (obj.path) return new StreamableFile(createReadStream(obj.path), opts);
    throw new NotFoundException('The consent file was not found.');
  }

  // ---------------------------------------------------------------- brand words (FR-32)

  @Get('dictionary')
  getDictionary(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
  ) {
    return this.dictionary.view(orgId, actor(userId, role));
  }

  /** { entries: [{ word, say?, heard?: [] }] } replaces the org's list (owner / admin). */
  @Put('dictionary')
  saveDictionary(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() dto: StudioDictionaryDto,
  ) {
    return this.dictionary.saveOrg(orgId, actor(userId, role), dto.entries);
  }

  /** A new avatar: stock (ready now) or photo / VRM (then PUT its file). */
  @Post('avatars')
  createAvatar(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() dto: CreateAvatarDto,
  ) {
    return this.avatars.create(orgId, actor(userId, role), dto);
  }

  /** The photo / VRM as raw bytes (Content-Type: application/octet-stream), `?mimeType=`. */
  @Put('avatars/:id/file')
  @HttpCode(HttpStatus.OK)
  uploadAvatarFile(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('mimeType') mimeType: string,
    @Body() body: unknown,
  ) {
    return this.avatars.uploadFile(orgId, actor(userId, role), id, body, mimeType);
  }

  /** The avatar's photo / VRM file (private; only through this route). */
  @Get('avatars/:id/file')
  async avatarFile(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const obj = await this.avatars.file(orgId, id);
    const opts = {
      type: obj.mimeType,
      disposition: `inline; filename="${obj.name.replace(/[^A-Za-z0-9._-]/g, '')}"`,
    };
    if (obj.buffer) return new StreamableFile(obj.buffer, opts);
    if (obj.path) return new StreamableFile(createReadStream(obj.path), opts);
    throw new NotFoundException('The avatar file was not found.');
  }

  /** Rename an avatar and / or make it the member's default. Own avatar; owner / admin any. */
  @Patch('avatars/:id')
  updateAvatar(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: StudioItemPatchDto,
  ) {
    return this.avatars.update(orgId, actor(userId, role), id, dto);
  }

  @Delete('avatars/:id')
  deleteAvatar(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.avatars.remove(orgId, actor(userId, role), id);
  }

  // ---------------------------------------------------------------- projects

  @Get('projects')
  list(
    @CurrentUser('organizationId') orgId: string,
    @Query('status') status?: string,
  ) {
    return this.studio.listProjects(
      orgId,
      status && PROJECT_STATUSES.includes(status) ? status : undefined,
    );
  }

  @Post('projects')
  create(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() dto: CreateProjectDto,
  ) {
    return this.studio.createProject(orgId, actor(userId, role), dto);
  }

  @Get('projects/:id')
  get(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.studio.getProject(orgId, id);
  }

  /** Live "what the AI is doing" feed after "Make my video": steps, clips, background, %, time. */
  @Get('projects/:id/activity')
  activity(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.studio.getActivity(orgId, id);
  }

  @Patch('projects/:id')
  update(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateProjectDto,
  ) {
    return this.studio.updateProject(orgId, id, dto);
  }

  @Delete('projects/:id')
  remove(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.studio.deleteProject(orgId, id);
  }

  /** How the video is made: presenter, voice, scene default and default scene tool (or a preset). */
  @Put('projects/:id/build')
  setBuild(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ProjectBuildDto,
  ) {
    return this.studio.setProjectBuild(
      orgId,
      id,
      dto as unknown as Record<string, unknown>,
    );
  }

  /** The voice of a faceless or avatar video. */
  @Put('projects/:id/voice')
  setVoice(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ProjectVoiceDto,
  ) {
    return this.studio.setProjectVoice(orgId, id, dto, actor(userId, role));
  }

  /** The avatar of an avatar video: { stockId } or { avatarId }; { stockId: null, avatarId: null } clears it. */
  @Put('projects/:id/avatar')
  setAvatar(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ProjectAvatarDto,
  ) {
    const cleared =
      (dto.stockId === null || dto.stockId === undefined) &&
      (dto.avatarId === null || dto.avatarId === undefined);
    return this.studio.setProjectAvatar(
      orgId,
      id,
      cleared ? null : { stockId: dto.stockId ?? undefined, avatarId: dto.avatarId ?? undefined },
      actor(userId, role),
    );
  }

  // ---------------------------------------------------------------- script

  @Post('projects/:id/script/generate')
  @HttpCode(HttpStatus.OK)
  generateScript(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: GenerateScriptDto,
  ) {
    return this.studio.generateScript(
      orgId,
      actor(userId, role),
      id,
      dto?.source,
    );
  }

  @Post('projects/:id/script/rewrite-line')
  @HttpCode(HttpStatus.OK)
  rewriteLine(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RewriteLineDto,
  ) {
    return this.studio.rewriteLine(
      orgId,
      id,
      dto.lineId,
      dto.instruction ?? '',
    );
  }

  @Post('projects/:id/script/approve')
  @HttpCode(HttpStatus.OK)
  approveScript(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.studio.approveScript(orgId, id);
  }

  /** "A video I already have": hear the uploaded video; its words become the script. */
  @Post('projects/:id/listen')
  @HttpCode(HttpStatus.OK)
  @StudioRateLimit('paid')
  listen(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.studio.listen(orgId, actor(userId, role), id);
  }

  /** "A video I already have": { level: 'keep' | 'clean' | 'full' }. */
  @Post('projects/:id/edit-level')
  @HttpCode(HttpStatus.OK)
  @StudioRateLimit('paid')
  setEditLevel(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.studio.setEditLevel(orgId, id, body?.level);
  }

  /** The edit qualities a person can pick (High / Medium / Fast; no model names). */
  @Get('edit-qualities')
  editQualities(@CurrentUser('organizationId') orgId: string) {
    return this.studio.editQualities(orgId);
  }

  /** { quality: 'high' | 'medium' | 'fast' }: how well the AI edits this video. */
  @Post('projects/:id/edit-quality')
  @HttpCode(HttpStatus.OK)
  setEditQuality(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.studio.setEditQuality(orgId, id, body?.quality);
  }

  // ---------------------------------------------------------------- takes

  /** Opens a take upload; the parts then go to PUT /video-studio/uploads/:uploadId/parts/:n. */
  @Post('projects/:id/takes')
  startTake(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: StartTakeDto,
  ) {
    return this.studio.startTake(orgId, actor(userId, role), id, dto);
  }

  /** Avatar videos: the clip stored by POST /video-studio/avatar/takes becomes the take. */
  @Post('projects/:id/takes/avatar')
  registerAvatarTake(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AvatarTakeDto,
  ) {
    return this.studio.registerAvatarTake(orgId, actor(userId, role), id, dto);
  }

  /** "Keep anyway" on a take warning: { what: 'landscape' | 'low_audio' }. */
  @Post('takes/:takeId/keep')
  keepTake(
    @CurrentUser('organizationId') orgId: string,
    @Param('takeId', ParseUUIDPipe) takeId: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.studio.keepTake(orgId, takeId, body?.what);
  }

  @Delete('takes/:takeId')
  deleteTake(
    @CurrentUser('organizationId') orgId: string,
    @Param('takeId', ParseUUIDPipe) takeId: string,
  ) {
    return this.studio.deleteTake(orgId, takeId);
  }

  @Get('takes/:takeId/url')
  takeUrl(
    @CurrentUser('organizationId') orgId: string,
    @Param('takeId', ParseUUIDPipe) takeId: string,
  ) {
    return this.studio.takeUrl(orgId, takeId);
  }

  // ---------------------------------------------------------------- AI edit + editor

  @Get('projects/:id/estimate')
  estimate(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.studio.estimate(orgId, id);
  }

  @Post('projects/:id/process')
  @HttpCode(HttpStatus.OK)
  @StudioRateLimit('paid')
  process(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ProcessDto,
  ) {
    return this.studio.process(orgId, actor(userId, role), id, dto ?? {});
  }

  @Put('projects/:id/timeline')
  saveTimeline(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SaveTimelineDto,
  ) {
    return this.studio.saveTimeline(orgId, id, dto.timeline);
  }

  @Post('projects/:id/broll/:slotId/swap')
  @HttpCode(HttpStatus.OK)
  swapBroll(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('slotId') slotId: string,
    @Body() dto: SwapBrollDto,
  ) {
    return this.studio.swapBroll(orgId, id, slot(slotId), {
      ...dto,
      kind: dto.kind as StudioBrollKind,
    });
  }

  @Post('projects/:id/broll/:slotId/regenerate')
  @HttpCode(HttpStatus.OK)
  @StudioRateLimit('paid')
  regenerateBroll(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('slotId') slotId: string,
    @Body() dto: RegenerateBrollDto,
  ) {
    return this.studio.regenerateBroll(orgId, id, slot(slotId), {
      ...(dto ?? {}),
      provider: dto?.provider as StudioVideoProviderId | undefined,
      veo: dto?.veo?.mode
        ? ({ ...dto.veo, mode: dto.veo.mode } as StudioVeoInput)
        : undefined,
    });
  }

  /** Every "Generate with" option (org defaults, or a project and optionally one slot). */
  @Get('generate-tools')
  generateTools(
    @CurrentUser('organizationId') orgId: string,
    @Query('projectId') projectId?: string,
    @Query('slotId') slotId?: string,
    @Query('aspect') aspect?: string,
    @Query('seconds') seconds?: string,
  ) {
    return this.studio.generateTools(orgId, {
      projectId:
        projectId && /^[0-9a-f-]{36}$/i.test(projectId) ? projectId : null,
      slotId: slotId ? slot(slotId) || null : null,
      aspect: STUDIO_ASPECTS.includes(aspect as StudioAspect)
        ? (aspect as StudioAspect)
        : null,
      seconds: Number(seconds) || null,
    });
  }

  @Get('projects/:id/broll/:slotId/quote')
  quoteBroll(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('slotId') slotId: string,
    @Query('tool') tool: string,
  ) {
    return this.studio.quoteTool(orgId, id, slot(slotId), String(tool ?? ''));
  }

  @Post('projects/:id/broll/:slotId/generate-with')
  @HttpCode(HttpStatus.OK)
  @StudioRateLimit('paid')
  generateWith(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('slotId') slotId: string,
    @Body() dto: GenerateWithDto,
  ) {
    return this.studio.generateWith(orgId, id, slot(slotId), {
      ...dto,
      veo: dto.veo ? { ...dto.veo } : null,
    });
  }

  /** The video file as raw bytes (Content-Type: application/octet-stream, at most 140 MB). */
  @Put('projects/:id/broll/:slotId/import')
  @HttpCode(HttpStatus.OK)
  importBroll(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('slotId') slotId: string,
    @Query('mimeType') mimeType: string,
    @Body() body: unknown,
  ) {
    return this.studio.importBroll(orgId, id, slot(slotId), body, mimeType);
  }

  @Get('assets/:assetId/url')
  assetUrl(
    @CurrentUser('organizationId') orgId: string,
    @Param('assetId', ParseUUIDPipe) assetId: string,
  ) {
    return this.studio.assetUrl(orgId, assetId);
  }

  /** Link for a file the timeline plays (Timeline v1 `takeKey` / `mediaKey`). */
  @Get('projects/:id/media-url')
  mediaUrl(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('key') key: string,
  ) {
    return this.studio.mediaUrl(orgId, id, key);
  }

  // ---------------------------------------------------------------- captions word fix + WhatsApp

  /** FR-32 "Fix a word": every caption word reading `from` becomes `to` (the next render shows it). */
  @Post('projects/:id/captions/fix-word')
  @HttpCode(HttpStatus.OK)
  async fixCaptionWord(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: FixCaptionWordDto,
  ) {
    await this.studio.getProject(orgId, id);
    const out = await this.dictionary.fixCaptionWord(orgId, actor(userId, role), id, dto);
    await this.studio.emitCurrent(orgId, id).catch(() => undefined);
    return { changed: out.changed, remembered: out.remembered };
  }

  /**
   * Caption writing (settings.captionScript): the writing in force and each caption word that
   * changes in it, for the editor's preview. New words are written once by the AI and cached.
   */
  @Get('projects/:id/caption-script')
  async captionScriptView(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    await this.studio.getProject(orgId, id);
    return this.captionScript.view(orgId, id);
  }

  /** FR-33: the finished video as a 9:16 MP4 of at most 16 MB, with a wa.me fallback link. */
  @Post('projects/:id/whatsapp')
  @HttpCode(HttpStatus.OK)
  async whatsappFile(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    await this.studio.getProject(orgId, id);
    return this.whatsapp.exportFile(orgId, id);
  }

  /** FR-33: logs a share (`whatsapp_share`): the phone's share sheet, the wa.me link or a download. */
  @Post('projects/:id/share-log')
  @HttpCode(HttpStatus.OK)
  async shareLog(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ShareLogDto,
  ) {
    await this.studio.getProject(orgId, id);
    return this.whatsapp.logShare(orgId, actor(userId, role), id, dto.method);
  }

  // ---------------------------------------------------------------- render + hand-off

  @Post('projects/:id/render')
  @HttpCode(HttpStatus.OK)
  @StudioRateLimit('paid')
  render(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RenderDto,
  ) {
    return this.studio.render(
      orgId,
      actor(userId, role),
      id,
      dto?.quality ?? 'final',
      dto?.idempotencyKey,
    );
  }

  /** Takes the "Made by ventaiq.ai" mark off this video: { confirmCostUsd, idempotencyKey }. */
  @Post('projects/:id/remove-watermark')
  @HttpCode(HttpStatus.OK)
  @StudioRateLimit('paid')
  removeWatermark(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: Record<string, unknown>,
  ) {
    const key = typeof body?.idempotencyKey === 'string' ? body.idempotencyKey.slice(0, 120) : undefined;
    return this.studio.removeWatermark(orgId, actor(userId, role), id, body?.confirmCostUsd, key);
  }

  @Post('projects/:id/handoff')
  @HttpCode(HttpStatus.OK)
  handoff(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: HandoffDto,
  ) {
    return this.studio.handoff(orgId, actor(userId, role), id, dto);
  }
}

function actor(
  userId: string | undefined,
  role: string | undefined,
): StudioActor {
  return { userId: userId ?? null, role: role ?? null };
}

function slot(raw: string): string {
  const id = String(raw ?? '').trim();
  return SLOT_ID.test(id) ? id : '';
}
