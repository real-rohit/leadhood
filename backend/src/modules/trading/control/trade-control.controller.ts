import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../../core/auth/rbac/permissions.js';
import { CurrentUser } from '../../../shared/auth/decorators/current-user.decorator.js';
import { TradingService } from '../trading.service.js';
import { TradeApprovalsService } from './trade-approvals.service.js';
import { TradeControlService } from './trade-control.service.js';
import type { ApprovalDecision } from './approval-reply.util.js';

const MANAGERS = ['owner', 'admin'];

/** Control routes (/trading/...): approvals, today board, P&L, vendor scorecard, autonomy suggestions. */
@Controller('trading')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_LEADS)
export class TradeControlController {
  constructor(
    private readonly trading: TradingService,
    private readonly approvals: TradeApprovalsService,
    private readonly control: TradeControlService,
  ) {}

  @Get('approvals')
  async list(@CurrentUser('organizationId') orgId: string, @CurrentUser('id') userId: string, @CurrentUser('role') role: string, @Query() q: { status?: string; dealId?: string; limit?: string }) {
    if (q.dealId) await this.trading.getDealRow(orgId, q.dealId, { userId, role });
    const rows = await this.approvals.list(orgId, { status: q.status, dealId: q.dealId, limit: Number(q.limit) || undefined });
    if (MANAGERS.includes(role)) return rows;
    // Members see approvals of their own deals only.
    const own = new Set((await this.trading.listDeals(orgId, { limit: 200 }, { userId, role })).items.map((d) => d.id));
    return rows.filter((r) => own.has(r.dealId));
  }

  @Post('approvals')
  @HttpCode(200)
  async request(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() body: { dealId?: string; trigger?: string; contextLine?: string; payload?: Record<string, unknown> },
  ) {
    if (!body?.dealId) throw new BadRequestException('Give the deal.');
    await this.trading.getDealRow(orgId, body.dealId, { userId, role });
    return this.approvals.request(orgId, body.dealId, { trigger: String(body.trigger ?? ''), contextLine: String(body.contextLine ?? ''), payload: body.payload ?? {} });
  }

  @Post('approvals/:id/decide')
  @HttpCode(200)
  decide(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { decision?: ApprovalDecision; counter?: number; note?: string },
  ) {
    return this.approvals.decide(orgId, id, { decision: body?.decision as ApprovalDecision, counter: body?.counter ?? null, note: body?.note ?? null, userId, via: 'web' });
  }

  @Get('today')
  today(@CurrentUser('organizationId') orgId: string, @CurrentUser('id') userId: string, @CurrentUser('role') role: string) {
    return this.control.today(orgId, { userId, role });
  }

  @Get('pnl')
  pnl(@CurrentUser('organizationId') orgId: string, @CurrentUser('id') userId: string, @CurrentUser('role') role: string, @Query() q: { from?: string; to?: string }) {
    return this.control.pnl(orgId, q ?? {}, { userId, role });
  }

  @Get('vendor-scorecard')
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  scorecard(@CurrentUser('organizationId') orgId: string, @Query('vendorLeadId') vendorLeadId?: string) {
    return this.control.vendorScorecards(orgId, vendorLeadId || undefined);
  }

  /** settings.tradingOps: daily brief on/off + hour, transporters for transport rate requests. */
  @Get('ops-settings')
  opsSettings(@CurrentUser('organizationId') orgId: string) {
    return this.control.getOps(orgId);
  }

  /** Body: { briefEnabled?, briefHour? (0-23), transporterLeadIds? (≤10) }. Owner / admin only. */
  @Patch('ops-settings')
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  updateOpsSettings(@CurrentUser('organizationId') orgId: string, @CurrentUser('role') role: string, @CurrentUser('isSuperAdmin') isSuperAdmin: boolean | undefined, @Body() body: unknown) {
    if (!MANAGERS.includes(role) && !isSuperAdmin) throw new ForbiddenException('Only an owner or admin can change trading settings.');
    return this.control.updateOps(orgId, body);
  }

  @Get('autonomy-suggestions')
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  suggestions(@CurrentUser('organizationId') orgId: string) {
    return this.control.promotionSuggestions(orgId);
  }
}
