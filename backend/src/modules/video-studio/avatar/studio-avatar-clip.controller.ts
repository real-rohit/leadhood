import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../../core/auth/rbac/permissions.js';
import { CurrentUser } from '../../../shared/auth/decorators/current-user.decorator.js';
import { StudioAvatarClipService } from './studio-avatar-clip.service.js';

/**
 * Avatar videos: the presenter clip made on the server from the narration (HeyGen through the
 * org's Connected App, or the free Studio presenter). Same guard as the rest of the studio.
 */
@Controller('video-studio')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_MARKETING)
export class StudioAvatarClipController {
  constructor(private readonly clips: StudioAvatarClipService) {}

  /** HeyGen presenters (when connected) and the free Studio presenters. */
  @Get('presenters')
  presenters(@CurrentUser('organizationId') orgId: string) {
    return this.clips.presenters(orgId);
  }

  @Get('projects/:id/avatar-clip')
  status(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) projectId: string,
  ) {
    return this.clips.status(orgId, projectId);
  }

  /** Listen first: the script in the video's voice as audio only (no lip-sync clip yet). */
  @Post('projects/:id/avatar-clip/listen')
  listen(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) projectId: string,
  ) {
    return this.clips.listen(orgId, { userId: userId ?? null, role: role ?? null }, projectId);
  }

  /** The avatar's own HeyGen voice for this video, or null (the AI voice). */
  @Get('projects/:id/avatar-clip/avatar-voice')
  avatarVoice(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) projectId: string,
  ) {
    return this.clips.avatarVoice(orgId, projectId);
  }

  /** Body: { voiceId: HeyGen voice id | null, lookId? }: the avatar speaks in its own voice. */
  @Put('projects/:id/avatar-clip/avatar-voice')
  @HttpCode(HttpStatus.OK)
  setAvatarVoice(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) projectId: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.clips.setAvatarVoice(orgId, projectId, body ?? {});
  }

  /** The person's own recording of the script (used instead of the AI voice), or null. */
  @Get('projects/:id/avatar-clip/own-voice')
  ownVoice(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) projectId: string,
  ) {
    return this.clips.ownVoice(orgId, projectId);
  }

  /** Raw audio bytes (application/octet-stream, ≤ 25 MB) + ?mimeType=: replaces the AI voice. */
  @Put('projects/:id/avatar-clip/own-voice')
  @HttpCode(HttpStatus.OK)
  uploadOwnVoice(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) projectId: string,
    @Query('mimeType') mimeType: string,
    @Body() body: unknown,
  ) {
    return this.clips.uploadOwnVoice(orgId, { userId: userId ?? null, role: role ?? null }, projectId, body, mimeType);
  }

  /** Back to the AI voice. */
  @Delete('projects/:id/avatar-clip/own-voice')
  removeOwnVoice(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) projectId: string,
  ) {
    return this.clips.removeOwnVoice(orgId, projectId);
  }

  /** Body: { source: 'heygen' | 'studio', lookId?, stockId?, backgroundId?, confirm? (heygen), testSeconds? (5 | 10) }. */
  @Post('projects/:id/avatar-clip')
  @HttpCode(HttpStatus.ACCEPTED)
  make(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) projectId: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.clips.start(
      orgId,
      { userId: userId ?? null, role: role ?? null },
      projectId,
      body ?? {},
    );
  }
}
