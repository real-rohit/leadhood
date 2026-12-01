import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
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
import { StudioRateLimit, StudioRateLimitGuard } from '../credits/studio-rate-limit.guard.js';
import { STUDIO_ASPECTS } from '../studio.types.js';
import type { StudioActor } from '../video-studio.service.js';
import {
  STUDIO_TRANSLATION_PROVIDERS,
  TRANSLATE_MAX_TARGETS,
  type StudioTranslationProviderId,
} from './studio-translate.util.js';
import {
  StudioTranslationService,
  type StudioTranslateSource,
} from './studio-translation.service.js';

const LANGUAGE = /^[A-Za-z]{2,10}([-_][A-Za-z]{2,4})?$/;

class ImportVideoDto {
  @IsUUID() @IsOptional() libraryVideoId?: string;
  @IsUUID() @IsOptional() projectId?: string;
  @IsString() @MaxLength(200) @IsOptional() title?: string;
  @IsString() @Matches(LANGUAGE) @MaxLength(10) @IsOptional() language?: string;
  @IsIn(STUDIO_ASPECTS) @IsOptional() aspect?: string;
}

class TranslateDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(TRANSLATE_MAX_TARGETS)
  @IsString({ each: true })
  @MaxLength(60, { each: true })
  targets!: string[];
  @IsBoolean() @IsOptional() lipSync?: boolean;
  @IsBoolean() @IsOptional() keepCaptions?: boolean;
  @IsIn(['final', 'take']) @IsOptional() source?: StudioTranslateSource;
  @IsIn(STUDIO_TRANSLATION_PROVIDERS) @IsOptional() provider?: StudioTranslationProviderId;
}

class TranslateStartDto extends TranslateDto {
  @IsBoolean() @IsOptional() confirm?: boolean;
  @IsNumber() @Min(0) @Max(1000) @IsOptional() confirmCostUsd?: number;
  /** One key per confirmed translation (a double click starts and charges it once). */
  @IsString() @MaxLength(120) @IsOptional() idempotencyKey?: string;
}

const actor = (userId: string, role: string): StudioActor => ({
  userId,
  role,
});

/** Strips the planner's internal fields from a quote. */
function publicQuote<T extends Record<string, unknown>>(q: T) {
  const { _source, _targets, ...rest } = q as T & { _source?: unknown; _targets?: unknown };
  void _source;
  void _targets;
  return rest;
}

/**
 * "Edit my video" (import) and "Translate" (docs/video-studio/translate.md). Same guards as
 * VideoStudioController; every route checks the videoStudio module flag in the service.
 */
@Controller('video-studio')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_MARKETING)
export class StudioTranslateController {
  constructor(private readonly translations: StudioTranslationService) {}

  /** Finished library videos to start "Edit my video" from. */
  @Get('import/library')
  library(@CurrentUser('organizationId') orgId: string) {
    return this.translations.library(orgId);
  }

  /**
   * New "Edit my video" project. libraryVideoId: copied in and edited at once. projectId: the
   * video was uploaded (POST projects/:id/takes): its edit starts. Neither: an empty project to
   * upload into.
   */
  @Post('projects/import')
  importVideo(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() dto: ImportVideoDto,
  ) {
    return this.translations.importVideo(orgId, actor(userId, role), dto ?? {});
  }

  @Get('translate/languages')
  languages(@CurrentUser('organizationId') orgId: string) {
    return this.translations.languages(orgId);
  }

  @Post('projects/:id/translate/quote')
  async quote(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: TranslateDto,
  ) {
    return publicQuote(await this.translations.quote(orgId, id, dto));
  }

  /** Starts the translation; needs confirm: true (and confirmCostUsd when it costs money). */
  @Post('projects/:id/translate')
  @UseGuards(StudioRateLimitGuard)
  @StudioRateLimit('paid')
  start(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: TranslateStartDto,
  ) {
    return this.translations.start(orgId, actor(userId, role), id, dto);
  }

  @Get('projects/:id/translations')
  list(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.translations.listForProject(orgId, id);
  }

  @Get('translations/:jobId')
  get(
    @CurrentUser('organizationId') orgId: string,
    @Param('jobId', ParseUUIDPipe) jobId: string,
  ) {
    return this.translations.get(orgId, jobId);
  }
}
