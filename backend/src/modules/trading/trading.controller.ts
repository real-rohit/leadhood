import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../core/auth/rbac/permissions.js';
import { CurrentUser } from '../../shared/auth/decorators/current-user.decorator.js';
import type { TradeStage } from '../../core/database/schema/index.js';
import { TradingService, type CreateTradeDealInput } from './trading.service.js';

/** Trading desk core routes (/v1/trading/...). Feature routes live in their own controllers. */
@Controller('trading')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_LEADS)
export class TradingController {
  constructor(private readonly trading: TradingService) {}

  @Get('settings')
  settings(@CurrentUser('organizationId') orgId: string) {
    return this.trading.getSettings(orgId);
  }

  @Patch('settings')
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  updateSettings(@CurrentUser('organizationId') orgId: string, @Body() body: Record<string, unknown>) {
    return this.trading.updateSettings(orgId, body ?? {});
  }

  @Get('deals')
  list(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Query() q: { stage?: string; ownerUserId?: string; from?: string; to?: string; limit?: string; offset?: string },
  ) {
    return this.trading.listDeals(orgId, { ...q, limit: Number(q.limit) || undefined, offset: Number(q.offset) || undefined }, { userId, role });
  }

  @Post('deals')
  create(@CurrentUser('organizationId') orgId: string, @CurrentUser('id') userId: string, @Body() body: CreateTradeDealInput) {
    return this.trading.createDeal(orgId, { ...body, source: body?.source ?? 'manual' }, 'human', userId);
  }

  @Get('deals/:id')
  get(@CurrentUser('organizationId') orgId: string, @CurrentUser('id') userId: string, @CurrentUser('role') role: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.trading.getDeal(orgId, id, { userId, role });
  }

  /** Manual stage change by a person (pause, resume, lost, skip ahead where allowed). */
  @Post('deals/:id/stage')
  async stage(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { to: TradeStage; reason?: string },
  ) {
    await this.trading.getDealRow(orgId, id, { userId, role });
    return this.trading.transition(orgId, id, { to: body.to, actor: 'human', actorUserId: userId, reason: body.reason ?? null });
  }
}
