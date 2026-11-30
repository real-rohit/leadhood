import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Request, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../core/auth/rbac/permissions.js';
import { SuperAdminGuard } from '../../shared/auth/guards/super-admin.guard.js';
import { IsSuperAdmin } from '../../shared/auth/decorators/is-super-admin.decorator.js';
import { RequireRole } from '../../shared/auth/decorators/require-role.decorator.js';
import { AiCoreService } from './services/ai-core.service.js';
import { AiCreditsService } from './services/ai-credits.service.js';
import { AiTopupsService } from './services/ai-topups.service.js';
import { AiPlatformAdminService } from './services/ai-platform-admin.service.js';
import { AiOnboardingCostsService } from './services/ai-onboarding-costs.service.js';
import { VendorPricesService, type VendorPriceReviewAction } from './services/vendor-prices.service.js';
import { customerCreditView } from './utils/ai-credits-view.util.js';

const userIdOf = (req: any): string | null => req.user?.userId ?? req.user?.id ?? null;

/** AI credits of the signed-in workspace (banner for every member; details and top-ups for billing). */
@Controller('ai/credits')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
export class AiCreditsController {
  constructor(
    private readonly aiCore: AiCoreService,
    private readonly credits: AiCreditsService,
    private readonly topups: AiTopupsService,
  ) {}

  /** Short status for the dashboard / phone banner (any member). Credits only, never money. */
  @Get()
  async status(@Request() req: any) {
    return customerCreditView(await this.aiCore.creditStatus(req.organizationId));
  }

  /**
   * Header widget (owner / admin): credits used today, this week (from Monday) and this month in
   * India time, the quota, top-up credits and the next step. Credits only, never money.
   */
  @Get('summary')
  @RequireRole('owner', 'admin')
  async summary(@Request() req: any) {
    const orgId = req.organizationId;
    return this.credits.spendSummary(orgId, await this.aiCore.creditStatus(orgId));
  }

  /** Settings → Plan & Billing → AI credits card. */
  @Get('details')
  @RequirePermissions(Permission.MANAGE_BILLING)
  async details(@Request() req: any) {
    const orgId = req.organizationId;
    const [status, usage, costs, packs, history] = await Promise.all([
      this.aiCore.creditStatus(orgId),
      this.credits.usageByArea(orgId),
      this.credits.actionCosts(),
      this.topups.packsFor(orgId),
      this.topups.list(orgId),
    ]);
    return {
      ...customerCreditView(status),
      usageByArea: usage,
      actionCosts: costs,
      topup: packs,
      topups: history.map((t) => ({ ...t, credits: Number(t.credits), creditsLeft: Number(t.creditsLeft) })),
    };
  }

  /** { packId } → Razorpay payment link for a credit pack. */
  @Post('topups')
  @HttpCode(200)
  @RequirePermissions(Permission.MANAGE_BILLING)
  createTopup(@Request() req: any, @Body() body: { packId?: string }) {
    return this.topups.create(req.organizationId, body?.packId, userIdOf(req));
  }

  /** "I have paid": checks Razorpay and adds the credits when the payment is in. */
  @Post('topups/:id/refresh')
  @HttpCode(200)
  @RequirePermissions(Permission.MANAGE_BILLING)
  refreshTopup(@Request() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.topups.refresh(req.organizationId, id);
  }
}

/**
 * Onboarding cost report inside Leadhood's own workspace (owner / admin only; every other workspace
 * gets a 403). The System Console has the same report under admin/ai-platform/onboarding-costs.
 */
@Controller('ai/onboarding-costs')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard)
export class AiOnboardingCostsController {
  constructor(private readonly costs: AiOnboardingCostsService) {}

  /** { allowed } — whether to show the menu entry (never an error). */
  @Get('access')
  async access(@Request() req: any) {
    return { allowed: await this.costs.canSeeInOrg(req.organizationId, req.user?.role) };
  }

  /** ?from=YYYY-MM-DD&to=YYYY-MM-DD&plan=starter */
  @Get()
  async report(@Request() req: any, @Query() q: Record<string, string>) {
    await this.costs.assertCanSeeInOrg(req.organizationId, req.user?.role);
    return this.costs.report(q);
  }

  /** Same filters → { filename, csv }. */
  @Get('csv')
  async csv(@Request() req: any, @Query() q: Record<string, string>) {
    await this.costs.assertCanSeeInOrg(req.organizationId, req.user?.role);
    return this.costs.csv(q);
  }
}

/** System Console → AI platform (super admins). */
@Controller('admin/ai-platform')
@UseGuards(JwtAuthGuard, SuperAdminGuard)
@IsSuperAdmin()
export class AdminAiPlatformController {
  constructor(
    private readonly admin: AiPlatformAdminService,
    private readonly aiCore: AiCoreService,
    private readonly topups: AiTopupsService,
    private readonly onboardingCosts: AiOnboardingCostsService,
    private readonly vendorPrices: VendorPricesService,
  ) {}

  @Get()
  view() {
    return this.admin.view();
  }

  /** Higgsfield + HeyGen (platform-only): platform keys set?, HeyGen platform mode, shared HeyGen connection. */
  @Get('media-status')
  mediaStatus() {
    return this.admin.mediaStatus();
  }

  /** Same body as PUT /ai/settings/models (providerKeys, serviceModels, models…) plus mediaKeys / mediaModels. */
  @Put('models')
  saveModels(@Request() req: any, @Body() body: Record<string, unknown>) {
    return this.admin.saveModels(body ?? {}, userIdOf(req));
  }

  /** { purpose?: chat | transcription | image, provider } → models the platform key can use. */
  @Post('models/list')
  @HttpCode(200)
  async listModels(@Body() body: { provider?: string; purpose?: 'chat' | 'transcription' | 'image' }) {
    const view = await this.admin.view();
    return this.aiCore.getPlatformModels(body?.provider || view.models.provider, body?.purpose ?? 'chat');
  }

  /** { enabled?, byokMode?, byokOrgs? } */
  @Put('settings')
  savePlatform(@Request() req: any, @Body() body: Record<string, unknown>) {
    return this.admin.savePlatform(body ?? {}, userIdOf(req));
  }

  @Put('credits')
  saveCredits(@Request() req: any, @Body() body: Record<string, unknown>) {
    return this.admin.saveCredits(body ?? {}, userIdOf(req));
  }

  /** { organizationId, dryRun? } — copy that org's keys + models to the platform (dry run first). */
  @Post('copy-from-org')
  @HttpCode(200)
  copyFromOrg(@Request() req: any, @Body() body: { organizationId?: string; dryRun?: boolean }) {
    return this.admin.copyFromOrg(String(body?.organizationId || ''), body?.dryRun !== false, userIdOf(req));
  }

  @Get('usage')
  usage() {
    return this.admin.usage();
  }

  /** Onboarding cost report: ?from=YYYY-MM-DD&to=YYYY-MM-DD&plan=starter */
  @Get('onboarding-costs')
  onboardingCostReport(@Query() q: Record<string, string>) {
    return this.onboardingCosts.report(q);
  }

  /** Same filters → { filename, csv }. */
  @Get('onboarding-costs/csv')
  onboardingCostCsv(@Query() q: Record<string, string>) {
    return this.onboardingCosts.csv(q);
  }

  /** Vendor prices: our price, the live feed price, what is billed, source, fetched at, status. */
  @Get('vendor-prices')
  vendorPriceView() {
    return this.vendorPrices.view();
  }

  /** Fetch the price feeds now (the daily job does the same). */
  @Post('vendor-prices/refresh')
  @HttpCode(200)
  refreshVendorPrices(@Request() req: any) {
    return this.vendorPrices.sync({ by: userIdOf(req) });
  }

  /** { key, action: approve | clear_approval | verified, note? } */
  @Post('vendor-prices/review')
  @HttpCode(200)
  reviewVendorPrice(@Request() req: any, @Body() body: { key?: string; action?: string; note?: string }) {
    return this.vendorPrices.review(String(body?.key || ''), body?.action as VendorPriceReviewAction, userIdOf(req), body?.note ?? null);
  }

  @Get('topups')
  listTopups() {
    return this.topups.listAll();
  }

  /** { credits, reason } — add (+) or remove (−) credits for this period. */
  @Post('orgs/:id/adjust')
  @HttpCode(200)
  adjust(@Request() req: any, @Param('id', ParseUUIDPipe) id: string, @Body() body: { credits?: unknown; reason?: unknown }) {
    return this.admin.adjust(id, body?.credits, body?.reason, userIdOf(req));
  }

  /** { mode: inherit | off | optional | required } */
  @Put('orgs/:id/byok')
  setByok(@Request() req: any, @Param('id', ParseUUIDPipe) id: string, @Body() body: { mode?: unknown }) {
    return this.admin.setOrgByok(id, body?.mode ?? null, userIdOf(req));
  }
}
