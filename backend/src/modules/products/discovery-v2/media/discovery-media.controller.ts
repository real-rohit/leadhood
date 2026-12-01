import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import { PermissionsGuard } from '../../../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../../../core/auth/rbac/permissions.js';
import { JwtAuthGuard } from '../../../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../../../shared/auth/guards/organization-role.guard.js';
import {
  DiscoveryMediaService,
  type MediaActor,
} from './discovery-media.service.js';
import { parseTestBody } from './media-input.util.js';
import { ProductVideoIndexService } from './product-video-index.service.js';
import { ffmpegAvailable } from './media-ffmpeg.util.js';

export function mediaActor(
  req: any,
  via: MediaActor['via'] = 'web',
): MediaActor {
  return {
    userId: req?.user?.id ?? null,
    role: String(req?.user?.role || req?.membership?.role || ''),
    via,
  };
}

const num = (v: unknown) =>
  typeof v === 'number' && Number.isFinite(v) ? v : undefined;
const ids = (v: unknown) =>
  Array.isArray(v)
    ? v.filter((x): x is string => typeof x === 'string')
    : undefined;

/**
 * Discovery engine v2, photo / voice note / video (package D4). Settings, the test box and the
 * product-video indexing runs, under /products/discovery-media. Reading and testing need
 * MANAGE_SETTINGS (the product discovery screen's permission); changing settings and runs are
 * owner / admin only (checked in the services, shared with MCP).
 */
@Controller('products/discovery-media')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_SETTINGS)
export class DiscoveryMediaController {
  constructor(
    private readonly media: DiscoveryMediaService,
    private readonly videos: ProductVideoIndexService,
  ) {}

  @Get('settings')
  async settings(@Request() req: any) {
    const s = await this.media.getSettings(req.organizationId);
    return { ...s, ffmpeg: await ffmpegAvailable() };
  }

  @Post('settings')
  update(@Request() req: any, @Body() body: Record<string, unknown>) {
    return this.media.updateSettings(
      req.organizationId,
      mediaActor(req),
      body || {},
    );
  }

  /** Test a photo, a voice note or a video as engine v2 would read it (nothing is sent or saved). */
  @Post('test')
  test(@Request() req: any, @Body() body: Record<string, unknown>) {
    return this.media.testMedia({
      organizationId: req.organizationId,
      ...parseTestBody(body || {}),
    });
  }

  @Get('video-index/estimate')
  estimate(
    @Request() req: any,
    @Query('onlyMissing') onlyMissing?: string,
    @Query('limit') limit?: string,
  ) {
    return this.videos.estimate(req.organizationId, {
      onlyMissing: onlyMissing === 'true',
      limit: limit ? Number(limit) : undefined,
    });
  }

  @Get('video-index/runs')
  runs(@Request() req: any) {
    return this.videos.list(req.organizationId);
  }

  @Get('video-index/runs/:id')
  run(@Request() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.videos.get(req.organizationId, id);
  }

  @Post('video-index/runs')
  start(@Request() req: any, @Body() body: Record<string, unknown>) {
    return this.videos.start(req.organizationId, mediaActor(req), {
      dryRun: body?.dryRun === true,
      budgetUsd: num(body?.budgetUsd),
      productIds: ids(body?.productIds),
      limit: num(body?.limit),
      onlyMissing: body?.onlyMissing === true,
    });
  }

  @Post('video-index/runs/:id/pause')
  pause(@Request() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.videos.pause(req.organizationId, mediaActor(req), id);
  }

  @Post('video-index/runs/:id/resume')
  resume(@Request() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.videos.resume(req.organizationId, mediaActor(req), id);
  }

  @Post('video-index/runs/:id/cancel')
  cancel(@Request() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.videos.cancel(req.organizationId, mediaActor(req), id);
  }
}
