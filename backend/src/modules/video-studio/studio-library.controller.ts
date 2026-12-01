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
} from '@nestjs/common';
import {
  ArrayMaxSize,
  IsArray,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../core/auth/rbac/permissions.js';
import { CurrentUser } from '../../shared/auth/decorators/current-user.decorator.js';
import { StudioSkillsService } from './skills/studio-skills.service.js';
import { StudioReferencesService } from './references/studio-references.service.js';
import { VideoStudioService, type StudioActor } from './video-studio.service.js';

const SKILL_ID = /^([0-9a-f-]{36}|starter:[a-z0-9-]{1,80})$/i;

class DraftAiDto {
  @IsString() @MinLength(10) @MaxLength(3000) description!: string;
}
class RuleDto {
  @IsString() @MinLength(3) @MaxLength(500) text!: string;
  @IsString() @IsOptional() @MaxLength(60) commentId?: string;
}
class LinkDto {
  @IsString() @MaxLength(2000) url!: string;
  @IsString() @IsOptional() @MaxLength(200) title?: string;
}
class TitleDto {
  @IsString() @MinLength(1) @MaxLength(200) title!: string;
}
class VoiceoverDto {
  @IsString() @MinLength(1) @MaxLength(5000) text!: string;
  @IsString() @IsOptional() @MaxLength(20) provider?: string;
  @IsString() @IsOptional() @MaxLength(120) voiceId?: string;
  @IsString() @IsOptional() @MaxLength(80) model?: string;
  @IsString() @IsOptional() @MaxLength(20) language?: string;
  @IsOptional() speed?: number;
}

class BriefDto {
  @IsArray() @ArrayMaxSize(3) @IsString({ each: true }) @IsOptional() skillIds?: string[] | null;
  @IsArray() @ArrayMaxSize(3) @IsString({ each: true }) @IsOptional() referenceIds?: string[] | null;
  @IsString() @MaxLength(8000) @IsOptional() userScript?: string | null;
  @IsString() @MaxLength(2000) @IsOptional() instructions?: string | null;
  @IsArray() @ArrayMaxSize(40) @IsString({ each: true }) @IsOptional() extraAssetKeys?: string[] | null;
}

class AssetLinkDto {
  @IsString() @MaxLength(2000) url!: string;
  @IsString() @IsOptional() @MaxLength(300) note?: string;
}
class AssetLibraryDto {
  @IsArray() @IsOptional() @ArrayMaxSize(40) @IsString({ each: true }) materialIds?: string[];
  @IsArray() @IsOptional() @ArrayMaxSize(40) @IsString({ each: true }) productMediaIds?: string[];
  @IsArray() @IsOptional() @ArrayMaxSize(40) @IsString({ each: true }) productIds?: string[];
}
class AssetKeyDto {
  @IsString() @MaxLength(500) key!: string;
}
class AssetNoteDto {
  @IsString() @MaxLength(500) key!: string;
  @IsString() @IsOptional() @MaxLength(300) note?: string | null;
}

function skillId(raw: string): string {
  const id = String(raw ?? '').trim();
  return SKILL_ID.test(id) ? id : '00000000-0000-0000-0000-000000000000';
}

/**
 * Video skills, reference videos / photos and the project brief
 * (docs/video-studio/skills-references-review.md). Same guard as the rest of the studio.
 */
@Controller('video-studio')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_MARKETING)
export class StudioLibraryController {
  constructor(
    private readonly skills: StudioSkillsService,
    private readonly references: StudioReferencesService,
    private readonly studio: VideoStudioService,
  ) {}

  // ---------------------------------------------------------------- skills

  @Get('skills')
  listSkills(@CurrentUser('organizationId') orgId: string) {
    return this.skills.list(orgId);
  }

  /** The file as raw bytes (application/octet-stream): a zip, SKILL.md or a text file. Nothing is saved. */
  @Put('skills/parse')
  @HttpCode(HttpStatus.OK)
  parseSkill(
    @CurrentUser('organizationId') orgId: string,
    @Query('fileName') fileName: string | undefined,
    @Body() body: unknown,
  ) {
    return this.skills.parseUpload(orgId, body, fileName ? String(fileName).slice(0, 200) : null);
  }

  @Post('skills/draft-ai')
  @HttpCode(HttpStatus.OK)
  draftSkill(@CurrentUser('organizationId') orgId: string, @Body() dto: DraftAiDto) {
    return this.skills.draftWithAi(orgId, dto.description);
  }

  @Get('skills/:id')
  getSkill(@CurrentUser('organizationId') orgId: string, @Param('id') id: string) {
    return this.skills.get(orgId, skillId(id));
  }

  @Post('skills')
  createSkill(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.skills.create(orgId, actor(userId, role), body ?? {});
  }

  @Patch('skills/:id')
  updateSkill(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.skills.update(orgId, actor(userId, role), id, body ?? {});
  }

  @Delete('skills/:id')
  deleteSkill(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.skills.remove(orgId, actor(userId, role), id);
  }

  @Post('skills/:id/copy')
  copySkill(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id') id: string,
  ) {
    return this.skills.copyStarter(orgId, actor(userId, role), skillId(id));
  }

  @Post('skills/:id/rules')
  addRule(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id') id: string,
    @Body() dto: RuleDto,
  ) {
    return this.skills.addRule(orgId, actor(userId, role), skillId(id), dto.text, dto.commentId);
  }

  @Get('skills/:id/assets/:assetId/url')
  skillAsset(
    @CurrentUser('organizationId') orgId: string,
    @Param('id') id: string,
    @Param('assetId', ParseUUIDPipe) assetId: string,
  ) {
    return this.skills.assetUrl(orgId, skillId(id), assetId);
  }

  // ---------------------------------------------------------------- references

  @Get('references')
  listReferences(@CurrentUser('organizationId') orgId: string) {
    return this.references.list(orgId);
  }

  /** A video (MP4 / MOV / WebM) or a photo (PNG / JPG / WebP) as raw bytes. */
  @Put('references/upload')
  @HttpCode(HttpStatus.OK)
  uploadReference(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Query('title') title: string | undefined,
    @Body() body: unknown,
  ) {
    return this.references.upload(orgId, actor(userId, role), body, title ?? null);
  }

  @Post('references/link')
  linkReference(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() dto: LinkDto,
  ) {
    return this.references.addFromLink(orgId, actor(userId, role), dto.url, dto.title ?? null);
  }

  @Get('references/:id')
  getReference(@CurrentUser('organizationId') orgId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.references.get(orgId, id);
  }

  @Patch('references/:id')
  renameReference(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: TitleDto,
  ) {
    return this.references.rename(orgId, actor(userId, role), id, dto.title);
  }

  @Post('references/:id/analyze')
  @HttpCode(HttpStatus.OK)
  analyzeReference(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.references.analyze(orgId, actor(userId, role), id);
  }

  @Delete('references/:id')
  deleteReference(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.references.remove(orgId, actor(userId, role), id);
  }

  // ---------------------------------------------------------------- voice-over

  /** Text → MP3 voice-over (Gemini voice by default). Spends a little AI budget. */
  @Post('voiceover')
  @HttpCode(HttpStatus.OK)
  voiceover(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() dto: VoiceoverDto,
  ) {
    return this.studio.makeVoiceover(orgId, actor(userId, role), dto);
  }

  // ---------------------------------------------------------------- brief

  @Put('projects/:id/brief')
  setBrief(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: BriefDto,
  ) {
    return this.studio.setBrief(orgId, id, dto ?? {});
  }

  // ---------------------------------------------------------------- own pictures / clips

  @Get('projects/:id/assets')
  listAssets(@CurrentUser('organizationId') orgId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.studio.listProjectAssets(orgId, id);
  }

  /** A picture (PNG / JPG / WebP, 15 MB) or a clip (MP4 / MOV / WebM, 140 MB) as raw bytes. */
  @Put('projects/:id/assets/upload')
  @HttpCode(HttpStatus.OK)
  uploadAsset(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('fileName') fileName: string | undefined,
    @Query('note') note: string | undefined,
    @Body() body: unknown,
  ) {
    return this.studio.addProjectAsset(orgId, id, {
      file: Buffer.isBuffer(body) ? body : null,
      fileName: fileName ?? null,
      note: note ?? null,
    });
  }

  @Post('projects/:id/assets/link')
  @HttpCode(HttpStatus.OK)
  linkAsset(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AssetLinkDto,
  ) {
    return this.studio.addProjectAsset(orgId, id, { url: dto.url, note: dto.note ?? null });
  }

  /** Marketing-library items and product photos of this workspace, picked by id (several at once). */
  @Post('projects/:id/assets/library')
  @HttpCode(HttpStatus.OK)
  libraryAssets(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AssetLibraryDto,
  ) {
    return this.studio.addProjectAssetsFromLibrary(orgId, id, dto);
  }

  @Patch('projects/:id/assets/note')
  noteAsset(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AssetNoteDto,
  ) {
    return this.studio.setBrief(orgId, id, { extraAssetNotes: { [dto.key]: dto.note ?? null } });
  }

  @Post('projects/:id/assets/remove')
  @HttpCode(HttpStatus.OK)
  removeAsset(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AssetKeyDto,
  ) {
    return this.studio.removeProjectAsset(orgId, id, dto.key);
  }

  /** Puts the own files on the script lines again (Claude sees them; small AI cost). */
  @Post('projects/:id/assets/place')
  @HttpCode(HttpStatus.OK)
  placeAssets(@CurrentUser('organizationId') orgId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.studio.placeProjectAssets(orgId, id);
  }
}

function actor(userId: string | undefined, role: string | undefined): StudioActor {
  return { userId: userId ?? null, role: role ?? null };
}
