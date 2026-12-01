import {
  BadRequestException,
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
import { StudioBackgroundService } from './studio-background.service.js';

function confirmOf(v: unknown): number | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0)
    throw new BadRequestException('confirmCostUsd must be the estimated cost (a number, 0 or more).');
  return v;
}

/**
 * New background behind the speaker of a selfie / talking-head video (green screen, AI portrait
 * cut-out or soft blur; colour, picture, clip, backdrop or AI picture; AI fine-tune; fully AI).
 * Same guard as the rest of the studio.
 */
@Controller('video-studio')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_MARKETING)
export class StudioBackgroundController {
  constructor(private readonly backgrounds: StudioBackgroundService) {}

  /** Every option with its price, the backdrops, the brand colour and the current background. */
  @Get('projects/:id/background')
  options(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.backgrounds.options(orgId, id);
  }

  /** Body: { choice }. The cost of this choice now (what the person confirms). */
  @Post('projects/:id/background/quote')
  @HttpCode(HttpStatus.OK)
  quote(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { choice?: unknown },
  ) {
    return this.backgrounds.quote(orgId, id, body?.choice);
  }

  /** Body: { choice? }. A still of the video (and of the choice when given) + the key colour. Free. */
  @Post('projects/:id/background/preview')
  @HttpCode(HttpStatus.OK)
  preview(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { choice?: unknown },
  ) {
    return this.backgrounds.preview(orgId, id, body?.choice);
  }

  /** Body: { choice, confirmCostUsd? }. Paid choices need confirmCostUsd ≥ the quote. */
  @Post('projects/:id/background')
  @HttpCode(HttpStatus.OK)
  apply(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { choice?: unknown; confirmCostUsd?: unknown },
  ) {
    return this.backgrounds.apply(
      orgId,
      userId ?? null,
      id,
      body?.choice,
      confirmOf(body?.confirmCostUsd),
    );
  }

  /** Raw bytes (application/octet-stream) of a background picture or clip; ?mimeType=image/png. */
  @Put('projects/:id/background/upload')
  @HttpCode(HttpStatus.OK)
  upload(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('mimeType') mimeType: string,
    @Body() body: unknown,
  ) {
    return this.backgrounds.upload(orgId, id, body, mimeType);
  }

  @Delete('projects/:id/background')
  remove(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.backgrounds.remove(orgId, id);
  }
}
