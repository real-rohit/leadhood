import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Request, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { SuperAdminGuard } from '../../shared/auth/guards/super-admin.guard.js';
import { IsSuperAdmin } from '../../shared/auth/decorators/is-super-admin.decorator.js';
import { CurrentUser } from '../../shared/auth/decorators/current-user.decorator.js';
import { LeadsService } from '../leads/leads.service.js';
import { SignupWatchService } from './signup-watch.service.js';
import { SalesFunnelService } from './sales-funnel.service.js';

/** System Console: which workspace receives Leadhood's own sales leads. */
@Controller('admin/sales-funnel')
@UseGuards(JwtAuthGuard, SuperAdminGuard)
@IsSuperAdmin()
export class AdminSalesFunnelController {
  constructor(private readonly funnel: SalesFunnelService) {}

  @Get()
  get() {
    return this.funnel.getSettings();
  }

  /** { organizationId: string | null } */
  @Put()
  set(@Body() body: { organizationId?: string | null }, @Request() req: any) {
    return this.funnel.setSettings(body?.organizationId || null, req.user?.userId ?? req.user?.id ?? null);
  }

  /** Sign-up onboarding watch: { stuckTaskEnabled?, stuckHours?, trialEndingHours?, milestoneNotes? } */
  @Put('signup-watch')
  setSignupWatch(@Body() body: Record<string, unknown>, @Request() req: any) {
    return this.funnel.setSignupWatch(body ?? {}, req.user?.userId ?? req.user?.id ?? null);
  }
}

/** A sign-up lead's onboarding progress (Leadhood workspace; same lead access as the lead page). */
@Controller('sales-funnel/leads')
@UseGuards(JwtAuthGuard)
export class SignupOnboardingController {
  constructor(
    private readonly watch: SignupWatchService,
    private readonly leads: LeadsService,
  ) {}

  @Get(':id/onboarding')
  async read(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    await this.leads.findOne(orgId, id, { userId, role });
    return this.watch.readLead(orgId, id);
  }

  @Post(':id/onboarding/refresh')
  @HttpCode(200)
  async refresh(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    await this.leads.findOne(orgId, id, { userId, role });
    return { signup: true, onboarding: await this.watch.refreshForLead(orgId, id) };
  }
}
