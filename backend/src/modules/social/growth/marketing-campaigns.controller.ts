import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { JwtAuthGuard } from '../../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../../core/auth/rbac/permissions.js';
import { CurrentUser } from '../../../shared/auth/decorators/current-user.decorator.js';
import { MarketingCampaignsService } from './marketing-campaigns.service.js';
import { CAMPAIGN_KINDS } from './marketing-campaigns.util.js';

export class CampaignDto {
  @IsString()
  @IsOptional()
  @MaxLength(120)
  name?: string;

  @IsIn(CAMPAIGN_KINDS)
  @IsOptional()
  kind?: string;

  @IsInt()
  @Min(0)
  @Max(1_000_000_000)
  @IsOptional()
  costInr?: number;

  @IsDateString()
  @IsOptional()
  startsOn?: string | null;

  @IsDateString()
  @IsOptional()
  endsOn?: string | null;

  @IsString()
  @IsOptional()
  @MaxLength(1000)
  notes?: string | null;

  @IsBoolean()
  @IsOptional()
  archived?: boolean;
}

/** G8.1 offline campaigns with tracked QR codes; for whoever runs the marketing. */
@Controller('social/campaigns')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_MARKETING)
export class MarketingCampaignsController {
  constructor(private readonly campaigns: MarketingCampaignsService) {}

  @Get()
  list(
    @CurrentUser('organizationId') orgId: string,
    @Query('archived') archived?: string,
  ) {
    return this.campaigns.list(orgId, archived === '1');
  }

  @Post()
  create(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: CampaignDto,
  ) {
    return this.campaigns.create(orgId, userId ?? null, dto);
  }

  @Patch(':id')
  update(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CampaignDto,
  ) {
    return this.campaigns.update(orgId, id, dto);
  }
}
