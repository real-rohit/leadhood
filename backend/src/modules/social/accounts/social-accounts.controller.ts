import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { JwtAuthGuard } from '../../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../../core/auth/rbac/permissions.js';
import { CurrentUser } from '../../../shared/auth/decorators/current-user.decorator.js';
import type { SocialOAuthProvider } from '../../../core/database/schema/social.js';
import { SocialAccountsService } from './social-accounts.service.js';
import {
  MetaConnectDto,
  MetaSaveDto,
  SaveSocialOAuthAppDto,
} from './social-accounts.dto.js';
import { MetaConnectService } from './meta-connect.service.js';
import { SocialSetupStatusService } from './social-setup-status.service.js';

function parseProvider(value: string): SocialOAuthProvider {
  if (value === 'linkedin' || value === 'youtube') return value;
  throw new BadRequestException('Unknown provider');
}

/** LinkedIn / YouTube connections. Listing is open to marketers; changes are owner/admin. */
@Controller('social/accounts')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_MARKETING)
export class SocialAccountsController {
  constructor(private readonly accounts: SocialAccountsService) {}

  @Get()
  async list(@CurrentUser('organizationId') orgId: string) {
    return {
      providers: await this.accounts.providers(orgId),
      accounts: await this.accounts.list(orgId),
    };
  }

  @Post(':provider/connect')
  connect(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('provider') provider: string,
  ) {
    return this.accounts.connectUrl(
      orgId,
      { userId: userId ?? null, role },
      parseProvider(provider),
    );
  }

  /** The org's own LinkedIn / Google app keys, entered with the in-app setup guide. */
  @Put('apps/:provider')
  saveApp(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('provider') provider: string,
    @Body() dto: SaveSocialOAuthAppDto,
  ) {
    return this.accounts.saveOrgApp(
      orgId,
      { userId: userId ?? null, role },
      parseProvider(provider),
      dto,
    );
  }

  @Delete('apps/:provider')
  removeApp(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('role') role: string,
    @Param('provider') provider: string,
  ) {
    return this.accounts.removeOrgApp(orgId, { role }, parseProvider(provider));
  }

  @Delete(':id')
  disconnect(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.accounts.disconnect(orgId, { role }, id);
  }
}

/**
 * Where LinkedIn / Google send the browser after sign-in. No JWT here: the single-use state
 * (stored in Redis when the owner clicked Connect) says which org and user it belongs to.
 */
@Controller('social/oauth')
export class SocialOAuthCallbackController {
  constructor(private readonly accounts: SocialAccountsService) {}

  @Get(':provider/callback')
  async callback(
    @Param('provider') provider: string,
    @Query()
    query: {
      code?: string;
      state?: string;
      error?: string;
      error_description?: string;
    },
    @Res() res: FastifyReply,
  ) {
    const url = await this.accounts.handleCallback(parseProvider(provider), {
      code: typeof query.code === 'string' ? query.code : undefined,
      state: typeof query.state === 'string' ? query.state : undefined,
      error: typeof query.error === 'string' ? query.error : undefined,
      error_description:
        typeof query.error_description === 'string'
          ? query.error_description
          : undefined,
    });
    return res.redirect(url, 302);
  }
}

/** One Meta login for Facebook Pages + Instagram: connect, pick accounts, remove. */
@Controller('social/meta')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_MARKETING)
export class MetaConnectController {
  constructor(private readonly meta: MetaConnectService) {}

  @Get('status')
  status() {
    return this.meta.status();
  }

  @Post('connect')
  connect(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() dto: MetaConnectDto,
  ) {
    return this.meta.discover(
      orgId,
      { userId: userId ?? null, role },
      {
        code: dto.code,
        accessToken: dto.accessToken,
      },
    );
  }

  @Post('save')
  save(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() dto: MetaSaveDto,
  ) {
    return this.meta.save(
      orgId,
      { userId: userId ?? null, role },
      dto.sessionId,
      dto.selections,
    );
  }

  @Delete(':channel/:id')
  disconnect(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('role') role: string,
    @Param('channel') channel: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    if (channel !== 'facebook' && channel !== 'instagram') {
      throw new BadRequestException('Unknown channel');
    }
    return this.meta.disconnect(orgId, { role }, channel, id);
  }
}

/** Owner-facing checklist: which social keys exist and whether Meta events are arriving. */
@Controller('social/setup-status')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_MARKETING)
export class SocialSetupStatusController {
  constructor(private readonly setup: SocialSetupStatusService) {}

  @Get()
  status(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('role') role: string,
  ) {
    return this.setup.status(orgId, { role });
  }

  /** Asks Meta about each connected account (permissions, webhook fields). */
  @Post('live')
  live(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('role') role: string,
  ) {
    return this.setup.liveMetaCheck(orgId, { role });
  }
}
