import { Body, Controller, Get, Put, Request, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { SuperAdminGuard } from '../../shared/auth/guards/super-admin.guard.js';
import { IsSuperAdmin } from '../../shared/auth/decorators/is-super-admin.decorator.js';
import { SignupTrialService } from './signup-trial.service.js';

/** System Console → Sales funnel → Free trial: how many days new sign-ups get (from the first WhatsApp connect). */
@Controller('admin/signup-trial')
@UseGuards(JwtAuthGuard, SuperAdminGuard)
@IsSuperAdmin()
export class AdminSignupTrialController {
  constructor(private readonly trial: SignupTrialService) {}

  @Get()
  get() {
    return this.trial.getSettings();
  }

  /** { trialDays: 1-60, startAfterDays: 0-30 } — only waiting / new sign-ups use them; running trials keep their end date. */
  @Put()
  set(
    @Body() body: { trialDays?: unknown; startAfterDays?: unknown },
    @Request() req: any,
  ) {
    return this.trial.setSettings(
      body ?? {},
      req.user?.userId ?? req.user?.id ?? null,
    );
  }
}
