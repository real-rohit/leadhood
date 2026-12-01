import { Body, Controller, Get, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../../core/auth/rbac/permissions.js';
import { CurrentUser } from '../../../shared/auth/decorators/current-user.decorator.js';
import type { TradeNegotiationSide } from '../../../core/database/schema/index.js';
import { TradingService } from '../trading.service.js';
import { TradeNegotiationService } from './trade-negotiation.service.js';

/** Negotiation routes (CONTRACT.md REST, part A). */
@Controller('trading')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_LEADS)
export class TradeNegotiationController {
  constructor(
    private readonly negotiation: TradeNegotiationService,
    private readonly trading: TradingService,
  ) {}

  @Get('deals/:id/negotiation')
  async get(@CurrentUser('organizationId') orgId: string, @CurrentUser('id') userId: string, @CurrentUser('role') role: string, @Param('id', ParseUUIDPipe) id: string) {
    await this.trading.getDealRow(orgId, id, { userId, role });
    return this.negotiation.getNegotiation(orgId, id);
  }

  @Post('deals/:id/negotiate')
  async negotiate(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { side: TradeNegotiationSide; offer: number; dryRun?: boolean },
  ) {
    await this.trading.getDealRow(orgId, id, { userId, role });
    const side: TradeNegotiationSide = body?.side === 'vendor' ? 'vendor' : 'customer';
    return this.negotiation.onOffer(orgId, id, { side, offer: Number(body?.offer), dryRun: body?.dryRun === true, actorUserId: userId });
  }
}
