import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { IsBoolean, IsObject, IsOptional, IsUUID } from 'class-validator';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { SuperAdminGuard } from '../../shared/auth/guards/super-admin.guard.js';
import { IsSuperAdmin } from '../../shared/auth/decorators/is-super-admin.decorator.js';
import { CurrentUser } from '../../shared/auth/decorators/current-user.decorator.js';
import { ConnectedAppsService } from './connected-apps.service.js';

export class UpdateConnectedAppDto {
  @IsBoolean()
  @IsOptional()
  enabled?: boolean;

  /** Only the keys sent change; checked against the provider's fields. */
  @IsObject()
  @IsOptional()
  settings?: Record<string, unknown>;
}

/** Settings → Connected Apps. Everyone sees status; owner/admin connect and change. */
@Controller('connected-apps')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard)
export class ConnectedAppsController {
  constructor(private readonly apps: ConnectedAppsService) {}

  @Get()
  overview(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('role') role: string,
  ) {
    return this.apps.overview(orgId, role);
  }

  @Get(':provider')
  get(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('role') role: string,
    @Param('provider') provider: string,
  ) {
    return this.apps.get(orgId, role, provider);
  }

  @Get(':provider/activity')
  activity(
    @CurrentUser('organizationId') orgId: string,
    @Param('provider') provider: string,
    @Query('limit') limit?: string,
  ) {
    return this.apps.activity(orgId, provider, Number(limit) || 50);
  }

  @Post(':provider/connect')
  connect(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('provider') provider: string,
  ) {
    return this.apps.connectUrl(orgId, { userId: userId ?? null, role }, provider);
  }

  @Patch(':provider')
  update(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('provider') provider: string,
    @Body() dto: UpdateConnectedAppDto,
  ) {
    return this.apps.update(orgId, { userId: userId ?? null, role }, provider, dto);
  }

  @Post(':provider/refresh-tools')
  refreshTools(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('provider') provider: string,
  ) {
    return this.apps.refreshTools(orgId, { userId: userId ?? null, role }, provider);
  }

  @Delete(':provider')
  disconnect(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('provider') provider: string,
  ) {
    return this.apps.disconnect(orgId, { userId: userId ?? null, role }, provider);
  }
}

export class SetSharedConnectedAppDto {
  /** The organization whose own connection every organization uses. */
  @IsUUID()
  organizationId!: string;
}

/**
 * Super Admin → platform-shared Connected Apps: one organization's own OAuth connection (e.g.
 * HeyGen) used by every organization that has not connected the service itself.
 */
@Controller('admin/connected-apps/shared')
@UseGuards(JwtAuthGuard, SuperAdminGuard)
@IsSuperAdmin()
export class ConnectedAppsSharedAdminController {
  constructor(private readonly apps: ConnectedAppsService) {}

  @Get()
  list() {
    return this.apps.sharedOverview();
  }

  @Put(':provider')
  set(
    @CurrentUser('id') userId: string,
    @Param('provider') provider: string,
    @Body() dto: SetSharedConnectedAppDto,
  ) {
    return this.apps.setShared(provider, dto.organizationId, userId ?? null);
  }

  @Delete(':provider')
  clear(@CurrentUser('id') userId: string, @Param('provider') provider: string) {
    return this.apps.setShared(provider, null, userId ?? null);
  }
}

/**
 * Where a service sends the browser after sign-in. No JWT here: the single-use state (stored in
 * Redis when the owner clicked Connect) says which org, user and service it belongs to.
 */
@Controller('connected-apps/oauth')
export class ConnectedAppsOAuthCallbackController {
  constructor(private readonly apps: ConnectedAppsService) {}

  /** OAuth Client ID Metadata Document (public; services fetch it to check our redirect URL). */
  @Get('client-metadata.json')
  clientMetadata(@Res() res: FastifyReply) {
    return res
      .header('content-type', 'application/json')
      .header('cache-control', 'public, max-age=300')
      .send(this.apps.clientMetadataDocument());
  }

  /** First stop after Connect: pins the sign-in to this browser, then goes to the service. */
  @Get('start')
  async start(
    @Query() query: { state?: string; b?: string },
    @Res() res: FastifyReply,
  ) {
    const str = (v: unknown) => (typeof v === 'string' ? v : undefined);
    const { url, cookie } = await this.apps.startSignIn({ state: str(query.state), b: str(query.b) });
    if (cookie) res.header('set-cookie', cookie);
    return res.redirect(url, 302);
  }

  @Get('callback')
  async callback(
    @Query()
    query: { code?: string; state?: string; error?: string; error_description?: string },
    @Req() req: FastifyRequest,
    @Res() res: FastifyReply,
  ) {
    const str = (v: unknown) => (typeof v === 'string' ? v : undefined);
    const url = await this.apps.handleCallback(
      {
        code: str(query.code),
        state: str(query.state),
        error: str(query.error),
        error_description: str(query.error_description),
      },
      req.headers.cookie,
    );
    res.header('set-cookie', this.apps.clearBindingCookie());
    return res.redirect(url, 302);
  }
}
