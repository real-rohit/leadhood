import { BadRequestException, Body, Controller, ForbiddenException, Get, Param, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { CurrentUser } from '../../shared/auth/decorators/current-user.decorator.js';
import { OnboardingService } from './onboarding.service.js';
import { CompanyProfileDto } from './dto/company-profile.dto.js';
import { SignupBriefDto } from './dto/signup-brief.dto.js';
import { SignupFeaturesService } from './signup-features.service.js';

@Controller('onboarding')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard)
export class OnboardingController {
  constructor(
    private readonly onboardingService: OnboardingService,
    private readonly signupFeatures: SignupFeaturesService,
  ) {}

  @Get('status')
  getStatus(
    @CurrentUser('id') userId: string,
    @CurrentUser('organizationId') organizationId: string,
    @CurrentUser('role') role: string,
  ) {
    return this.onboardingService.getStatus(userId, organizationId, role);
  }

  @Post('steps/:id/complete')
  completeStep(
    @CurrentUser('id') userId: string,
    @CurrentUser('organizationId') organizationId: string,
    @CurrentUser('role') role: string,
    @Param('id') id: string,
  ) {
    return this.onboardingService.completeStep(
      userId,
      organizationId,
      role,
      id,
    );
  }

  @Post('skip')
  skip(
    @CurrentUser('id') userId: string,
    @CurrentUser('organizationId') organizationId: string,
    @CurrentUser('role') role: string,
  ) {
    return this.onboardingService.skipOrg(userId, organizationId, role);
  }

  @Post('dismiss')
  dismiss(
    @CurrentUser('id') userId: string,
    @CurrentUser('organizationId') organizationId: string,
  ) {
    return this.onboardingService.dismissBanner(userId, organizationId);
  }

  @Post('complete-tour')
  completeTour(
    @CurrentUser('id') userId: string,
    @CurrentUser('organizationId') organizationId: string,
    @CurrentUser('role') role: string,
  ) {
    return this.onboardingService.completeUserTour(
      userId,
      organizationId,
      role,
    );
  }

  /** Undo "Not needed" on an org step (owner / admin). */
  @Post('steps/:id/reopen')
  reopenStep(
    @CurrentUser('id') userId: string,
    @CurrentUser('organizationId') organizationId: string,
    @CurrentUser('role') role: string,
    @Param('id') id: string,
  ) {
    return this.onboardingService.reopenStep(userId, organizationId, role, id);
  }

  /** Has the owner filled the "Your Business" form? (the pop-up after sign-up) */
  @Get('signup-brief')
  getSignupBrief(@CurrentUser('organizationId') organizationId: string) {
    return this.onboardingService.getSignupBrief(organizationId);
  }

  /** Owner / admin: save the "Your Business" form; the pop-up goes away. */
  @Post('signup-brief')
  saveSignupBrief(
    @CurrentUser('id') userId: string,
    @CurrentUser('organizationId') organizationId: string,
    @CurrentUser('role') role: string,
    @Body() dto: SignupBriefDto,
  ) {
    if (!['owner', 'admin', 'super_admin'].includes(String(role || ''))) {
      throw new ForbiddenException(
        'Only the owner or an admin can fill this form.',
      );
    }
    return this.onboardingService.saveSignupBrief(userId, organizationId, dto, role);
  }

  /**
   * Owner / admin tapped "Yes, make it" under the work-flow preview of the sign-up pop-up: the forms and
   * the chain for their work steps are made now (never before this tap).
   */
  @Post('signup-brief/work-flow')
  applySignupWorkFlow(
    @CurrentUser('id') userId: string,
    @CurrentUser('organizationId') organizationId: string,
    @CurrentUser('role') role: string,
    @Body() body: { confirm?: boolean },
  ) {
    if (!['owner', 'admin', 'super_admin'].includes(String(role || ''))) {
      throw new ForbiddenException('Only the owner or an admin can fill this form.');
    }
    if (body?.confirm !== true) throw new BadRequestException('Please confirm to set up the work steps.');
    return this.signupFeatures.applyWork({ userId, organizationId, role });
  }

  @Post('company-profile')
  async saveCompany(
    @CurrentUser('id') userId: string,
    @CurrentUser('organizationId') organizationId: string,
    @Body() dto: CompanyProfileDto,
  ) {
    const res = await this.onboardingService.saveCompanyProfile(
      organizationId,
      dto,
    );
    await this.onboardingService
      .markOrgCompleteIfDone(userId, organizationId)
      .catch(() => false);
    return res;
  }
}
