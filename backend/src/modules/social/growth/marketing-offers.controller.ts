import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  IsArray,
  IsDateString,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { JwtAuthGuard } from '../../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../../core/auth/rbac/permissions.js';
import { CurrentUser } from '../../../shared/auth/decorators/current-user.decorator.js';
import { MarketingOffersService } from './marketing-offers.service.js';
import { SocialContentService } from '../content/social-content.service.js';

export class OfferDto {
  @IsString()
  @IsOptional()
  @MaxLength(160)
  title?: string;

  @IsString()
  @IsOptional()
  @MaxLength(1000)
  details?: string;

  @IsString()
  @IsOptional()
  @MaxLength(80)
  occasion?: string | null;

  @IsDateString()
  @IsOptional()
  startsAt?: string | null;

  @IsDateString()
  @IsOptional()
  endsAt?: string | null;

  @IsArray()
  @IsUUID('all', { each: true })
  @IsOptional()
  productIds?: string[];
}

/** Dated offers (G2.1). Marketers see them; the owner or an admin changes them. */
@Controller('social/offers')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_MARKETING)
export class MarketingOffersController {
  constructor(
    private readonly offers: MarketingOffersService,
    private readonly content: SocialContentService,
  ) {}

  /** AI offer ideas for this business (festivals coming up, what it sells); nothing is saved. */
  @Get('ideas')
  ideas(@CurrentUser('organizationId') orgId: string) {
    return this.content.offerIdeas(orgId);
  }

  @Get()
  list(@CurrentUser('organizationId') orgId: string) {
    return this.offers.list(orgId);
  }

  @Post()
  create(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Body() dto: OfferDto,
  ) {
    return this.offers.create(orgId, { userId: userId ?? null, role }, dto);
  }

  @Patch(':id')
  update(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: OfferDto,
  ) {
    return this.offers.update(orgId, { role }, id, dto);
  }

  /** Stops the offer now (kept for history); scheduled posts announcing it won't go out. */
  @Delete(':id')
  stop(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('role') role: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.offers.archive(orgId, { role }, id);
  }
}
