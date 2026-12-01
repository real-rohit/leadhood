import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';
import { JwtAuthGuard } from '../../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../../core/auth/rbac/permissions.js';
import { CurrentUser } from '../../../shared/auth/decorators/current-user.decorator.js';
import { AvatarService } from './avatar.service.js';
import { AvatarRendersService } from './avatar-renders.service.js';
import { MAX_SCRIPT_CHARS } from './avatar-speech.util.js';
import { parseTakeMeta } from './avatar-take.util.js';

class AvatarSpeechDto {
  @IsString() @MaxLength(MAX_SCRIPT_CHARS) text!: string;
  @IsString() @MaxLength(120) voiceId!: string;
  /** Needed for a paid (ElevenLabs) voice: at least the estimate the server answered with. */
  @IsNumber() @Min(0) @IsOptional() confirmCostUsd?: number;
}

class AvatarTakeQueryDto {
  @IsString() aspect!: string;
  @IsString() durationMs!: string;
  @IsString() @IsOptional() @MaxLength(60) mimeType?: string;
  @IsString() @IsOptional() @MaxLength(60) avatar?: string;
}

class AvatarRenderDto {
  @IsString() @MaxLength(MAX_SCRIPT_CHARS) script!: string;
  @IsString() @IsOptional() @MaxLength(40) avatarId?: string;
  @IsString() @IsOptional() @MaxLength(40) backgroundId?: string;
  @IsString() @IsOptional() @MaxLength(10) aspect?: string;
  @IsString() @IsOptional() @MaxLength(10) quality?: string;
  @IsString() @IsOptional() @MaxLength(120) voiceId?: string;
}

@Controller('video-studio/avatar')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_MARKETING)
export class AvatarController {
  constructor(
    private readonly avatar: AvatarService,
    private readonly renders: AvatarRendersService,
  ) {}

  /** Whether the module is on, the speech provider and its voices. Answers even when off. */
  @Get('options')
  options(@CurrentUser('organizationId') orgId: string) {
    return this.avatar.options(orgId);
  }

  /** getSpeech(text, voiceId): audio (base64) + word timings. ElevenLabs with a saved key, else the free mock. */
  @Post('speech')
  speech(
    @CurrentUser('organizationId') orgId: string,
    @Body() body: AvatarSpeechDto,
  ) {
    return this.avatar.speak(orgId, body.text, body.voiceId, {
      confirmCostUsd: body.confirmCostUsd,
    });
  }

  /** The recorded clip as raw bytes (Content-Type: application/octet-stream); details in the query. */
  @Post('takes')
  saveTake(
    @CurrentUser('organizationId') orgId: string,
    @Query() query: AvatarTakeQueryDto,
    @Body() body: unknown,
  ) {
    if (!Buffer.isBuffer(body) || body.length === 0) {
      throw new BadRequestException(
        'Send the clip as the request body (Content-Type: application/octet-stream).',
      );
    }
    const parsed = parseTakeMeta(query as unknown as Record<string, unknown>);
    if (!parsed.ok) throw new BadRequestException(parsed.error);
    return this.avatar.saveTake(orgId, body, parsed.meta);
  }

  /** Make an avatar video on the server (stock presenters): queued, then MP4 in R2 + Timeline v1. */
  @Post('renders')
  createRender(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Body() body: AvatarRenderDto,
  ) {
    return this.renders.create(orgId, userId ?? null, body);
  }

  @Get('renders')
  listRenders(@CurrentUser('organizationId') orgId: string) {
    return this.renders.list(orgId);
  }

  @Get('renders/:id')
  getRender(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.renders.get(orgId, id);
  }
}
