import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { IsBoolean, IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { JwtAuthGuard } from '../../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../../core/auth/rbac/permissions.js';
import { CurrentUser } from '../../../shared/auth/decorators/current-user.decorator.js';
import { SocialDiscoveryService } from './social-discovery.service.js';
import { SocialEngagementService } from './social-engagement.service.js';
import { SocialInsightsService } from './social-insights.service.js';
import { SocialShoppingService } from './social-shopping.service.js';

class HideDto {
  @IsBoolean()
  hidden!: boolean;
}

class HashtagDto {
  @IsString()
  @MaxLength(80)
  hashtag!: string;

  @IsIn(['top', 'recent'])
  @IsOptional()
  kind?: 'top' | 'recent';

  @IsBoolean()
  @IsOptional()
  refresh?: boolean;
}

class AccountDto {
  @IsString()
  @MaxLength(200)
  username!: string;

  @IsBoolean()
  @IsOptional()
  refresh?: boolean;
}

class FoundPostDto {
  @IsString()
  @MaxLength(500)
  permalink!: string;

  @IsString()
  @IsOptional()
  @MaxLength(3000)
  caption?: string;

  @IsString()
  @IsOptional()
  @MaxLength(100)
  author?: string;
}

class IdeaDto {
  @IsString()
  @MaxLength(3000)
  caption!: string;

  @IsString()
  @IsOptional()
  @MaxLength(100)
  author?: string;
}

/**
 * Meta 360 social suite (Facebook + Instagram): insights dashboard, hashtag / public account
 * discovery, Instagram shop product tags, comment moderation and mentions. Same permission as
 * the rest of Social Media.
 */
@Controller('social')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_MARKETING)
export class SocialSuiteController {
  constructor(
    private readonly insights: SocialInsightsService,
    private readonly discovery: SocialDiscoveryService,
    private readonly shopping: SocialShoppingService,
    private readonly engagement: SocialEngagementService,
  ) {}

  // ── Insights ──

  @Get('insights')
  getInsights(@CurrentUser('organizationId') orgId: string, @Query('days') days?: string) {
    return this.insights.overview(orgId, { days: Number(days) || undefined });
  }

  @Post('insights/refresh')
  refreshInsights(@CurrentUser('organizationId') orgId: string, @Query('days') days?: string) {
    return this.insights.refresh(orgId, Number(days) || undefined);
  }

  // ── Hashtags & public accounts ──

  @Post('discover/hashtag')
  hashtag(@CurrentUser('organizationId') orgId: string, @Body() dto: HashtagDto) {
    return this.discovery.searchHashtag(orgId, dto);
  }

  @Post('discover/account')
  account(@CurrentUser('organizationId') orgId: string, @Body() dto: AccountDto) {
    return this.discovery.lookupAccount(orgId, dto);
  }

  @Post('discover/queue-comment')
  queueComment(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: FoundPostDto,
  ) {
    return this.discovery.queueForComment(orgId, userId || null, dto);
  }

  @Post('discover/draft-post')
  draftPost(@CurrentUser('organizationId') orgId: string, @Body() dto: IdeaDto) {
    return this.discovery.draftFromPost(orgId, dto);
  }

  // ── Instagram shop product tags ──

  @Get('shopping/status')
  shoppingStatus(@CurrentUser('organizationId') orgId: string, @Query('instanceId') instanceId?: string) {
    return this.shopping.status(orgId, instanceId || null);
  }

  @Get('shopping/products')
  shoppingProducts(
    @CurrentUser('organizationId') orgId: string,
    @Query('q') q?: string,
    @Query('instanceId') instanceId?: string,
    @Query('catalogId') catalogId?: string,
  ) {
    return this.shopping.searchProducts(orgId, { query: q, instanceId, catalogId });
  }

  // ── Comment moderation + mentions ──

  @Post('comments/:id/hide')
  hide(
    @CurrentUser('organizationId') orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: HideDto,
  ) {
    return this.engagement.setHidden(orgId, id, dto.hidden);
  }

  @Delete('comments/:id')
  remove(@CurrentUser('organizationId') orgId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.engagement.remove(orgId, id);
  }

  @Post('mentions/sync')
  syncMentions(@CurrentUser('organizationId') orgId: string) {
    return this.engagement.syncMentions(orgId);
  }

  // ── Messenger / Instagram reply window ──

  @Get('dm-window/:conversationId')
  dmWindow(
    @CurrentUser('organizationId') orgId: string,
    @Param('conversationId', ParseUUIDPipe) conversationId: string,
  ) {
    return this.engagement.dmWindow(orgId, conversationId);
  }
}
