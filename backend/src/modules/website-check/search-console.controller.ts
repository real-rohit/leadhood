import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Post,
  Put,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { IsString, MaxLength } from 'class-validator';
import type { FastifyReply } from 'fastify';
import { RedisService } from '../../core/redis/redis.service.js';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import { PermissionsGuard } from '../../core/auth/rbac/permissions.guard.js';
import { RequirePermissions } from '../../core/auth/rbac/permissions.decorator.js';
import { Permission } from '../../core/auth/rbac/permissions.js';
import { CurrentUser } from '../../shared/auth/decorators/current-user.decorator.js';
import { SearchConsoleService } from './search-console.service.js';
import { WebsiteApplyService } from './website-apply.service.js';

export class SearchPropertyDto {
  @IsString()
  @MaxLength(500)
  siteUrl!: string;
}

export class SearchPageDto {
  @IsString()
  @MaxLength(1000)
  url!: string;
}

export class ApplySearchTitleDto {
  @IsString()
  @MaxLength(1000)
  url!: string;

  @IsString()
  @MaxLength(70)
  title!: string;

  @IsString()
  @MaxLength(170)
  description!: string;
}

/**
 * G7.4: Google Search Console for the business's own website. Seeing the numbers and asking
 * for a better title needs marketing access; connecting and changing the website is for the
 * owner or an admin.
 */
@Controller('search-console')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard, PermissionsGuard)
@RequirePermissions(Permission.MANAGE_MARKETING)
export class SearchConsoleController {
  constructor(
    private readonly search: SearchConsoleService,
    private readonly apply: WebsiteApplyService,
    private readonly redis: RedisService,
  ) {}

  @Get()
  overview(@CurrentUser('organizationId') orgId: string) {
    return this.search.overview(orgId);
  }

  @Post('connect')
  @HttpCode(200)
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  connect(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.search.connectUrl(orgId, userId);
  }

  @Get('properties')
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  properties(@CurrentUser('organizationId') orgId: string) {
    return this.search.properties(orgId);
  }

  @Put('property')
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  chooseProperty(
    @CurrentUser('organizationId') orgId: string,
    @Body() dto: SearchPropertyDto,
  ) {
    return this.search.chooseProperty(orgId, dto.siteUrl);
  }

  @Delete()
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  disconnect(@CurrentUser('organizationId') orgId: string) {
    return this.search.disconnect(orgId);
  }

  /** Read the latest numbers now (the daily job does this too); once every 10 minutes. */
  @Post('sync')
  @HttpCode(200)
  async sync(@CurrentUser('organizationId') orgId: string) {
    if (!(await this.redis.setIfNotExists(`gsc:sync:${orgId}`, '1', 600))) {
      throw new BadRequestException(
        'The numbers were just refreshed. Try again in a few minutes.',
      );
    }
    await this.search.sync(orgId);
    return this.search.overview(orgId);
  }

  @Post('suggest')
  @HttpCode(200)
  suggest(
    @CurrentUser('organizationId') orgId: string,
    @Body() dto: SearchPageDto,
  ) {
    return this.search.suggestTitle(orgId, dto.url);
  }

  /** Make a suggested title on the connected WordPress or Shopify site (G7.3), undoable. */
  @Post('apply')
  @HttpCode(200)
  @RequirePermissions(Permission.MANAGE_SETTINGS)
  applyTitle(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: ApplySearchTitleDto,
  ) {
    return this.apply.applyForPage(orgId, userId, dto.url, {
      title: dto.title,
      description: dto.description,
    });
  }
}

/**
 * Where Google sends the browser after sign-in. No JWT here: the single-use state (stored when
 * the owner clicked Connect) says which business and user it belongs to.
 */
@Controller('search-console/oauth')
export class SearchConsoleCallbackController {
  constructor(private readonly search: SearchConsoleService) {}

  @Get('callback')
  async callback(
    @Query() query: { code?: string; state?: string; error?: string },
    @Res() res: FastifyReply,
  ) {
    const str = (v: unknown) => (typeof v === 'string' ? v : undefined);
    const url = await this.search.handleCallback({
      code: str(query.code),
      state: str(query.state),
      error: str(query.error),
    });
    return res.redirect(url, 302);
  }
}
