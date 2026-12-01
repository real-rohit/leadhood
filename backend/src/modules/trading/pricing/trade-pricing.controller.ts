import { Body, Controller, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../../core/auth/rbac/permissions.js';
import { CurrentUser } from '../../../shared/auth/decorators/current-user.decorator.js';
import { TradingService } from '../trading.service.js';
import { TradePricingService } from './trade-pricing.service.js';

/** Customer quote route (CONTRACT.md REST, part A). An owner, admin or named approver sending it counts as the approval; other traders still need one for section 15 triggers (e.g. below the floor). */
@Controller('trading')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_LEADS)
export class TradePricingController {
  constructor(
    private readonly pricing: TradePricingService,
    private readonly trading: TradingService,
  ) {}

  @Post('deals/:id/customer-quote')
  async customerQuote(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { quoteId?: string; rate?: number; dryRun?: boolean },
  ) {
    await this.trading.getDealRow(orgId, id, { userId, role });
    const settings = await this.trading.getSettings(orgId);
    const canApprove = role === 'owner' || role === 'admin' || settings.approverUserIds.includes(userId);
    const dryRun = body?.dryRun === true;
    return this.pricing.sendCustomerQuote(orgId, id, {
      quoteId: body?.quoteId ?? null,
      rate: body?.rate != null ? Number(body.rate) : null,
      dryRun,
      actorUserId: userId,
      // A preview always lists the approvals this rate triggers, so the person sees them even when they can approve.
      approved: dryRun ? false : canApprove,
    });
  }
}
