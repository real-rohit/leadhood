import { Body, Controller, Get, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { JwtAuthGuard } from '../../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../../core/auth/rbac/permissions.js';
import { CurrentUser } from '../../../shared/auth/decorators/current-user.decorator.js';
import { SocialBoostService } from './social-boost.service.js';
import { SocialCompetitorsService } from './social-competitors.service.js';

export class BoostPostDto {
  @IsIn(['whatsapp', 'form'])
  goal!: 'whatsapp' | 'form';

  @IsString()
  @IsOptional()
  @MaxLength(64)
  formId?: string;

  @IsInt()
  @Min(100)
  @Max(100000)
  dailyBudget!: number;

  @IsInt()
  @Min(1)
  @Max(30)
  days!: number;

  @IsInt()
  @IsOptional()
  @Min(18)
  @Max(65)
  ageMin?: number;

  @IsInt()
  @IsOptional()
  @Min(18)
  @Max(65)
  ageMax?: number;

  /** M1, goal form only: quality = Conversion leads (needs the readiness check); volume = most leads (default). */
  @IsIn(['quality', 'volume'])
  @IsOptional()
  leadGoal?: 'quality' | 'volume';

  @IsBoolean()
  start!: boolean;

  @IsBoolean()
  @IsOptional()
  dryRun?: boolean;
}

/** Competitors' public Instagram accounts (Business Discovery), read weekly for ideas. */
@Controller('social/competitors')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_MARKETING)
export class SocialCompetitorsController {
  constructor(private readonly competitors: SocialCompetitorsService) {}

  @Get()
  get(@CurrentUser('organizationId') orgId: string) {
    return this.competitors.get(orgId);
  }

  @Post()
  set(@CurrentUser('organizationId') orgId: string, @CurrentUser('role') role: string, @Body() body: { usernames?: string[] }) {
    return this.competitors.setUsernames(orgId, role, Array.isArray(body?.usernames) ? body.usernames.map(String) : []);
  }

  @Post('refresh')
  refresh(@CurrentUser('organizationId') orgId: string) {
    return this.competitors.refresh(orgId);
  }
}

/** Boost a post as a Meta ad (WhatsApp chat or instant form), from the Meta Ads connection. */
@Controller('social/boost')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_MARKETING)
export class SocialBoostController {
  constructor(private readonly boosts: SocialBoostService) {}

  @Get('options')
  options(@CurrentUser('organizationId') orgId: string) {
    return this.boosts.options(orgId);
  }

  @Get('posts/:id')
  list(@CurrentUser('organizationId') orgId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.boosts.listBoosts(orgId, id);
  }

  @Post('posts/:id')
  boost(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: BoostPostDto,
  ) {
    return this.boosts.boost(orgId, { userId: userId ?? null, role }, id, dto);
  }
}
