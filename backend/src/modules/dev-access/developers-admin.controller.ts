import { Body, Controller, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post, Query, Request, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { PlatformOwnerGuard } from '../bot-command-center/platform-owner.guard.js';
import { DevAccessService, type DevAdminActor } from './dev-access.service.js';
import { PasskeysService } from './passkeys.service.js';

const actorOf = (req: any): DevAdminActor => ({
  userId: req.user?.userId ?? req.user?.id,
  elevated: !!req.user?.superAdminElevation,
});

type Confirmed = { challengeId?: unknown; response?: unknown };

/**
 * System Console → Developers: the platform owner (CTO) only. Who can reach Leadhood prod (SSH
 * keys synced to the host, Coolify, dev tokens), and Freeze / Unfreeze / Delete for any user.
 * Every change needs the CTO's passkey (`POST confirm/options`, then `{ challengeId, response }`
 * in the body), and goes into the audit log. Not on MCP on purpose: an MCP key is a long-lived
 * bearer token without a passkey.
 */
@Controller('platform-owner/developers')
@UseGuards(JwtAuthGuard, PlatformOwnerGuard)
export class DevelopersAdminController {
  constructor(
    private readonly dev: DevAccessService,
    private readonly passkeys: PasskeysService,
  ) {}

  /** The CTO's passkey must answer before any change. */
  private async confirm(req: any, body: Confirmed | undefined) {
    await this.passkeys.verifyAuth('confirm', body ?? {}, actorOf(req).userId);
  }

  @Get()
  list(@Request() req: any) {
    return this.dev.list(actorOf(req));
  }

  /** ?q=name/email/phone &status=all|active|frozen|deleted */
  @Get('users')
  users(@Request() req: any, @Query('q') q?: string, @Query('status') status?: string) {
    return this.dev.searchUsers(actorOf(req), q, status);
  }

  /** ?action=user_frozen … &limit=200 */
  @Get('audit')
  audit(@Request() req: any, @Query('action') action?: string, @Query('limit') limit?: string) {
    return this.dev.auditLog(actorOf(req), action, limit);
  }

  @Post('confirm/options')
  @HttpCode(200)
  confirmOptions(@Request() req: any, @Headers('origin') origin?: string) {
    return this.passkeys.authOptions('confirm', origin, actorOf(req).userId);
  }

  @Post(':userId/mark')
  @HttpCode(200)
  async mark(@Request() req: any, @Param('userId', ParseUUIDPipe) userId: string, @Body() body: Confirmed) {
    await this.confirm(req, body);
    return this.dev.markDeveloper(actorOf(req), userId);
  }

  @Post('ssh-keys/:id/remove')
  @HttpCode(200)
  async removeKey(@Request() req: any, @Param('id', ParseUUIDPipe) id: string, @Body() body: Confirmed) {
    await this.confirm(req, body);
    return this.dev.removeSshKey(actorOf(req), id);
  }

  /** { status: none | requested | invited | active | remove_pending | removed } */
  @Post(':userId/coolify')
  @HttpCode(200)
  async coolify(@Request() req: any, @Param('userId', ParseUUIDPipe) userId: string, @Body() body: Confirmed & { status?: unknown }) {
    await this.confirm(req, body);
    return this.dev.setCoolifyStatus(actorOf(req), userId, body?.status);
  }

  @Post(':userId/remove-all')
  @HttpCode(200)
  async removeAll(@Request() req: any, @Param('userId', ParseUUIDPipe) userId: string, @Body() body: Confirmed) {
    await this.confirm(req, body);
    return this.dev.removeAll(actorOf(req), userId);
  }

  /** { reason? } */
  @Post(':userId/freeze')
  @HttpCode(200)
  async freeze(@Request() req: any, @Param('userId', ParseUUIDPipe) userId: string, @Body() body: Confirmed & { reason?: unknown }) {
    await this.confirm(req, body);
    return this.dev.freezeUser(actorOf(req), userId, body?.reason);
  }

  @Post(':userId/unfreeze')
  @HttpCode(200)
  async unfreeze(@Request() req: any, @Param('userId', ParseUUIDPipe) userId: string, @Body() body: Confirmed) {
    await this.confirm(req, body);
    return this.dev.unfreezeUser(actorOf(req), userId);
  }

  /** { reason? } — for good (soft delete, business data kept). */
  @Post(':userId/delete')
  @HttpCode(200)
  async remove(@Request() req: any, @Param('userId', ParseUUIDPipe) userId: string, @Body() body: Confirmed & { reason?: unknown }) {
    await this.confirm(req, body);
    return this.dev.deleteUser(actorOf(req), userId, body?.reason);
  }
}
