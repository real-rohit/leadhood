import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { IsIn, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { JwtAuthGuard } from '../../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../../core/auth/rbac/permissions.js';
import { CurrentUser } from '../../../shared/auth/decorators/current-user.decorator.js';
import { ScrapingdogAppsService } from './scrapingdog-apps.service.js';

class EnrichLeadDto {
  @IsString() @MaxLength(200) @IsOptional() company?: string;
  @IsString() @MaxLength(100) @IsOptional() city?: string;
  @IsString() @Matches(/^[a-zA-Z]{2}$/) @IsOptional() country?: string;
}
class VisibilityDto {
  @IsString() @MinLength(4) @MaxLength(300) url!: string;
  @IsString() @MinLength(3) @MaxLength(200) query!: string;
  @IsString() @MaxLength(200) @IsOptional() name?: string;
  @IsString() @Matches(/^[a-zA-Z]{2}$/) @IsOptional() country?: string;
}
class WatchDto {
  @IsString() @MinLength(3) @MaxLength(300) query!: string;
  @IsIn(['own', 'competitor']) kind!: 'own' | 'competitor';
  @IsString() @Matches(/^[a-zA-Z]{2}$/) @IsOptional() country?: string;
}

/**
 * Scrapingdog in more apps: Leads & Pipeline (enrich a lead), Website Check (Google and AI
 * visibility) and Customers (review watch). Each spends the org's own Scrapingdog credits.
 */
@Controller()
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
export class ScrapingdogAppsController {
  constructor(private readonly apps: ScrapingdogAppsService) {}

  @Get('leads/:id/scrapingdog')
  @RequirePermissions(Permission.MANAGE_LEADS)
  lastEnrichment(@CurrentUser('organizationId') orgId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.apps.lastEnrichment(orgId, id);
  }

  @Post('leads/:id/scrapingdog')
  @RequirePermissions(Permission.MANAGE_LEADS)
  enrich(@CurrentUser('organizationId') orgId: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: EnrichLeadDto) {
    return this.apps.enrichLead(orgId, id, dto);
  }

  @Post('website-check/visibility')
  @RequirePermissions(Permission.MANAGE_MARKETING)
  visibility(@CurrentUser('organizationId') orgId: string, @Body() dto: VisibilityDto) {
    return this.apps.websiteVisibility(orgId, dto);
  }

  @Get('review-watch')
  @RequirePermissions(Permission.MANAGE_MARKETING)
  watches(@CurrentUser('organizationId') orgId: string) {
    return this.apps.listWatches(orgId);
  }

  @Post('review-watch')
  @RequirePermissions(Permission.MANAGE_MARKETING)
  addWatch(@CurrentUser('organizationId') orgId: string, @Body() dto: WatchDto) {
    return this.apps.addWatch(orgId, dto);
  }

  @Post('review-watch/:id/refresh')
  @RequirePermissions(Permission.MANAGE_MARKETING)
  refresh(@CurrentUser('organizationId') orgId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.apps.refreshWatch(orgId, id);
  }

  @Delete('review-watch/:id')
  @RequirePermissions(Permission.MANAGE_MARKETING)
  remove(@CurrentUser('organizationId') orgId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.apps.removeWatch(orgId, id);
  }
}
