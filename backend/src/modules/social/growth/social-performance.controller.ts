import { Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../../core/auth/rbac/permissions.js';
import { CurrentUser } from '../../../shared/auth/decorators/current-user.decorator.js';
import { SocialPerformanceService } from './social-performance.service.js';
import { SocialGrowthService } from './social-growth.service.js';
import { SocialIdeasService } from './social-ideas.service.js';

@Controller('social/performance')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_MARKETING)
export class SocialPerformanceController {
  constructor(
    private readonly performance: SocialPerformanceService,
    private readonly growth: SocialGrowthService,
    private readonly ideas: SocialIdeasService,
  ) {}

  /** What customers keep asking, grouped into post ideas (latest saved result). */
  @Get('ideas')
  async latestIdeas(@CurrentUser('organizationId') orgId: string) {
    return { ideas: await this.ideas.latest(orgId) };
  }

  @Post('ideas')
  async refreshIdeas(@CurrentUser('organizationId') orgId: string) {
    return { ideas: await this.ideas.refresh(orgId) };
  }

  @Get()
  overview(
    @CurrentUser('organizationId') orgId: string,
    @Query('days') days?: string,
  ) {
    return this.performance.overview(orgId, Number(days) || 30);
  }

  /** Account check: what to fix, with a score. */
  @Get('audit')
  audit(@CurrentUser('organizationId') orgId: string) {
    return this.growth.audit(orgId);
  }

  /** The latest weekly brief (null until there has been activity). */
  @Get('brief')
  async brief(@CurrentUser('organizationId') orgId: string) {
    return { brief: await this.growth.latestBrief(orgId) };
  }

  @Post('brief')
  async refreshBrief(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('role') role: string,
  ) {
    return { brief: await this.growth.refreshBrief(orgId, { role }) };
  }

  /** What the AI planner learned from this business's results (shown in the AI planner tab). */
  @Get('learning')
  learning(@CurrentUser('organizationId') orgId: string) {
    return this.performance.learning(orgId);
  }
}
