import { Body, Controller, Get, NotFoundException, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { JwtAuthGuard } from '../../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../../core/auth/rbac/permissions.js';
import { CurrentUser } from '../../../shared/auth/decorators/current-user.decorator.js';
import { DatabaseService } from '../../../core/database/database.service.js';
import { tradeDealItems, tradeVendorQuotes } from '../../../core/database/schema/index.js';
import { TradingService } from '../trading.service.js';
import { TradeSourcingService } from './trade-sourcing.service.js';

type Viewer = { userId: string; role: string };

/** Sourcing routes (CONTRACT.md REST, part A): RFQs, ranked vendors, quote comparison, pick, intake. */
@Controller('trading')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_LEADS)
export class TradeSourcingController {
  constructor(
    private readonly sourcing: TradeSourcingService,
    private readonly trading: TradingService,
    private readonly db: DatabaseService,
  ) {}

  private async itemDeal(orgId: string, itemId: string, viewer: Viewer) {
    const [it] = await this.db.db.select({ dealId: tradeDealItems.dealId }).from(tradeDealItems).where(and(eq(tradeDealItems.id, itemId), eq(tradeDealItems.organizationId, orgId))).limit(1);
    if (!it) throw new NotFoundException('Deal item not found.');
    await this.trading.getDealRow(orgId, it.dealId, viewer);
  }

  @Get('deals/:id/rfqs')
  async rfqs(@CurrentUser('organizationId') orgId: string, @CurrentUser('id') userId: string, @CurrentUser('role') role: string, @Param('id', ParseUUIDPipe) id: string) {
    await this.trading.getDealRow(orgId, id, { userId, role });
    return this.sourcing.listRfqs(orgId, id);
  }

  @Post('items/:itemId/rfq')
  async rfq(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('itemId', ParseUUIDPipe) itemId: string,
    @Body() body: { vendorLeadIds?: string[]; topN?: number; dryRun?: boolean },
  ) {
    await this.itemDeal(orgId, itemId, { userId, role });
    return this.sourcing.sendRfq(orgId, itemId, { vendorLeadIds: Array.isArray(body?.vendorLeadIds) ? body.vendorLeadIds : undefined, topN: Number(body?.topN) || undefined, dryRun: body?.dryRun === true });
  }

  @Get('items/:itemId/vendors')
  async vendors(@CurrentUser('organizationId') orgId: string, @CurrentUser('id') userId: string, @CurrentUser('role') role: string, @Param('itemId', ParseUUIDPipe) itemId: string) {
    await this.itemDeal(orgId, itemId, { userId, role });
    return this.sourcing.rankVendors(orgId, itemId);
  }

  @Get('deals/:id/quotes')
  async quotes(@CurrentUser('organizationId') orgId: string, @CurrentUser('id') userId: string, @CurrentUser('role') role: string, @Param('id', ParseUUIDPipe) id: string) {
    await this.trading.getDealRow(orgId, id, { userId, role });
    return this.sourcing.listQuotes(orgId, id);
  }

  @Post('quotes/:quoteId/pick')
  async pick(@CurrentUser('organizationId') orgId: string, @CurrentUser('id') userId: string, @CurrentUser('role') role: string, @Param('quoteId', ParseUUIDPipe) quoteId: string) {
    const [q] = await this.db.db.select({ dealId: tradeVendorQuotes.dealId }).from(tradeVendorQuotes).where(and(eq(tradeVendorQuotes.id, quoteId), eq(tradeVendorQuotes.organizationId, orgId))).limit(1);
    if (!q) throw new NotFoundException('Quote not found.');
    await this.trading.getDealRow(orgId, q.dealId, { userId, role });
    return this.sourcing.pickQuote(orgId, quoteId, { actor: 'human', userId });
  }

  /** Start a sourcing deal from a customer photo / message (the inbox "Source this" action). */
  @Post('intake')
  intake(@CurrentUser('organizationId') orgId: string, @CurrentUser('id') userId: string, @Body() body: { conversationId: string; messageId: string }) {
    return this.sourcing.startFromMessage(orgId, String(body?.conversationId ?? ''), String(body?.messageId ?? ''), { actorUserId: userId });
  }
}
