import {
  Body,
  Controller,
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
import { StudioFlowWebService } from './studio-flow-web.service.js';

/**
 * Video Studio → Google Flow on the web: the status card (switches, the member's Chrome, today's
 * count, the visible log), stopping a job, and "Import from Flow" (a downloaded Flow clip into a
 * video's B-roll, raw bytes; works without the extension).
 */
@Controller('video-studio')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_MARKETING)
export class StudioFlowController {
  constructor(private readonly flow: StudioFlowWebService) {}

  @Get('flow/status')
  status(@CurrentUser('organizationId') orgId: string, @CurrentUser('id') userId: string) {
    return this.flow.status(orgId, userId);
  }

  /** The member's own jobs; an owner / admin may pass ?all=true for the whole org. */
  @Get('flow/jobs')
  jobs(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Query('all') all?: string,
    @Query('limit') limit?: string,
  ) {
    return this.flow.jobs(orgId, { userId, role }, { all: all === 'true', limit: Number(limit) || 30 });
  }

  @Post('flow/jobs/:id/cancel')
  @HttpCode(HttpStatus.OK)
  cancel(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.flow.cancel(orgId, { userId, role }, id);
  }

  /** Raw video bytes (application/octet-stream, ≤ 200 MB), ?mimeType=video/mp4&slotId=s3. */
  @Put('projects/:id/broll/import-flow')
  @HttpCode(HttpStatus.OK)
  importClip(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('mimeType') mimeType: string,
    @Query('slotId') slotId: string | undefined,
    @Query('prompt') prompt: string | undefined,
    @Body() body: unknown,
  ) {
    return this.flow.importClip(orgId, id, { body, mimeType, slotId: slotId || null, prompt: prompt || null });
  }
}
