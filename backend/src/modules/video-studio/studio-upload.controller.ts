import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../core/auth/rbac/permissions.js';
import { CurrentUser } from '../../shared/auth/decorators/current-user.decorator.js';
import { StudioUploadService } from './studio-upload.service.js';

/**
 * The byte side of a take upload (plan §5). The upload is opened by
 * `POST /video-studio/projects/:id/takes` (VideoStudioController → StudioUploadService.startTake).
 * Every route is gated on the Super Admin flag.
 */
@Controller('video-studio/uploads')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_MARKETING)
export class StudioUploadController {
  constructor(private readonly uploads: StudioUploadService) {}

  /** Where the upload stands (parts held, parts missing), to resume after a lost connection. */
  @Get(':uploadId')
  async status(
    @CurrentUser('organizationId') orgId: string,
    @Param('uploadId') uploadId: string,
  ) {
    await this.uploads.assertEnabled(orgId);
    return this.uploads.status(orgId, uploadId);
  }

  /**
   * One part as raw bytes (Content-Type: application/octet-stream), 8 MB each except the last.
   * Sending a part number again replaces the earlier part, so a failed part is simply re-sent.
   */
  @Put(':uploadId/parts/:n')
  @HttpCode(HttpStatus.OK)
  async uploadPart(
    @CurrentUser('organizationId') orgId: string,
    @Param('uploadId') uploadId: string,
    @Param('n') n: string,
    @Body() body: unknown,
  ) {
    await this.uploads.assertEnabled(orgId);
    if (!Buffer.isBuffer(body) || body.length === 0) {
      throw new BadRequestException(
        'Send the part as the request body (Content-Type: application/octet-stream)',
      );
    }
    if (!/^\d{1,5}$/.test(n)) {
      throw new BadRequestException('The part number must be a whole number');
    }
    return this.uploads.uploadPart(orgId, uploadId, Number(n), body);
  }

  /** Joins the parts into the take file: take → uploaded, project → recorded. Returns the take. */
  @Post(':uploadId/complete')
  @HttpCode(HttpStatus.OK)
  async complete(
    @CurrentUser('organizationId') orgId: string,
    @Param('uploadId') uploadId: string,
  ) {
    await this.uploads.assertEnabled(orgId);
    return this.uploads.complete(orgId, uploadId);
  }

  /** Cancels an unfinished upload and removes its take (frees the take slot). */
  @Delete(':uploadId')
  async abort(
    @CurrentUser('organizationId') orgId: string,
    @Param('uploadId') uploadId: string,
  ) {
    await this.uploads.assertEnabled(orgId);
    return this.uploads.abort(orgId, uploadId);
  }
}
