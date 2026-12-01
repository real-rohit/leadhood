import { Body, Controller, Get, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../../core/auth/rbac/permissions.js';
import { CurrentUser } from '../../../shared/auth/decorators/current-user.decorator.js';
import { TradingService } from '../trading.service.js';
import { TradeRelayService } from './trade-relay.service.js';

/** Relay routes (CONTRACT.md REST, part A). */
@Controller('trading')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_LEADS)
export class TradeRelayController {
  constructor(
    private readonly relay: TradeRelayService,
    private readonly trading: TradingService,
  ) {}

  @Get('deals/:id/relay')
  async list(@CurrentUser('organizationId') orgId: string, @CurrentUser('id') userId: string, @CurrentUser('role') role: string, @Param('id', ParseUUIDPipe) id: string) {
    await this.trading.getDealRow(orgId, id, { userId, role });
    return this.relay.list(orgId, id);
  }

  @Post('deals/:id/relay')
  async ask(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { question: string; dryRun?: boolean },
  ) {
    await this.trading.getDealRow(orgId, id, { userId, role });
    return this.relay.ask(orgId, id, String(body?.question ?? ''), null, { dryRun: body?.dryRun === true });
  }
}
