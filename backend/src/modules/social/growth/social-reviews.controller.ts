import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../../core/auth/rbac/permissions.js';
import { CurrentUser } from '../../../shared/auth/decorators/current-user.decorator.js';
import { SocialReviewsService } from './social-reviews.service.js';

/** Customer photo and review requests (G2.4): what was asked, what came back. */
@Controller('social/reviews')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_MARKETING)
export class SocialReviewsController {
  constructor(private readonly reviews: SocialReviewsService) {}

  @Get()
  list(@CurrentUser('organizationId') orgId: string) {
    return this.reviews.list(orgId);
  }

  /** The customer agreed (in their own words): make the testimonial and the draft post. */
  @Post(':id/use')
  use(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.reviews.use(orgId, id, { role });
  }

  @Post(':id/dismiss')
  dismiss(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.reviews.dismiss(orgId, id, { role });
  }
}
